import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmptyKnowledgeBase } from "@/lib/knowledge-base";
import { analyzeJobDescription, extractExplicitExperienceYears } from "@/lib/jd/analyze";

test("extracts explicit minimum years of experience without treating unrelated year counts as requirements", () => {
  assert.equal(extractExplicitExperienceYears("Requires at least 5 years of professional experience."), 5);
  assert.equal(extractExplicitExperienceYears("3+ years experience with cloud platforms."), 3);
  assert.equal(extractExplicitExperienceYears("The company has operated for 12 years."), null);
});

test("keeps candidate keyword comparison requests in bounded groups", async () => {
  const savedKeys = Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => /^GROQ_API_KEY_\d+$/.test(name))
      .map((name) => [name, process.env[name]])
  );
  const savedPersist = process.env.GROQ_USAGE_PERSIST;
  const savedFetch = globalThis.fetch;
  const keywordBatchSizes: number[] = [];
  const keywords = [
    "Python",
    "Generative AI",
    "Large Language Models",
    "Prompt Engineering",
    "LangChain",
    "LlamaIndex",
    "REST APIs",
    "Retrieval-Augmented Generation",
    "Vector Databases",
    "Hugging Face",
  ];

  for (const name of Object.keys(process.env)) {
    if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
  }
  process.env.GROQ_API_KEY_1 = "analysis-test-key";
  process.env.GROQ_USAGE_PERSIST = "false";
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? "")) as {
      messages: { role: string; content: string }[];
    };
    const system = body.messages.find(({ role }) => role === "system")?.content ?? "";
    let response: unknown;
    if (system.startsWith("You are an expert technical recruiter")) {
      response = {
        containsAiInstructions: false,
        jobTitle: "Generative AI Engineer",
        company: "",
        location: "USA",
        isRemote: true,
        region: "other-international",
        responsibilities: ["Build generative AI applications", "Integrate APIs", "Develop LLM workflows", "Evaluate models"],
        requiredSkills: keywords,
        preferredSkills: [],
        atsKeywords: keywords,
        autoIncludedSkills: [],
        yearsExperienceRequired: null,
        educationRequirements: [],
        certificationRequirements: [],
        seniorityLevel: "Mid-level",
        summary: "Build generative AI applications using modern models and APIs.",
      };
    } else {
      const request = JSON.parse(body.messages.find(({ role }) => role === "user")?.content ?? "{}") as {
        keywords: string[];
      };
      keywordBatchSizes.push(request.keywords.length);
      response = {
        candidateKeywordAssessments: request.keywords.map((keyword) => ({
          keyword,
          status: "dont-have",
          reason: "No supporting Knowledge Base evidence was supplied.",
          evidence: [],
        })),
      };
    }
    return new Response(JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model: "openai/gpt-oss-120b",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(response) } }],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const result = await analyzeJobDescription(
      "Generative AI Engineer role building LLM applications with APIs and modern AI frameworks.",
      createEmptyKnowledgeBase()
    );
    assert.ok(keywordBatchSizes.every((size) => size <= 8));
    assert.deepEqual(keywordBatchSizes, [8, 2]);
    assert.equal(result.candidateKeywordAssessments?.length, 10);
  } finally {
    globalThis.fetch = savedFetch;
    for (const name of Object.keys(process.env)) {
      if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
    }
    Object.assign(process.env, savedKeys);
    if (savedPersist === undefined) delete process.env.GROQ_USAGE_PERSIST;
    else process.env.GROQ_USAGE_PERSIST = savedPersist;
  }
});

test("retries missing evidence assessments individually instead of aborting the whole scan", async () => {
  const savedKeys = Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => /^GROQ_API_KEY_\d+$/.test(name))
      .map((name) => [name, process.env[name]])
  );
  const savedPersist = process.env.GROQ_USAGE_PERSIST;
  const savedFetch = globalThis.fetch;
  const attemptsByBatch = new Map<string, number>();

  for (const name of Object.keys(process.env)) {
    if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
  }
  process.env.GROQ_API_KEY_1 = "partial-analysis-test-key";
  process.env.GROQ_USAGE_PERSIST = "false";
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? "")) as {
      messages: { role: string; content: string }[];
    };
    const system = body.messages.find(({ role }) => role === "system")?.content ?? "";
    let response: unknown;
    if (system.startsWith("You are an expert technical recruiter")) {
      response = {
        containsAiInstructions: false,
        jobTitle: "AI Engineer",
        company: "",
        location: "USA",
        isRemote: true,
        region: "other-international",
        responsibilities: ["Build AI tools", "Integrate APIs", "Evaluate models", "Maintain systems"],
        requiredSkills: ["Python"],
        preferredSkills: [],
        atsKeywords: ["Python"],
        autoIncludedSkills: [],
        yearsExperienceRequired: null,
        educationRequirements: [],
        certificationRequirements: [],
        seniorityLevel: "Mid-level",
        summary: "Build and maintain AI tools.",
      };
    } else {
      const request = JSON.parse(body.messages.find(({ role }) => role === "user")?.content ?? "{}") as {
        keywords: string[];
        candidateKnowledgeBaseFacts?: { text: string }[];
      };
      if (request.candidateKnowledgeBaseFacts) {
        const batchKey = JSON.stringify(request.candidateKnowledgeBaseFacts);
        const attempt = (attemptsByBatch.get(batchKey) ?? 0) + 1;
        attemptsByBatch.set(batchKey, attempt);
        response = {
          candidateKeywordAssessments: attempt >= 3
            ? request.keywords.map((keyword) => ({
                keyword,
                status: "dont-have",
                reason: "No supporting Knowledge Base evidence was found in this batch.",
                evidence: [],
              }))
            : [],
        };
      } else {
        response = {
          candidateKeywordAssessments: request.keywords.map((keyword) => ({
            keyword,
            status: "dont-have",
            reason: "No supporting Knowledge Base evidence was found.",
            evidence: [],
          })),
        };
      }
    }
    return new Response(JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model: "openai/gpt-oss-120b",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(response) } }],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const kb = createEmptyKnowledgeBase();
    kb.projects = [{
      id: "large-archive",
      name: "Career archive",
      experienceIds: [],
      stack: [],
      tags: [],
      text: "Documented career evidence. ".repeat(300),
      variants: [],
    }];
    const result = await analyzeJobDescription(
      "AI Engineer role building software systems and integrating APIs.",
      kb
    );
    assert.ok(attemptsByBatch.size > 1);
    assert.ok([...attemptsByBatch.values()].every((attempts) => attempts === 3));
    assert.equal(result.candidateKeywordAssessments?.[0]?.status, "dont-have");
  } finally {
    globalThis.fetch = savedFetch;
    for (const name of Object.keys(process.env)) {
      if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
    }
    Object.assign(process.env, savedKeys);
    if (savedPersist === undefined) delete process.env.GROQ_USAGE_PERSIST;
    else process.env.GROQ_USAGE_PERSIST = savedPersist;
  }
});

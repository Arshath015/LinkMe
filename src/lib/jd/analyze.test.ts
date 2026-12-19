import assert from "node:assert/strict";
import { test } from "node:test";
import { resetUsageStateForTesting } from "@/lib/groq/usage";
import { createEmptyKnowledgeBase } from "@/lib/knowledge-base";
import { analyzeJobDescription, extractExplicitExperienceYears } from "@/lib/jd/analyze";

type MockRequest = {
  model: string;
  messages: { role: string; content: string }[];
  response_format?: { type: string };
};

function analysisResult(requiredSkills: string[], atsKeywords: string[] = []) {
  return {
    containsAiInstructions: false,
    jobTitle: "AI Engineer",
    company: "",
    location: "USA",
    isRemote: true,
    region: "other-international",
    responsibilities: ["Build and maintain AI systems"],
    requiredSkills,
    preferredSkills: [],
    atsKeywords,
    autoIncludedSkills: [],
    yearsExperienceRequired: null,
    educationRequirements: [],
    certificationRequirements: [],
    seniorityLevel: "Mid-level",
    summary: "Build and maintain AI systems.",
  };
}

async function withMockedGroq(
  handler: (request: MockRequest) => unknown | Promise<unknown>,
  run: (requests: MockRequest[]) => Promise<void>
) {
  resetUsageStateForTesting();
  const savedKeys = Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => /^GROQ_API_KEY_\d+$/.test(name))
      .map((name) => [name, process.env[name]])
  );
  const savedPersist = process.env.GROQ_USAGE_PERSIST;
  const savedNodeEnv = process.env.NODE_ENV;
  const savedFetch = globalThis.fetch;
  const requests: MockRequest[] = [];

  for (const name of Object.keys(process.env)) {
    if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
  }
  process.env.GROQ_API_KEY_1 = "analysis-test-key";
  process.env.GROQ_USAGE_PERSIST = "false";
  Reflect.set(process.env, "NODE_ENV", "test");
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body ?? "")) as MockRequest;
    requests.push(request);
    const mocked = await handler(request);
    const hasFinishReason =
      mocked !== null &&
      typeof mocked === "object" &&
      "__mockFinishReason" in mocked;
    const mockMetadata = hasFinishReason ? mocked as Record<string, unknown> : null;
    const response = mockMetadata ? mockMetadata.response : mocked;
    return new Response(JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model: request.model,
      choices: [{
        index: 0,
        finish_reason: mockMetadata
          ? mockMetadata.__mockFinishReason
          : "stop",
        message: { role: "assistant", content: JSON.stringify(response) },
      }],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    await run(requests);
  } finally {
    globalThis.fetch = savedFetch;
    for (const name of Object.keys(process.env)) {
      if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
    }
    Object.assign(process.env, savedKeys);
    if (savedPersist === undefined) delete process.env.GROQ_USAGE_PERSIST;
    else process.env.GROQ_USAGE_PERSIST = savedPersist;
    if (savedNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Reflect.set(process.env, "NODE_ENV", savedNodeEnv);
    resetUsageStateForTesting();
  }
}

function userPayload(request: MockRequest): Record<string, unknown> {
  return JSON.parse(request.messages.find(({ role }) => role === "user")?.content ?? "{}") as Record<string, unknown>;
}

test("extracts explicit minimum years without treating unrelated year counts as requirements", () => {
  assert.equal(extractExplicitExperienceYears("Requires at least 5 years of professional experience."), 5);
  assert.equal(extractExplicitExperienceYears("3+ years experience with cloud platforms."), 3);
  assert.equal(extractExplicitExperienceYears("The company has operated for 12 years."), null);
});

test("caps extracted keywords and marks no-retrieval matches missing without assessment calls", async () => {
  const skills = Array.from({ length: 40 }, (_, index) => `Platform Skill ${index}`);
  await withMockedGroq(
    () => analysisResult(skills, ["Additional ATS term"]),
    async (requests) => {
      const result = await analyzeJobDescription(
        "AI Engineer role building software systems and integrating APIs.",
        createEmptyKnowledgeBase()
      );

      assert.equal(result.requiredSkills.length + result.atsKeywords.length, 30);
      assert.equal(result.candidateKeywordAssessments?.length, 30);
      assert.ok(result.candidateKeywordAssessments?.every(({ status }) => status === "dont-have"));
      assert.equal(requests.length, 1);
    }
  );
});

test("keeps invalid citations and omitted outputs unverified without retrying", async () => {
  const kb = createEmptyKnowledgeBase();
  kb.projects = [
    {
      id: "python",
      name: "Python automation",
      experienceIds: [],
      stack: ["Python"],
      tags: [],
      text: "Built Python automation.",
      variants: [],
    },
    {
      id: "rag",
      name: "RAG pipeline",
      experienceIds: [],
      stack: [],
      tags: [],
      text: "Built a retrieval augmented generation pipeline.",
      variants: [],
    },
  ];

  await withMockedGroq(
    (request) => {
      if (request.messages[0]?.content.startsWith("You are an expert technical recruiter")) {
        return analysisResult(["Python", "RAG"]);
      }
      return {
        assessments: [{
          keyword: "Python",
          status: "have",
          reason: "The candidate has a Python skill.",
          factIds: ["unknown-fact-id"],
        }],
      };
    },
    async (requests) => {
      const result = await analyzeJobDescription(
        "AI Engineer role building software systems and integrating APIs.",
        kb
      );

      assert.equal(requests.length, 2);
      assert.deepEqual(
        result.candidateKeywordAssessments?.map(({ keyword, status, verificationIssue }) => ({
          keyword,
          status,
          verificationIssue,
        })),
        [
          { keyword: "Python", status: "unverified", verificationIssue: "INVALID_CITATION" },
          { keyword: "RAG", status: "unverified", verificationIssue: "INCOMPLETE_OUTPUT" },
        ]
      );
    }
  );
});

test("keeps assessment keywords unverified when every model response is truncated", async () => {
  const kb = createEmptyKnowledgeBase();
  kb.projects = [{
    id: "python",
    name: "Python automation",
    experienceIds: [],
    stack: ["Python"],
    tags: [],
    text: "Built Python automation.",
    variants: [],
  }];

  await withMockedGroq(
    (request) => request.messages[0]?.content.startsWith("You are an expert technical recruiter")
      ? analysisResult(["Python"])
      : {
          __mockFinishReason: "length",
          response: {
            assessments: [{
              keyword: "Python",
              status: "have",
              reason: "A valid-looking but truncated assessment.",
              factIds: ["project:python"],
            }],
          },
        },
    async (requests) => {
      const result = await analyzeJobDescription(
        "AI Engineer role building software systems and integrating APIs.",
        kb
      );

      assert.equal(requests.length, 4);
      assert.deepEqual(
        result.candidateKeywordAssessments?.map(({ keyword, status, verificationIssue }) => ({
          keyword,
          status,
          verificationIssue,
        })),
        [{ keyword: "Python", status: "unverified", verificationIssue: "TRUNCATED" }]
      );
    }
  );
});

test("retrieves a 250-fact Knowledge Base in bounded calls and resolves exact quotes in code", async () => {
  const kb = createEmptyKnowledgeBase();
  kb.projects = Array.from({ length: 250 }, (_, index) => ({
    id: `archive-${index}`,
    name: `Archive project ${index}`,
    experienceIds: [],
    stack: [],
    tags: [],
    text: index === 249
      ? "Built Python automation for production reporting."
      : `Archived project note ${index}.`,
    variants: [],
  }));
  const startedAt = Date.now();

  await withMockedGroq(
    (request) => {
      if (request.messages[0]?.content.startsWith("You are an expert technical recruiter")) {
        return analysisResult(["Python"], ["Terraform"]);
      }
      const payload = userPayload(request) as {
        keywords: { keyword: string; candidateFactIds: string[] }[];
      };
      return {
        assessments: payload.keywords.map(({ keyword, candidateFactIds }) => ({
          keyword,
          status: "have",
          reason: "The saved excerpt supports the keyword.",
          factIds: [candidateFactIds[0]],
        })),
      };
    },
    async (requests) => {
      const result = await analyzeJobDescription(
        "AI Engineer role building software systems and integrating APIs.",
        kb,
        { deadlineAt: Date.now() + 240_000 }
      );
      const assessmentRequests = requests.slice(1);

      assert.ok(Date.now() - startedAt < 10_000);
      assert.equal(requests.length, 2);
      assert.equal(assessmentRequests.length, 1);
      assert.deepEqual(
        result.candidateKeywordAssessments?.map(({ keyword, status }) => ({ keyword, status })),
        [
          { keyword: "Python", status: "have" },
          { keyword: "Terraform", status: "dont-have" },
        ]
      );
      assert.equal(
        result.candidateKeywordAssessments?.[0].evidence[0].quote,
        "Archive project 249 Built Python automation for production reporting."
      );
      const payload = userPayload(assessmentRequests[0]) as {
        candidateFacts: { factId: string }[];
      };
      assert.deepEqual(payload.candidateFacts.map(({ factId }) => factId), ["project:archive-249"]);
    }
  );
});

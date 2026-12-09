import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmptyKnowledgeBase } from "@/lib/knowledge-base";
import {
  candidateKnowledgeFactBatches,
  candidateKnowledgeFacts,
  buildCandidateKeywordBundles,
  MAX_CANDIDATE_BUNDLE_BYTES,
  MAX_CANDIDATE_FACTS_PER_KEYWORD,
  MAX_CANDIDATE_FACT_BATCH_CHARS,
  retrieveKeywordFactCandidates,
  resolveFactIdAssessments,
  validateCandidateKeywordAssessments,
} from "@/lib/matching/candidate-keyword-assessment";

function knowledgeBase() {
  const kb = createEmptyKnowledgeBase("Candidate", "candidate@example.com");
  kb.profile.gulf.passportNo = "private-passport-value";
  kb.experience = [{
    id: "ai-role",
    company: "Example Corp",
    location: "",
    startDate: "2023",
    endDate: null,
    endDateLabel: "Present",
    titleVariants: { default: "AI Engineer" },
    bullets: [{
      id: "delivery",
      text: "Delivered AI products to production and commercial environments.",
      tags: [],
      variants: [],
      metrics: [],
    }],
  }];
  kb.projects = [{
    id: "model-adaptation",
    name: "Model Adaptation",
    experienceIds: [],
    stack: ["Python"],
    tags: [],
    text: "Explored LoRA model adaptation and fine-tuning pipelines.",
    variants: [],
  }];
  return kb;
}

test("candidate evidence facts include career evidence without sending profile contact or passport data", () => {
  const kb = knowledgeBase();
  const facts = candidateKnowledgeFacts(kb);
  const serialized = JSON.stringify(candidateKnowledgeFactBatches(facts));

  assert.ok(facts.some((fact) => fact.text.includes("Delivered AI products")));
  assert.ok(facts.some((fact) => fact.text.includes("LoRA model adaptation")));
  assert.equal(serialized.includes("candidate@example.com"), false);
  assert.equal(serialized.includes("private-passport-value"), false);
  assert.equal(serialized.includes("Example Corp"), false);
});

test("batches oversized candidate facts without dropping text or breaking exact-source validation", () => {
  const text = ("Documented engineering evidence. \u{1f680}").repeat(2_500);
  assert.ok(text.length > 48_000);
  const facts = [{
    sourceId: "experience:long-role:details",
    sourceType: "experience" as const,
    sourceLabel: "Experience: Long role",
    text,
  }];
  const batches = candidateKnowledgeFactBatches(facts);

  assert.ok(batches.length > 1);
  assert.ok(batches.every((batch) => JSON.stringify(batch).length <= MAX_CANDIDATE_FACT_BATCH_CHARS));
  assert.equal(batches.flatMap((batch) => batch.map((fact) => fact.text)).join(""), text);
  assert.ok(validateCandidateKeywordAssessments(
    [{
      keyword: "engineering evidence",
      status: "have",
      reason: "The saved fact documents engineering evidence.",
      evidence: [{
        sourceId: facts[0].sourceId,
        quote: text.slice(text.lastIndexOf("Documented")),
      }],
    }],
    ["engineering evidence"],
    facts
  ));
});

test("validates complete have, partial, and not-documented assessments against exact saved evidence", () => {
  const kb = knowledgeBase();
  const facts = candidateKnowledgeFacts(kb);
  const assessments = validateCandidateKeywordAssessments(
    [
      {
        keyword: "Production AI solutions",
        status: "have",
        reason: "The saved work directly documents delivery to production and commercial environments.",
        evidence: [{
          sourceId: "achievement:ai-role:delivery",
          quote: "Delivered AI products to production and commercial environments.",
        }],
      },
      {
        keyword: "Fine-tuning and post-training",
        status: "partial",
        reason: "The saved project documents model adaptation and fine-tuning exposure, but not post-training delivery.",
        evidence: [{
          sourceId: "project:model-adaptation",
          quote: "Explored LoRA model adaptation and fine-tuning pipelines.",
        }],
      },
      {
        keyword: "Engineering team recruitment",
        status: "dont-have",
        reason: "No saved experience, project, or leadership fact documents recruitment or team building.",
        evidence: [],
      },
    ],
    ["Production AI solutions", "Fine-tuning and post-training", "Engineering team recruitment"],
    facts
  );

  assert.deepEqual(
    assessments?.map(({ keyword, status }) => ({ keyword, status })),
    [
      { keyword: "Production AI solutions", status: "have" },
      { keyword: "Fine-tuning and post-training", status: "partial" },
      { keyword: "Engineering team recruitment", status: "dont-have" },
    ]
  );
  assert.equal(assessments?.[0].evidence[0].sourceLabel, "Experience: AI Engineer");
});

test("rejects incomplete or unsupported model assessments instead of guessing", () => {
  const facts = candidateKnowledgeFacts(knowledgeBase());
  const expectedKeywords = ["Production AI solutions", "Engineering team recruitment"];
  const incomplete = [{
    keyword: "Production AI solutions",
    status: "have",
    reason: "The candidate delivered AI products.",
    evidence: [{
      sourceId: "achievement:ai-role:delivery",
      quote: "Delivered AI products to production.",
    }],
  }];
  const forgedQuote = [
    ...incomplete,
    {
      keyword: "Engineering team recruitment",
      status: "have",
      reason: "The candidate recruited a team.",
      evidence: [{
        sourceId: "achievement:ai-role:delivery",
        quote: "Recruited and built a large engineering team.",
      }],
    },
  ];

  assert.equal(
    validateCandidateKeywordAssessments(incomplete, expectedKeywords, facts),
    null
  );
  assert.equal(
    validateCandidateKeywordAssessments(forgedQuote, expectedKeywords, facts),
    null
  );
});

test("retrieves only the top five relevant facts and packs deduplicated excerpts within the input budget", () => {
  const facts = Array.from({ length: 250 }, (_, index) => ({
    sourceId: `project:${index}`,
    sourceType: "project" as const,
    sourceLabel: "Project",
    text: index === 249
      ? "Built Python automation for production reporting."
      : `Archived project note ${index}.`,
  }));
  const sets = retrieveKeywordFactCandidates(["Python"], facts);
  const bundles = buildCandidateKeywordBundles(sets, "bounded system prompt");

  assert.equal(sets[0].candidates.length, 1);
  assert.equal(sets[0].candidates[0].fact.sourceId, "project:249");
  assert.ok(sets[0].candidates.length <= MAX_CANDIDATE_FACTS_PER_KEYWORD);
  assert.equal(bundles.length, 1);
  assert.ok(
    new TextEncoder().encode(`bounded system prompt${bundles[0].user}`).byteLength <=
      MAX_CANDIDATE_BUNDLE_BYTES
  );
  const payload = JSON.parse(bundles[0].user) as {
    candidateFacts: { factId: string; excerpts: string[] }[];
  };
  assert.equal(payload.candidateFacts.length, 1);
  assert.equal(payload.candidateFacts[0].excerpts[0], facts[249].text);
});

test("rejects unknown fact IDs and missing keyword output without scheduling retries", () => {
  const facts = [
    {
      sourceId: "skill:python",
      sourceType: "skill" as const,
      sourceLabel: "Skills",
      text: "Python automation",
    },
    {
      sourceId: "skill:rag",
      sourceType: "skill" as const,
      sourceLabel: "Skills",
      text: "Retrieval augmented generation",
    },
  ];
  const sets = retrieveKeywordFactCandidates(["Python", "RAG"], facts);
  const resolution = resolveFactIdAssessments(
    {
      assessments: [{
        keyword: "Python",
        status: "have",
        reason: "A matching skill is documented.",
        factIds: ["skill:unknown"],
      }],
    },
    sets
  );

  assert.deepEqual(resolution.resolved, []);
  assert.deepEqual([...resolution.unresolved], [
    ["Python", "INVALID_CITATION"],
    ["RAG", "INCOMPLETE_OUTPUT"],
  ]);
});

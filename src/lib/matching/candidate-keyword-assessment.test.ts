import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmptyKnowledgeBase } from "@/lib/knowledge-base";
import {
  candidateKnowledgeFactBatches,
  candidateKnowledgeFacts,
  MAX_CANDIDATE_FACT_BATCH_CHARS,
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

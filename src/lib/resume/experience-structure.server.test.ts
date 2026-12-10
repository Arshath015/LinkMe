import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GroqAllKeysExhaustedError,
  GroqRequestError,
} from "@/lib/groq/client";
import { restructureResumeExperience } from "@/lib/resume/experience-structure.server";
import type { ResolvedResume } from "@/lib/types";

const CONCEPTS = [
  "invoice search",
  "sales forecasting",
  "product catalog",
  "customer support",
  "claims review",
  "billing operations",
  "analytics reporting",
];

function largeResume(entryCount = 4): ResolvedResume {
  return {
    format: "domestic",
    domain: "ai-engineer",
    name: "Test Candidate",
    tagline: "AI Engineer",
    location: "",
    contact: { phone: "", email: "", linkedin: "", github: "", portfolio: "" },
    summary: "",
    experience: Array.from({ length: entryCount }, (_, experienceIndex) => ({
      title: `Engineer ${experienceIndex}`,
      company: `Company ${experienceIndex}`,
      location: "",
      dateRange: "2020 - 2024",
      bullets: CONCEPTS.map(
        (concept, bulletIndex) =>
          `Built ${concept} APIs with Python and Flask for team ${experienceIndex}-${bulletIndex}.`
      ),
      sourceExperienceId: `role-${experienceIndex}`,
      sourceBulletIds: CONCEPTS.map((_, bulletIndex) => `role-${experienceIndex}-fact-${bulletIndex}`),
    })),
    education: [],
    skills: [],
    projects: [],
    certifications: [],
    includePublications: false,
    includeLeadership: false,
  };
}

function suggestionFor(item: { id: string; factId: string; text: string }) {
  return {
    id: item.id,
    factId: item.factId,
    bullets: [{
      factId: item.factId,
      text: item.text,
      evidenceQuotes: [item.text],
    }],
  };
}

function requestItems(request: { user: string }): Array<{ id: string; factId: string; text: string }> {
  return (JSON.parse(request.user) as {
    items: Array<{ id: string; factId: string; text: string }>;
  }).items;
}

test("rewrites four separate seven-bullet roles in bounded 2-3 bullet calls", async () => {
  const resume = largeResume();
  const entryCompanies = new Set(resume.experience.map((entry) => entry.company));
  let activeCalls = 0;
  let maxActiveCalls = 0;
  let calls = 0;

  const result = await restructureResumeExperience(resume, {
    deadlineAt: Date.now() + 10_000,
    call: async (request) => {
      activeCalls++;
      calls++;
      maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
      try {
        const body = JSON.parse(request.user) as {
          roleContext: { company: string };
          items: Array<{ id: string; factId: string; text: string }>;
        };
        assert.ok(entryCompanies.has(body.roleContext.company));
        assert.ok(body.items.length >= 1 && body.items.length <= 3);
        assert.ok(body.items.every((item) => item.factId.startsWith(`role-${body.roleContext.company.slice(-1)}-`)));
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { items: body.items.map(suggestionFor) };
      } finally {
        activeCalls--;
      }
    },
  });

  assert.equal(calls, 12);
  assert.ok(maxActiveCalls <= 2);
  assert.equal(result.experience.length, 4);
  assert.ok(result.experience.every((entry) => entry.bullets.length === 7));
  assert.ok(result.experience.every((entry) => entry.rewriteStatus === "rewritten"));
  assert.ok(result.experience.flatMap((entry) => entry.bullets).every((bullet) => bullet.length <= 320));
});

test("recovers a truncated first response with one targeted retry", async () => {
  const resume = largeResume(1);
  let calls = 0;
  const result = await restructureResumeExperience(resume, {
    deadlineAt: Date.now() + 10_000,
    call: async (request) => {
      calls++;
      if (calls === 1) throw new GroqRequestError("truncated", [], "truncated");
      return { items: requestItems(request).map(suggestionFor) };
    },
  });

  assert.equal(calls, 4);
  assert.equal(result.experience[0].rewriteStatus, "rewritten");
  assert.equal(result.experience[0].bullets.length, 7);
});

test("keeps a still-truncated micro-batch verbatim after its single retry", async () => {
  const resume = largeResume(1);
  let calls = 0;
  const result = await restructureResumeExperience(resume, {
    deadlineAt: Date.now() + 10_000,
    call: async (request) => {
      calls++;
      const items = requestItems(request);
      if (items.some((item) => item.id.endsWith("bullet-0"))) {
        throw new GroqRequestError("truncated", [], "truncated");
      }
      return { items: items.map(suggestionFor) };
    },
  });

  assert.equal(calls, 4);
  assert.equal(result.experience[0].rewriteStatus, "partially_rewritten");
  assert.deepEqual(result.experience[0].bullets.slice(0, 3), resume.experience[0].bullets.slice(0, 3));
  assert.equal(result.experience[0].bullets.length, 7);
});

test("preserves source bullets after invalid fact IDs without retry storms", async () => {
  const resume = largeResume(1);
  let calls = 0;
  const result = await restructureResumeExperience(resume, {
    deadlineAt: Date.now() + 10_000,
    call: async (request) => {
      calls++;
      const items = requestItems(request);
      const invalidateBatch = items.some((item) => item.id.endsWith("bullet-0"));
      return {
        items: items.map((item) => {
          const suggestion = suggestionFor(item);
          return invalidateBatch
            ? {
                ...suggestion,
                factId: "unknown-fact",
                bullets: [{ ...suggestion.bullets[0], factId: "unknown-fact" }],
              }
            : suggestion;
        }),
      };
    },
  });

  assert.equal(calls, 4);
  assert.equal(result.experience[0].rewriteStatus, "partially_rewritten");
  assert.deepEqual(result.experience[0].bullets.slice(0, 3), resume.experience[0].bullets.slice(0, 3));
  assert.equal(result.experience[0].bullets.length, 7);
});

test("preserves all originals immediately when the provider is rate-limited", async () => {
  const resume = largeResume(1);
  let calls = 0;
  const result = await restructureResumeExperience(resume, {
    deadlineAt: Date.now() + 10_000,
    call: async () => {
      calls++;
      throw new GroqAllKeysExhaustedError("rate limited", []);
    },
  });

  assert.equal(calls, 3);
  assert.equal(result.experience[0].rewriteStatus, "preserved_original");
  assert.deepEqual(result.experience[0].bullets, resume.experience[0].bullets);
});

test("does not start rewriting after the shared deadline expires", async () => {
  const resume = largeResume(1);
  let calls = 0;
  const result = await restructureResumeExperience(resume, {
    deadlineAt: Date.now() - 1,
    call: async () => {
      calls++;
      return { items: [] };
    },
  });

  assert.equal(calls, 0);
  assert.equal(result.experience[0].rewriteStatus, "preserved_original");
  assert.deepEqual(result.experience[0].bullets, resume.experience[0].bullets);
});

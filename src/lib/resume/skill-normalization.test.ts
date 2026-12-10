import assert from "node:assert/strict";
import { test } from "node:test";
import { buildResumeDocx } from "@/lib/docx/resumeDocx";
import { renderDocxBuffer } from "@/lib/docx/render";
import { extractTextFromUpload } from "@/lib/jd/parseUpload";
import { normalizeResolvedResumeSkills } from "@/lib/resume/skill-normalization";
import type { ResolvedResume } from "@/lib/types";

const resume: ResolvedResume = {
  format: "domestic",
  domain: "ai-engineer",
  name: "Candidate",
  tagline: "",
  contact: { phone: "", email: "", linkedin: "", github: "", portfolio: "" },
  summary: "",
  experience: [],
  education: [],
  skills: [
    {
      category: "Agentic AI & LLM Systems",
      sourceCategory: "Agentic AI & LLM Systems",
      items: "REST APIs, LLMs, Python Programming, Computer Vision",
    },
    {
      category: "agentic ai and llm systems",
      sourceCategory: "Agentic AI and LLM Systems",
      items: "REST API, Large Language Models, Python, computer vision",
    },
    {
      category: "Core Competencies",
      sourceCategory: "Core Competencies",
      items: "REST API, LLM, Python Programming",
    },
  ],
  projects: [],
  certifications: [],
  includePublications: false,
  includeLeadership: false,
};

test("merges duplicate skill headers and canonicalizes aliases across the rendered skills section", () => {
  const normalized = normalizeResolvedResumeSkills(resume);

  assert.deepEqual(normalized.skills, [{
    category: "Agentic AI & LLM Systems",
    sourceCategory: "Agentic AI & LLM Systems",
    items: "REST APIs, LLMs, Python Programming, Computer Vision",
  }]);
  assert.deepEqual(resume.skills.map((skill) => skill.category), [
    "Agentic AI & LLM Systems",
    "agentic ai and llm systems",
    "Core Competencies",
  ]);
});

test("renders normalized skill categories and aliases once in DOCX", async () => {
  const normalizedResume = normalizeResolvedResumeSkills(resume);
  const docx = await renderDocxBuffer(buildResumeDocx(normalizedResume));
  const docxText = await extractTextFromUpload(
    new File([Uint8Array.from(docx)], "resume.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    })
  );

  const normalized = docxText.replace(/\s+/g, " ");
  assert.equal((normalized.match(/Agentic AI & LLM Systems/gi) ?? []).length, 1);
  assert.equal((normalized.match(/REST APIs/gi) ?? []).length, 1);
  assert.equal((normalized.match(/\bREST API\b/gi) ?? []).length, 0);
  assert.equal((normalized.match(/\bLLMs\b/gi) ?? []).length, 1);
  assert.equal((normalized.match(/Large Language Models/gi) ?? []).length, 0);
  assert.equal((normalized.match(/Python Programming/gi) ?? []).length, 1);
  assert.equal((normalized.match(/\bComputer Vision\b/gi) ?? []).length, 1);
  assert.doesNotMatch(normalized, /Core Competencies/i);
});

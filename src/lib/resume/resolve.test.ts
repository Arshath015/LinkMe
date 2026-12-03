import assert from "node:assert/strict";
import { test } from "node:test";
import { getSeedKnowledgeBase } from "@/lib/knowledge-base";
import { customSectionsForResume } from "@/lib/resume/resolve";
import { computeAtsScore } from "@/lib/matching/ats-score";
import type { JDAnalysis, ResolvedResume } from "@/lib/types";

test("includes only opted-in custom sections with factual entries in resume content and ATS scoring", () => {
  const knowledgeBase = getSeedKnowledgeBase();
  knowledgeBase.customSections = [
    {
      id: "publication",
      title: "Publication",
      description: "",
      includeInResume: true,
      fields: [
        { id: "title", label: "Publication Title", type: "text", placeholder: "", helpText: "", required: true },
        { id: "venue", label: "Venue", type: "text", placeholder: "", helpText: "", required: true },
      ],
      entries: [
        {
          id: "paper",
          values: { title: "Adaptive entropy based weighted decision optimization", venue: "ICC3 2026 conference" },
        },
        { id: "empty", values: { title: "", venue: "" } },
      ],
    },
    {
      id: "volunteering",
      title: "Volunteering",
      description: "",
      includeInResume: false,
      fields: [{ id: "role", label: "Role", type: "text", placeholder: "", helpText: "", required: false }, { id: "detail", label: "Detail", type: "textarea", placeholder: "", helpText: "", required: false }],
      entries: [{ id: "volunteer-role", values: { role: "Event volunteer", detail: "Organized a community event" } }],
    },
  ];

  const sections = customSectionsForResume(knowledgeBase);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].title, "Publication");
  assert.equal(sections[0].entries.length, 1);

  const resume: ResolvedResume = {
    format: "domestic",
    domain: "default",
    name: "Candidate",
    tagline: "",
    contact: { phone: "", email: "", linkedin: "", github: "", portfolio: "" },
    summary: "",
    experience: [],
    education: [],
    skills: [],
    projects: [],
    certifications: [],
    customSections: sections,
    includePublications: false,
    includeLeadership: false,
  };
  const jd: JDAnalysis = {
    jobTitle: "Research Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "other-international",
    responsibilities: [],
    requiredSkills: ["Adaptive entropy based weighted decision optimization"],
    preferredSkills: [],
    atsKeywords: [],
    seniorityLevel: "",
    summary: "",
  };

  assert.deepEqual(computeAtsScore(resume, jd).matchedKeywords, [
    "adaptive entropy based weighted decision optimization",
  ]);
});

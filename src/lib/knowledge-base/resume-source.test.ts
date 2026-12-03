import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractResumeExperienceTimelines,
  extractResumeProfileLinks,
  extractResumeProjects,
  extractResumeSkillCategories,
} from "@/lib/knowledge-base/resume-source";

const resumeText = `SAMPLE CANDIDATE
AI ENGINEER | AUTOMATION & AGENTIC AI | FULL-STACK
+971 500000000 | [LinkedIn](https://www.linkedin.com/in/example) | [GitHub](https://github.com/example) | [Portfolio](https://portfolio.example)

SUMMARY
AI engineer building production systems.

PROFESSIONAL EXPERIENCE
AI Automation Engineer | Northwind | Bangalore Mar 2026 - Present
AI Engineer | Contoso Projects LLP | Hyderabad May 2025 - Feb 2026
AI / ML Developer Intern | Fabrikam | Chennai Dec 2024 - May 2025
AI Intern | Tailspin | Chennai Dec 2023 - Jan 2024

EDUCATION
B.Tech | 2021 - 2025

KEY SKILLS
Agentic AI & LLM Systems: LangChain, LangGraph, RAG (Azure AI Search, Azure OpenAI), prompt engineering
Computer Vision & Deep Learning: PyTorch, TensorFlow/Keras, OpenCV

PROJECTS
Sample Helpdesk - Multi-Agent Support System (Python, FastAPI, Ollama, LangGraph, React)
Built a multi-agent system that classifies requests by intent and severity from
full conversation history and generates actionable responses.
Sample Learning Agent with Review Loop
Built an agent that improves over time through self-evaluation and persistent memory.

CERTIFICATIONS
GenAI Certified Specialist`;

test("extracts embedded profile links from display-text hyperlinks", () => {
  assert.deepEqual(extractResumeProfileLinks(resumeText), {
    linkedin: "https://www.linkedin.com/in/example",
    github: "https://github.com/example",
    portfolio: "https://portfolio.example/",
  });
  assert.deepEqual(extractResumeProfileLinks("Name | LinkedIn | GitHub\nSUMMARY\n..."), {
    linkedin: "",
    github: "",
    portfolio: "",
  });
});

test("recovers every experience date range without reading education years as jobs", () => {
  assert.deepEqual(
    extractResumeExperienceTimelines(resumeText).map(({ startDate, endDate, current }) => ({
      startDate,
      endDate,
      current,
    })),
    [
      { startDate: "2026-03", endDate: "", current: true },
      { startDate: "2025-05", endDate: "2026-02", current: false },
      { startDate: "2024-12", endDate: "2025-05", current: false },
      { startDate: "2023-12", endDate: "2024-01", current: false },
    ]
  );
});

test("extracts dated internships from a separately titled section", () => {
  assert.deepEqual(
    extractResumeExperienceTimelines(`SUMMARY
AI engineer.

INTERNSHIPS
Computer Vision Intern | Northstar Labs | Remote | Jun 2023 - Aug 2023
Machine Learning Intern | Bright Systems | Chennai | Jan 2023 - Mar 2023

EDUCATION
B.Tech | 2020 - 2024`).map(({ title, company, startDate, endDate }) => ({
      title,
      company,
      startDate,
      endDate,
    })),
    [
      {
        title: "Computer Vision Intern",
        company: "Northstar Labs",
        startDate: "2023-06",
        endDate: "2023-08",
      },
      {
        title: "Machine Learning Intern",
        company: "Bright Systems",
        startDate: "2023-01",
        endDate: "2023-03",
      },
    ]
  );
});

test("keeps resume skill categories separate and splits only top-level commas", () => {
  assert.deepEqual(extractResumeSkillCategories(resumeText), [
    {
      category: "Agentic AI & LLM Systems",
      domains: [],
      items: ["LangChain", "LangGraph", "RAG (Azure AI Search, Azure OpenAI)", "prompt engineering"],
    },
    {
      category: "Computer Vision & Deep Learning",
      domains: [],
      items: ["PyTorch", "TensorFlow/Keras", "OpenCV"],
    },
  ]);
});

test("splits named projects from their wrapped descriptions", () => {
  assert.deepEqual(
    extractResumeProjects(resumeText).map(({ name, stack, text }) => ({ name, stack, text })),
    [
      {
        name: "Sample Helpdesk - Multi-Agent Support System",
        stack: ["Python", "FastAPI", "Ollama", "LangGraph", "React"],
        text: "Built a multi-agent system that classifies requests by intent and severity from full conversation history and generates actionable responses.",
      },
      {
        name: "Sample Learning Agent with Review Loop",
        stack: [],
        text: "Built an agent that improves over time through self-evaluation and persistent memory.",
      },
    ]
  );
});

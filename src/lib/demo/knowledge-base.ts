/** SAMPLE DATA: a fictional candidate used by the one-click demo. */
import type { KnowledgeBase } from "@/lib/knowledge-base/types";

export const DEMO_NAME = "Maya Demo";

const bullet = (id: string, tags: string[], text: string) => ({ id, tags, text, variants: [], metrics: [] });
const summary = "Data and AI developer with sample experience in Python, SQL, Power BI and workflow automation.";

export function demoKnowledgeBase(empty: KnowledgeBase): KnowledgeBase {
  return {
    ...empty,
    careerPath: "Data and AI",
    profile: {
      ...empty.profile,
      location: { city: "Dubai", country: "UAE" },
      contact: { ...empty.profile.contact, phone: "+971 50 000 0000" },
      taglines: { default: "DATA AND AI DEVELOPER" },
      summaryVariants: { default: summary },
      gulf: { ...empty.profile.gulf, currentLocationLabel: "Dubai, UAE", languages: [{ name: "English", level: "Fluent" }] },
    },
    experience: [
      {
        id: "demo-retail",
        company: "Sample Retail LLC",
        location: "Dubai",
        startDate: "2024-02",
        endDate: null,
        endDateLabel: "Present",
        titleVariants: { default: "Data Analyst" },
        category: "job",
        bullets: [
          bullet("demo-retail-1", ["power bi", "reporting"], "Built weekly sales dashboards in Power BI for store managers."),
          bullet("demo-retail-2", ["sql", "data"], "Wrote SQL queries to clean and combine order and inventory data."),
          bullet("demo-retail-3", ["python", "automation"], "Automated a daily stock report with Python and scheduled jobs."),
        ],
      },
      {
        id: "demo-studio",
        company: "Example Software Studio",
        location: "Chennai",
        startDate: "2023-01",
        endDate: "2023-12",
        endDateLabel: "2023-12",
        titleVariants: { default: "Junior Developer" },
        category: "job",
        bullets: [
          bullet("demo-studio-1", ["fastapi", "rest api"], "Developed REST APIs with FastAPI and PostgreSQL for a booking tool."),
          bullet("demo-studio-2", ["docker", "git"], "Packaged services with Docker and reviewed changes through Git."),
        ],
      },
    ],
    projects: [
      {
        id: "demo-faq-bot",
        name: "Support FAQ Assistant",
        experienceIds: [],
        stack: ["Python", "LangChain", "RAG"],
        tags: ["llm", "rag"],
        text: "Built a retrieval assistant with LangChain that answers support questions from approved documents.",
        variants: [],
        category: "personal-project",
      },
      {
        id: "demo-forecast",
        name: "Demand Forecast Notebook",
        experienceIds: [],
        stack: ["Python", "Excel"],
        tags: ["data analysis"],
        text: "Compared simple forecasting methods in Python and shared results with an Excel summary.",
        variants: [],
        category: "college-project",
      },
    ],
    skills: [
      { category: "Programming and Data", domains: ["default"], items: ["Python", "SQL", "PostgreSQL", "Excel"] },
      { category: "Tools", domains: ["default"], items: ["Power BI", "FastAPI", "Docker", "Git", "LangChain"] },
    ],
    education: [
      { degree: "BSc", field: "Computer Science", detail: "", institution: "Sample University", location: "Chennai", startYear: 2019, endYear: 2022 },
    ],
    certifications: [{ name: "Sample Data Analytics Certificate", issuer: "Sample Institute", detail: null }],
    coverLetterReference: {
      salutation: "Dear Hiring Manager,",
      closing: "Thank you for your time.",
      signOff: DEMO_NAME,
      toneNotes: ["Short, factual and direct."],
      referenceLetterFullText: "",
    },
  };
}

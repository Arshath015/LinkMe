/** Keyword-only job analysis used when the AI service cannot be reached. */
import type { JDAnalysis } from "@/lib/types";

const LEXICON = [
  "Python", "Java", "JavaScript", "TypeScript", "C++", "C#", "SQL", "NoSQL", "React", "Next.js", "Node.js", "Angular",
  "FastAPI", "Django", "Flask", "REST API", "GraphQL", "HTML", "CSS", "AWS", "Azure", "Google Cloud", "Docker",
  "Kubernetes", "CI/CD", "Git", "Linux", "Terraform", "Machine Learning", "Deep Learning", "PyTorch", "TensorFlow",
  "LangChain", "LangGraph", "RAG", "LLM", "Prompt Engineering", "Computer Vision", "NLP", "Power BI", "Tableau",
  "Excel", "Data Analysis", "Data Pipelines", "ETL", "Spark", "PostgreSQL", "MySQL", "MongoDB", "Redis", "Agile",
  "Scrum", "Jira", "Figma", "SEO", "Content Writing", "Salesforce", "SAP", "Accounting", "Audit", "Project Management",
  "Communication", "Leadership", "Automation", "n8n", "Testing",
];

function mentions(text: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9+#])`, "i").test(text);
}

export function keywordOnlyAnalysis(
  text: string
): Omit<JDAnalysis, "region" | "yearsExperienceRequired"> {
  const found = LEXICON.filter((term) => mentions(text, term));
  const firstLine = text.split(/[\n.]/)[0]?.split(",")[0]?.trim() ?? "";
  return {
    jobTitle: firstLine.slice(0, 80),
    company: "",
    location: /\b(dubai|abu dhabi|sharjah|riyadh|doha|bangalore|bengaluru|chennai|remote)\b/i.exec(text)?.[0] ?? "",
    isRemote: /\bremote\b/i.test(text),
    responsibilities: [],
    requiredSkills: found,
    preferredSkills: [],
    atsKeywords: found,
    seniorityLevel: "",
    summary: "Basic keyword analysis: the AI service was unavailable, so review these results carefully.",
    educationRequirements: [],
    certificationRequirements: [],
  };
}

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

function extractMandatorySkills(text: string): string[] {
  return [...text.matchAll(/^\s*mandatory\s+skills?\s*:\s*(.+?)\s*$/gim)]
    .flatMap(([, skills]) => skills.split(/\s*[,;|]\s*/))
    .map((skill) => skill.replace(/^[*-]\s*/, "").replace(/[.;]+$/, "").trim())
    .filter(Boolean);
}

export function keywordOnlyAnalysis(
  text: string
): Omit<JDAnalysis, "region" | "yearsExperienceRequired"> {
  const found = extractMandatorySkills(text);
  const keywords = found.length ? found : LEXICON.filter((term) => mentions(text, term));
  const firstLine = text.split(/[\n.]/)[0]?.split(",")[0]?.trim() ?? "";
  return {
    jobTitle: firstLine.slice(0, 80),
    company: "",
    location: /\b(dubai|abu dhabi|sharjah|riyadh|doha|bangalore|bengaluru|chennai|remote)\b/i.exec(text)?.[0] ?? "",
    isRemote: /\bremote\b/i.test(text),
    responsibilities: [],
    requiredSkills: keywords,
    preferredSkills: [],
    atsKeywords: keywords,
    seniorityLevel: "",
    summary: "Basic keyword analysis: the AI service was unavailable. Extracted keywords may be incomplete; verify them against the full job description.",
    educationRequirements: [],
    certificationRequirements: [],
  };
}

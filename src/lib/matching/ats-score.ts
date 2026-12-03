import "server-only";
import type { ResolvedResume } from "@/lib/resume/resolve";
import type { JDAnalysis } from "@/lib/types";
import { callGroqJSON } from "@/lib/groq/client";
import { uniqueJdKeywords } from "@/lib/jd/keywords";

export interface AtsResult {
  score: number; // 0-100
  matchedKeywords: string[];
  missingKeywords: string[];
}

function flattenResumeText(resume: ResolvedResume): string {
  return [
    resume.tagline,
    resume.summary,
    ...resume.experience.flatMap((e) => [e.title, e.contextLine ?? "", ...e.bullets]),
    ...resume.skills.map((s) => s.items),
    ...resume.projects.map((p) => `${p.name} ${p.stack} ${p.text}`),
    ...resume.certifications.map((c) => `${c.name} ${c.issuer} ${c.detail ?? ""}`),
    ...(resume.customSections ?? []).flatMap((section) => [
      section.title,
      ...section.entries.flatMap((entry) => Object.values(entry)),
    ]),
  ]
    .join(" \n ")
    .toLowerCase();
}

function normalizeKeyword(k: string): string {
  return k.trim().toLowerCase();
}

const EDUCATION_FOUNDATION_KEYWORDS = new Set([
  "computer science fundamentals",
  "computer science foundation",
  "fundamentals of computer science",
  "cs fundamentals",
  "data structures",
  "data structures and algorithms",
  "algorithms",
  "statistics",
  "statistical analysis",
  "mathematics",
  "linear algebra",
  "probability",
  "calculus",
]);

export function educationMaySupportKeyword(keyword: string): boolean {
  return EDUCATION_FOUNDATION_KEYWORDS.has(
    keyword.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ")
  );
}

function containsTerm(haystack: string, term: string): boolean {
  const t = term.trim();
  if (!t) return false;
  // word-boundary-ish check; falls back to substring for multi-word phrases
  const pattern = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${pattern}\\b`, "i").test(haystack) || haystack.includes(t);
}

export function keywordAppearsLiterally(haystack: string, keyword: string): boolean {
  return containsTerm(haystack.toLowerCase(), keyword.trim().toLowerCase());
}

function semanticMatch(haystack: string, keyword: string): boolean {
  const phrase = keyword.replace(/\s+/g, " ").trim();
  const phraseKey = phrase.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(?:google cloud platform(?: services)?|google cloud services|gcp services)$/.test(phraseKey)) {
    return /\b(?:gcp|google cloud(?: platform)?)\b/i.test(haystack);
  }
  if (phraseKey === "kubernetes") {
    return /\b(?:kubernetes|k8s)\b/i.test(haystack);
  }
  if (/^(?:containerization|containerisation|containerized workloads)$/.test(phraseKey)) {
    return /\b(?:container\w*|docker|kubernetes|k8s|podman)\b/i.test(haystack);
  }
  if (/^(?:infrastructure as code|iac)$/.test(phraseKey)) {
    return /\b(?:infrastructure as code|terraform|opentofu|cloudformation|pulumi|ansible)\b/i.test(haystack);
  }
  if (phraseKey === "cloud security") {
    return (
      /\b(?:cloud|aws|azure|gcp|google cloud)\b/i.test(haystack) &&
      /\b(?:security|secure|secured|securing|iam|identity and access management)\b/i.test(haystack)
    );
  }
  if (phraseKey === "cloud infrastructure automation") {
    return (
      /\b(?:cloud|aws|azure|gcp|google cloud)\b/i.test(haystack) &&
      /\b(?:infrastructure|terraform|opentofu|cloudformation|pulumi)\b/i.test(haystack) &&
      /\b(?:automat\w*|provision\w*|deploy\w*)\b/i.test(haystack)
    );
  }
  if (/^english(?: language)? proficiency$/.test(phraseKey)) {
    return (
      /\benglish\b/i.test(haystack) &&
      /\b(?:fluent|proficient|advanced|professional|native|c[12])\b/i.test(haystack)
    );
  }
  if (/^english(?: language)?(?: proficiency)? (?:c1|c2)(?: proficiency)?$/.test(phraseKey)) {
    const level = phraseKey.includes("c2") ? "c2" : "c1";
    return /\benglish\b/i.test(haystack) && new RegExp(`\\b${level}\\b`, "i").test(haystack);
  }
  if (/^(?:ai ml workloads?|ai ml workload deployment|ai ml workload support)$/.test(phraseKey)) {
    const aiMlEvidence =
      /\b(?:ai\s*\/\s*ml|ai\s+and\s+machine learning|artificial intelligence(?:\s+and\s+machine learning)?|machine learning|ml)\b/i.test(
        haystack
      );
    const workloadEvidence = /\b(?:workloads?|models?|applications?|inference services?|pipelines?)\b/i.test(haystack);
    const deploymentRequired = /\bdeploy(?:ment|ments|ed|ing)?\b/.test(phraseKey);
    const deploymentEvidence = /\b(?:deploy(?:ment|ments|ed|ing)?|shipp(?:ed|ing)|launch(?:ed|ing)?)\b/i.test(
      haystack
    );
    return aiMlEvidence && workloadEvidence && (!deploymentRequired || deploymentEvidence);
  }
  if (/^cloud cost optimization$/.test(phraseKey)) {
    return (
      /\b(?:cloud|aws|azure|gcp|google cloud)\b/i.test(haystack) &&
      /\b(?:cost|spend|expenses?)\b/i.test(haystack) &&
      /\b(?:optim\w*|reduc\w*|sav\w*)\b/i.test(haystack)
    );
  }
  const asksForAiVideoGeneration =
    /\bvideo\b/.test(phrase) && /\b(?:ai|generative|generat\w*|creat\w*|produc\w*)\b/.test(phrase);
  if (asksForAiVideoGeneration) {
    const describesVideoProduction = /\b(?:video|videos|reels?|films?)\b/i.test(haystack) &&
      /\b(?:generat\w*|creat\w*|produc\w*|render\w*)\b/i.test(haystack);
    const namesVideoGenerationTool =
      /\b(?:higgsfield|seedance|runway|pika|sora|kling|veo)\b/i.test(haystack) ||
      /\b(?:luma dream machine|stable video diffusion)\b/i.test(haystack);
    return describesVideoProduction && namesVideoGenerationTool;
  }
  if (["cloud deployment", "cloud deployments", "cloud hosting"].includes(phrase)) {
    return (
      /\b(?:deploy(?:ed|ing|ment|ments)?|host(?:ed|ing)?)\b/i.test(haystack) &&
      /\b(?:azure|aws|gcp|google cloud|supabase|vercel|railway|render|fly\.io|heroku|netlify|digitalocean|docker)\b/i.test(
        haystack
      )
    );
  }
  if (["data pipeline", "data pipelines"].includes(phrase)) {
    return /\b(?:etl|data ingestion|data processing|ingestion pipeline|data pipeline)\b/i.test(haystack);
  }
  if (["ai model training", "model training"].includes(phrase)) {
    return (
      /\b(?:train(?:ed|ing)?|fine[- ]tun(?:e|ed|ing))\b/i.test(haystack) &&
      /\b(?:model|controlnet|diffusion|cnn|neural network)\b/i.test(haystack)
    );
  }
  if (["ml model", "ml models", "machine learning model", "machine learning models"].includes(phrase)) {
    return (
      /\b(?:machine learning|ml models?|predictive modeling|controlnet|diffusion model|cnn training)\b/i.test(
        haystack
      ) ||
      (/\b(?:train(?:ed|ing)?|fine[- ]tun(?:e|ed|ing))\b/i.test(haystack) && /\bmodel\b/i.test(haystack))
    );
  }
  if (["model deployment", "model deployments"].includes(phrase)) {
    return (
      /\b(?:deploy(?:ed|ing|ment|ments)?|shipp(?:ed|ing))\b/i.test(haystack) &&
      /\b(?:ai|ml|machine learning|model|inference|rag|llm)\b/i.test(haystack)
    );
  }
  if (["performance optimization", "performance optimisation"].includes(phrase)) {
    return (
      /\b(?:perform\w*|latency|throughput|efficien(?:cy|t)|inference speed)\b/i.test(haystack) &&
      /\b(?:optim\w*|benchmark\w*|improv\w*|tuning|tuned|scoring|scored)\b/i.test(haystack)
    );
  }
  if (["model validation", "model evaluation"].includes(phrase)) {
    return (
      /\b(?:model|generation model|ml model|machine learning)\b/i.test(haystack) &&
      /\b(?:benchmark\w*|evaluat\w*|validat\w*|test(?:ing|ed)?|quality scor\w*)\b/i.test(haystack)
    );
  }
  if (["neural network", "neural networks"].includes(phrase)) {
    return /\b(?:neural networks?|cnn(?:s)?|convolutional neural networks?|deep learning|controlnet|pytorch)\b/i.test(
      haystack
    );
  }
  if (["statistics", "statistical analysis"].includes(phrase)) {
    return /\b(?:statistic\w*|roc(?: curve)?|p[- ]?value|hypothesis test\w*|standard deviation|confidence interval|entropy)\b/i.test(
      haystack
    );
  }
  if (["pattern recognition", "pattern-recognition"].includes(phrase)) {
    const visualTask =
      /\b(?:computer vision|image|face|object|visual)\b/i.test(haystack) &&
      /\b(?:recognition|recognize|classif\w*|detect\w*|matching|verification)\b/i.test(haystack);
    return visualTask;
  }
  if (["computer science fundamentals", "computer science foundation"].includes(phrase)) {
    return (
      /\b(?:computer science|data structures|algorithms and data structures)\b/i.test(haystack) ||
      (/\b(?:b\.?tech|bachelor|degree)\b/i.test(haystack) &&
        /\b(?:artificial intelligence and data science|computer science|information technology)\b/i.test(haystack))
    );
  }
  if (["cross-functional collaboration", "cross functional collaboration"].includes(phrase)) {
    const roles =
      haystack.match(/\b(?:designers?|architects?|engineers?|managers?|clients?|stakeholders?|sales|marketing|product)\b/gi) ??
      [];
    return (
      /\b(?:collaborat\w*|work(?:ed|ing)? with|partner(?:ed|ing)? with|coordinat\w*)\b/i.test(haystack) &&
      new Set(roles.map((role) => role.toLowerCase())).size >= 2
    );
  }
  if (["real-time data processing", "real time data processing"].includes(phrase)) {
    return (
      /\b(?:real[- ]time|live|streaming)\b/i.test(haystack) &&
      /\b(?:data|feed|stream|process\w*|analytics|camera|weather)\b/i.test(haystack)
    );
  }
  if (["data collection", "data collection methods"].includes(phrase)) {
    return (
      /\b(?:collect\w*|gather\w*|ingest\w*)\b/i.test(haystack) &&
      /\b(?:data|dataset|images?|samples?|records|renders|leads)\b/i.test(haystack)
    );
  }
  return false;
}

/**
 * Whether a (lowercased) keyword is covered by the (lowercased) text.
 *
 * JD analysis often produces compound keywords that never appear literally on
 * any resume, so those are read the way a person would:
 *   "javascript/typescript"            -> both parts are present
 *   "aws or gcp"                       -> either is present
 *   "large language models (llms)"     -> the phrase or its bracketed alias
 *   "cloud deployment"                 -> a deployment/hosting action on a named platform
 */
export function keywordMatches(haystack: string, keyword: string): boolean {
  const kw = normalizeKeyword(keyword);
  if (!kw) return true;
  if (containsTerm(haystack, kw)) return true;
  if (semanticMatch(haystack, kw)) return true;

  const bracket = kw.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (bracket) {
    const [, base, inside] = bracket;
    return keywordMatches(haystack, base) || inside.split(/,|\/|\bor\b/).some((p) => containsTerm(haystack, p));
  }
  if (/\s+or\s+/.test(kw)) return kw.split(/\s+or\s+/).some((p) => keywordMatches(haystack, p));
  if (kw.includes("/")) return kw.split("/").every((p) => keywordMatches(haystack, p));
  return false;
}

/** Deterministic keyword coverage - fast, reproducible, no LLM call needed. */
export function computeAtsScore(resume: ResolvedResume, jd: JDAnalysis): AtsResult {
  const haystack = flattenResumeText(resume);
  const allKeywords = uniqueJdKeywords([...jd.atsKeywords, ...jd.requiredSkills]).map(normalizeKeyword);

  const matched: string[] = [];
  const missing: string[] = [];
  for (const kw of allKeywords) (keywordMatches(haystack, kw) ? matched : missing).push(kw);

  const score = allKeywords.length === 0 ? 100 : Math.round((matched.length / allKeywords.length) * 100);

  return { score, matchedKeywords: matched, missingKeywords: missing };
}

/** The resume as the model sees it: everything that counts as evidence. */
function resumeForPrompt(resume: ResolvedResume): string {
  const lines: string[] = [`SUMMARY: ${resume.summary}`, "", "EXPERIENCE:"];
  for (const e of resume.experience) {
    lines.push(`${e.title} at ${e.company}${e.contextLine ? ` - ${e.contextLine}` : ""}`);
    for (const b of e.bullets) lines.push(`  - ${b}`);
  }
  lines.push("", "SKILLS:");
  for (const s of resume.skills) lines.push(`  ${s.category}: ${s.items}`);
  lines.push("", "PROJECTS:");
  for (const p of resume.projects) lines.push(`  ${p.name} (${p.stack}): ${p.text}`);
  for (const section of resume.customSections ?? []) {
    lines.push("", `${section.title.toUpperCase()}:`);
    for (const entry of section.entries) {
      lines.push(
        `  ${section.fields
          .map(({ id, label }) => (entry[id] ? `${label}: ${entry[id]}` : ""))
          .filter(Boolean)
          .join(" | ")}`
      );
    }
  }
  return lines.join("\n");
}

export interface ImprovementSuggestion {
  suggestions: string[];
}

const SUGGEST_SYSTEM_PROMPT = `You are an ATS and resume-optimization expert. You will be given a candidate's full resume, a target job, and the ATS keywords currently missing from the resume.

The resume text is the ONLY evidence of what the candidate has done. Sort every missing keyword into exactly one of two kinds of suggestion:

"Add:" - the resume ALREADY shows this skill, tool or activity, just in different words (for example the resume says "REST APIs" and the keyword is "REST API integration", or it says "dashboards" and the keyword is "dashboarding"). Say which existing wording shows it. These are safe to add to the skills section, and the "Apply to resume" button does exactly that. Nothing new may be claimed.

"Gap:" - the resume does NOT show this. Say so plainly, and that it should only be added if the candidate really has that experience (through the Knowledge Base), otherwise it is better handled in the interview.

NEVER suggest inserting a tool, product, vendor, protocol, certification or activity that does not already appear in the resume text. If the keyword is "Anthropic API", "SharePoint", "Power Automate", "OAuth", "Kafka" or any other named technology and that name (or an obvious equivalent) is not in the resume, it is a Gap, not an Add - no matter how plausible it sounds.

Use plain, simple punctuation - no em dashes or en dashes. Respond with ONLY JSON: { "suggestions": string[] } - 3 to 8 short, specific points, each starting with "Add:" or "Gap:". List the Add points first. You may group several related gaps into one "Gap:" point.`;

export async function suggestAtsImprovements(
  resume: ResolvedResume,
  jd: JDAnalysis,
  missingKeywords: string[]
): Promise<ImprovementSuggestion> {
  if (missingKeywords.length === 0) {
    return { suggestions: ["No missing ATS keywords detected - this resume already covers the job description well."] };
  }

  return callGroqJSON<ImprovementSuggestion>({
    system: SUGGEST_SYSTEM_PROMPT,
    user: `JOB: ${jd.jobTitle} at ${jd.company}\nMISSING KEYWORDS: ${missingKeywords.join(", ")}\n\nRESUME:\n${resumeForPrompt(resume)}`,
    temperature: 0.2,
    maxTokens: 1200,
  });
}

const APPLY_SYSTEM_PROMPT = `You are an ATS and resume-optimization expert. You will be given a candidate's full resume, a target job, the resume's skills categories, and the ATS keywords currently missing from the resume.

The resume text is the ONLY evidence of what the candidate has done. For every missing keyword decide whether the resume ALREADY shows that skill, tool or activity in different words.

SUPPORTED examples: the resume says "REST APIs" and the keyword is "REST API integration". It says "dashboards" and the keyword is "dashboarding". It says "OpenAI Vision API" and the keyword is "OpenAI API". It says "LLM agents" and the keyword is "AI agent".

NOT supported: a named technology, product, vendor or protocol (for example "Anthropic API", "SharePoint", "Power Automate", "OAuth", "Kafka") whose name, or an obvious equivalent, does not appear in the resume. That is never supported, however plausible it sounds. When in doubt, it is not supported.

For each SUPPORTED keyword return:
- "keyword": the keyword exactly as given in the list
- "evidence": a short quote copied EXACTLY, word for word, from the resume that proves it
- "category": the name of the skills category it fits best, exactly as given
- "display": the keyword with proper capitalisation for a skills list (for example "REST API integration", "OpenAI API", "AI agent")

Respond with ONLY JSON: { "supported": [ { "keyword": string, "evidence": string, "category": string, "display": string } ] }. Leave out every keyword that is not supported.`;

export interface AppliedImprovements {
  resolvedResume: ResolvedResume;
  /** Missing keywords that are now on the resume. */
  applied: string[];
  /** Missing keywords the resume gives no evidence for, so they were left out. */
  gaps: string[];
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function squash(text: string): string {
  return text.toLowerCase().replace(/["'`]/g, "").replace(/s+/g, " ").trim();
}

/**
 * Adds the missing ATS keywords the resume can truthfully carry to its
 * skills lines.
 *
 * The model never rewrites any text. It only nominates keywords, each with a
 * quote from the resume as proof, and code does the rest:
 *   - a keyword is accepted only if that quote really is text from the resume
 *   - an accepted keyword is appended to the skills line the model chose
 *     (or the last line if that category doesn't exist)
 * So existing sentences are never touched, and nothing can be added that the
 * resume doesn't already back up.
 */
export async function applyAtsImprovements(
  resume: ResolvedResume,
  jd: JDAnalysis,
  missingKeywords: string[]
): Promise<AppliedImprovements> {
  const next: ResolvedResume = JSON.parse(JSON.stringify(resume));
  const missing = missingKeywords.map(normalizeKeyword);
  if (missing.length === 0 || next.skills.length === 0) return { resolvedResume: next, applied: [], gaps: missing };

  const out = await callGroqJSON<{ supported?: unknown }>({
    system: APPLY_SYSTEM_PROMPT,
    user: `JOB: ${jd.jobTitle} at ${jd.company}
MISSING KEYWORDS: ${missingKeywords.join(", ")}
SKILLS CATEGORIES: ${resume.skills.map((sk) => sk.category).join(" | ")}

RESUME:
${resumeForPrompt(resume)}`,
    temperature: 0.1,
    maxTokens: 1500,
  });

  const evidenceBase = squash(flattenResumeText(resume));
  const applied: string[] = [];

  for (const item of Array.isArray(out.supported) ? (out.supported as Record<string, unknown>[]) : []) {
    if (!isNonEmptyString(item?.keyword) || !isNonEmptyString(item?.evidence)) continue;
    const keyword = normalizeKeyword(item.keyword);
    const evidence = squash(item.evidence);
    if (!missing.includes(keyword) || applied.includes(keyword)) continue;
    if (evidence.length < 4 || !evidenceBase.includes(evidence)) continue; // proof must be real resume text

    // Already covered by an earlier addition (e.g. "html/css" after "html").
    if (keywordMatches(flattenResumeText(next), keyword)) {
      applied.push(keyword);
      continue;
    }

    const display =
      isNonEmptyString(item.display) && normalizeKeyword(item.display) === keyword ? item.display.trim() : item.keyword.trim();
    const line =
      next.skills.find((sk) => isNonEmptyString(item.category) && sk.category.toLowerCase() === item.category.trim().toLowerCase()) ??
      next.skills[next.skills.length - 1];
    line.items = line.items.trim() ? `${line.items.trim().replace(/[,;.]+$/, "")}, ${display}` : display;
    applied.push(keyword);
  }

  return { resolvedResume: next, applied, gaps: missing.filter((kw) => !applied.includes(kw)) };
}

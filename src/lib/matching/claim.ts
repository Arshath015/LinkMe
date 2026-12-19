import "server-only";
import { callGroqJSON } from "@/lib/groq/client";
import { atsAlignmentKeywords, canonicalJdKeywordKey, uniqueJdKeywords } from "@/lib/jd/keywords";
import { educationMaySupportKeyword, keywordAppearsLiterally, keywordMatches } from "@/lib/matching/ats-score";
import type { KnowledgeBase } from "@/lib/knowledge-base/types";
import type { JDAnalysis, ResolvedResume, ResumeContent } from "@/lib/types";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import { evidenceForConfirmedSkillClaim } from "@/lib/knowledge-base/confirmed-claims";
import { findKnowledgeBaseEvidence } from "@/lib/matching/evidence";
import { verifiedCandidateKeywordAssessments } from "@/lib/matching/candidate-keyword-assessment";
import {
  normalizeResolvedResumeSkills,
  skillCategoryKey,
  skillItemKey,
} from "@/lib/resume/skill-normalization";

/**
 * "I have actually used this" - the candidate confirming a keyword the job
 * asks for, and saying where it belongs.
 *
 * This is the one place a skill can enter the knowledge base on the
 * candidate's say-so rather than from a source document. Their confirmation
 * is the evidence, so the claim is written into the knowledge base itself
 * (the chosen bullet or project, plus the skills list) and every later resume
 * can use it truthfully - no need to re-explain it per job.
 */

/** The JD's scannable keywords, de-duplicated, in their original casing. */
export function jdKeywords(jd: JDAnalysis): string[] {
  return atsAlignmentKeywords(jd);
}

export interface Coverage {
  /** Keywords supported by professional/project evidence or foundational education. */
  covered: string[];
  /** Keywords found only in skills or other non-experience, non-education content. */
  weak: string[];
  /** JD keywords found nowhere in the knowledge base. */
  missing: string[];
}

/**
 * ATS alignment BEFORE a resume exists: which of the job's keywords the
 * knowledge base could put on a resume at all. Anything missing here cannot
 * appear on any generated resume until the candidate adds it.
 */
export function knowledgeBaseCoverage(kb: KnowledgeBase, jd: JDAnalysis): Coverage {
  kb = visibleKnowledgeBase(kb);
  const covered: string[] = [];
  const weak: string[] = [];
  const missing: string[] = [];
  const assessmentByKeyword = new Map(
    (verifiedCandidateKeywordAssessments(kb, jd) ?? []).map((assessment) => [
      canonicalJdKeywordKey(assessment.keyword),
      assessment,
    ])
  );
  for (const kw of jdKeywords(jd)) {
    const assessment = assessmentByKeyword.get(canonicalJdKeywordKey(kw));
    if (assessment?.status === "have") {
      covered.push(kw);
      continue;
    }
    if (assessment?.status === "partial") {
      weak.push(kw);
      continue;
    }
    if (assessment?.status === "dont-have") {
      missing.push(kw);
      continue;
    }
    if (assessment?.status === "unverified") continue;
    const evidence = findKnowledgeBaseEvidence(kb, kw);
    const documentedEvidence = evidence.some(
      (item) =>
        item.strength === "direct" &&
        ["achievement", "project", "certification", "candidate-confirmation"].includes(item.sourceType)
    );
    const foundationalEducation = educationMaySupportKeyword(kw) &&
      evidence.some((item) => item.sourceType === "education" && item.strength === "direct");
    if (documentedEvidence || foundationalEducation) covered.push(kw);
    else if (evidence.length > 0) weak.push(kw);
    else missing.push(kw);
  }
  return { covered, weak, missing };
}

export type ClaimTarget =
  | { type: "bullet"; experienceId: string; bulletId: string }
  | { type: "experience"; experienceId: string }
  | { type: "project"; projectId: string }
  | { type: "general" };

export interface ClaimEvidence {
  supported: boolean;
  evidence: string;
}

export interface ClaimEvidenceMatch {
  keyword: string;
  target: ClaimTarget;
  groupId?: string;
  note?: string;
  evidence: ClaimEvidence;
  supportingProjectIds?: string[];
  supportingContext?: string;
}

export interface ClaimEvidencePartition {
  readyToApply: ClaimEvidenceMatch[];
  needsContext: string[];
  unsupportedPlacements: { keyword: string; placement: string }[];
}

export function partitionClaimEvidence(
  claims: ClaimEvidenceMatch[],
  getPlacementLabel: (target: ClaimTarget, claim: ClaimEvidenceMatch) => string
): ClaimEvidencePartition {
  const unsupported = claims
    .filter((claim) => !claim.evidence.supported && !claim.note)
    .map((claim) => ({ keyword: claim.keyword, placement: getPlacementLabel(claim.target, claim) }));
  const needsContext = [...new Map(unsupported.map(({ keyword }) => [keyword.toLowerCase(), keyword])).values()];
  const unsupportedPlacements = [
    ...new Map(
      unsupported.map((item) => [
        `${item.keyword.toLowerCase()}|${item.placement.toLowerCase()}`,
        item,
      ])
    ).values(),
  ];
  const blockedKeywords = new Set(needsContext.map((keyword) => keyword.toLowerCase()));

  return {
    readyToApply: claims.filter((claim) => !blockedKeywords.has(claim.keyword.toLowerCase())),
    needsContext,
    unsupportedPlacements,
  };
}

/**
 * Finds direct evidence in the placement, with a related-source fallback for Skills claims.
 * The caller requires a candidate clarification when neither source type supports the claim.
 */
export function findClaimEvidence(kb: KnowledgeBase, keyword: string, target: ClaimTarget): ClaimEvidence {
  kb = visibleKnowledgeBase(kb);
  const matches = (text: string) => keywordMatches(text.toLowerCase(), keyword);
  if (target.type === "experience") {
    const experience = kb.experience.find((entry) => entry.id === target.experienceId);
    if (!experience) throw new Error("That experience no longer exists in the knowledge base.");
    const evidence = experience.bullets
      .flatMap((bullet) => [bullet.text, ...bullet.variants])
      .find(matches);
    const confirmedEvidence = (kb.confirmedSkillClaims ?? []).find(
      (claim) =>
        claim.placementType === "experience" &&
        claim.placementId === experience.id &&
        keywordMatches(claim.keyword.toLowerCase(), keyword)
    );
    const resolvedEvidence = confirmedEvidence ? evidenceForConfirmedSkillClaim(kb, confirmedEvidence) : "";
    return { supported: Boolean(evidence || resolvedEvidence), evidence: evidence ?? resolvedEvidence };
  }
  if (target.type === "bullet") {
    const bullet = kb.experience
      .find((entry) => entry.id === target.experienceId)
      ?.bullets.find((entry) => entry.id === target.bulletId);
    if (!bullet) throw new Error("That experience bullet no longer exists in the knowledge base.");
    const evidence = [bullet.text, ...bullet.variants].find(matches);
    return { supported: Boolean(evidence), evidence: evidence ?? "" };
  }
  if (target.type === "project") {
    const project = kb.projects.find((entry) => entry.id === target.projectId);
    if (!project) throw new Error("That project no longer exists in the knowledge base.");
    const evidence = [project.text, ...project.variants, ...project.stack].find(matches);
    const confirmedEvidence = (kb.confirmedSkillClaims ?? []).find(
        (claim) =>
          claim.placementType === "project" &&
          claim.placementId === project.id &&
          keywordMatches(claim.keyword.toLowerCase(), keyword)
      );
    const resolvedEvidence = confirmedEvidence ? evidenceForConfirmedSkillClaim(kb, confirmedEvidence) : "";
    return { supported: Boolean(evidence || resolvedEvidence), evidence: evidence ?? resolvedEvidence };
  }

  const evidence = [
    ...Object.values(kb.profile.taglines),
    ...Object.values(kb.profile.summaryVariants),
    ...kb.experience.flatMap((entry) => [
      ...Object.values(entry.titleVariants),
      entry.contextLine ?? "",
    ]),
    ...kb.skills.flatMap((entry) => entry.items),
    ...kb.experience.flatMap((entry) =>
      entry.bullets.flatMap((bullet) => [bullet.text, ...bullet.variants])
    ),
    ...kb.projects.flatMap((entry) => [entry.text, ...entry.variants, ...entry.stack]),
    ...kb.certifications.flatMap((entry) => [entry.name, entry.issuer, entry.detail ?? ""]),
    ...kb.publicationsAndLeadership.publications.flatMap((entry) => [entry.title, entry.venue, entry.detail]),
    ...kb.publicationsAndLeadership.leadership.flatMap((entry) => [entry.org, entry.role, entry.detail]),
    ...kb.publicationsAndLeadership.languagesAndLicense.languages.map((entry) => `${entry.name} ${entry.level}`),
    kb.publicationsAndLeadership.languagesAndLicense.drivingLicense,
    ...(kb.customSections ?? []).filter((section) => section.includeInResume === true).flatMap((section) =>
      section.entries.flatMap((entry) => Object.values(entry.values))
    ),
    ...(kb.confirmedSkillClaims ?? []).map((claim) => evidenceForConfirmedSkillClaim(kb, claim)),
  ].find(matches);
  if (evidence) return { supported: true, evidence };

  const educationEvidence = kb.education
    .map((entry) => `${entry.degree} ${entry.field ?? ""} ${entry.detail}`)
    .find(matches);
  if (educationMaySupportKeyword(keyword) && educationEvidence) {
    return { supported: true, evidence: educationEvidence };
  }

  const relatedEvidence = findKnowledgeBaseEvidence(kb, keyword).filter(
    (item) => item.strength === "related" && (item.sourceType !== "education" || educationMaySupportKeyword(keyword))
  );
  if (relatedEvidence.length > 0) {
    return {
      supported: true,
      evidence: relatedEvidence.map((item) => `${item.sourceLabel}: ${item.text}`).join("\n"),
    };
  }

  return { supported: false, evidence: "" };
}

export function findClaimEvidenceWithProject(
  kb: KnowledgeBase,
  keyword: string,
  target: ClaimTarget,
  projectIds: string | string[]
): { evidence: ClaimEvidence; supportingContext?: string } {
  kb = visibleKnowledgeBase(kb);
  if (target.type !== "experience") {
    throw new Error("A supporting project can only be mapped to an experience placement.");
  }
  const ids = [...new Set(Array.isArray(projectIds) ? projectIds : [projectIds])];
  if (ids.length === 0) throw new Error("Choose at least one supporting project.");
  const projects = ids.map((id) => {
    const project = kb.projects.find((entry) => entry.id === id);
    if (!project || !project.experienceIds?.includes(target.experienceId)) {
      throw new Error("That project is not linked to the selected experience.");
    }
    return project;
  });
  const experience = kb.experience.find((entry) => entry.id === target.experienceId);
  if (!experience) throw new Error("That experience no longer exists in the knowledge base.");
  const placementEvidence = findClaimEvidence(kb, keyword, target);
  const projectEvidence = projects.map((project) =>
    findClaimEvidence(kb, keyword, { type: "project", projectId: project.id })
  );
  const combinedContext = [
    ...experience.bullets.flatMap((bullet) => [bullet.text, ...bullet.variants]),
    ...projects.flatMap((project) => [
      project.stack.join(", "),
      project.text,
      ...project.variants,
    ]),
  ].join(" ");
  const combinedEvidence = keywordMatches(combinedContext.toLowerCase(), keyword);
  const evidence = placementEvidence.supported
    ? placementEvidence
    : projectEvidence.find((item) => item.supported)
      ?? { supported: combinedEvidence, evidence: combinedEvidence ? combinedContext : "" };
  const supportingContext = projects
    .map((project) => `${project.name}: ${[project.subtitle, project.stack.join(", "), project.text, ...project.variants, ...project.tags].filter(Boolean).join(" ")}`)
    .join("\n");
  return {
    evidence,
    supportingContext,
  };
}

export interface ClaimInput {
  /** One or several skills the candidate used together in the same place. */
  keywords: string[];
  target: ClaimTarget;
  /** Optional: how the candidate used them, in their own words. */
  note?: string;
  /** Existing project evidence explicitly mapped to an experience placement. */
  supportingContext?: string;
}

export interface ClaimResult {
  keywords: string[];
  /** Human label of where it was attached, e.g. a company or project name. */
  where: string;
  /** The bullet / project text before and after (absent for a general skill). */
  oldText?: string;
  newText?: string;
  /** keyword -> the skills category it now sits in. */
  skillCategories: Record<string, string>;
}

const REWRITE_SYSTEM_PROMPT = `You edit one sentence group from a candidate's resume. The candidate has confirmed that, in this piece of work, they also used the skills or tools listed in SKILLS. Rewrite the text so it says so.

Rules:
- The rewritten text MUST contain every skill in SKILLS exactly as written.
- Keep every existing fact, name, tool, number and metric. Do not remove or change any of them.
- Add nothing beyond the skills themselves and, if a NOTE is given, what the note says. Do not invent results, numbers or other tools.
- PROJECT EVIDENCE is context for how the listed skills fit this experience. Do not transfer project names, metrics, achievements or unrelated tools into the experience text.
- Work them in where they belong so the text reads as natural, grammatical English. Related skills can be grouped (for example "using A, B and C"). Do not just tack a clause on the end if a better place exists.
- Keep it concise: at most about 25 words longer than the original, plus about 8 more for each skill after the first.
- Use plain, simple punctuation - no em dashes or en dashes.

Also, for EACH skill pick the best skills category from CATEGORIES (copy the name exactly). Choose by what KIND of skill it is (a language, a web or backend technology, a cloud service, an AI technique, a business tool), not by the project it happened to be used in.

Respond with ONLY JSON: { "text": string, "categories": { "<skill>": "<category>" } }`;

function digits(text: string): string[] {
  return text.match(/\d+(?:[.,]\d+)?/g) ?? [];
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Lowercase-keyed copy of the model's skill -> category answer, ignoring anything malformed. */
function readCategories(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) out[k.trim().toLowerCase()] = v.trim();
    }
  }
  return out;
}

/** Truthful, if plain, fallback when the model's rewrite can't be trusted. */
function appendPlainly(text: string, keywords: string[], note?: string): string {
  const base = text.trim();
  const list = joinList(keywords);
  const sentence = note?.trim() ? `Used ${list}: ${note.trim().replace(/[.\s]+$/, "")}.` : `Also worked with ${list}.`;
  return `${/[.!?]$/.test(base) ? base : base + "."} ${sentence}`;
}

async function rewriteWithSkills(
  text: string,
  keywords: string[],
  note: string | undefined,
  categories: string[],
  supportingContext?: string
): Promise<{ text: string; categories: Record<string, string> }> {
  let out: { text?: unknown; categories?: unknown } = {};
  try {
    out = await callGroqJSON<{ text?: unknown; categories?: unknown }>({
      system: REWRITE_SYSTEM_PROMPT,
      user: `SKILLS: ${keywords.join(", ")}\nNOTE: ${note?.trim() || "(none)"}\nPROJECT EVIDENCE: ${supportingContext?.trim() || "(none)"}\nCATEGORIES: ${categories.join(" | ")}\n\nTEXT:\n${text}`,
      temperature: 0.2,
      maxTokens: 1000,
    });
  } catch {
    // Fall through to the plain fallback - a claim must never fail to save
    // just because the model was unavailable.
  }

  const candidate = typeof out.text === "string" ? out.text.trim() : "";

  // Guardrails: every keyword is really there, no number was dropped or
  // added, and the text didn't balloon.
  const before = digits(text);
  const after = digits(candidate);
  const allowed = digits(`${keywords.join(" ")} ${note ?? ""}`);
  const keptNumbers = before.every((n) => after.includes(n));
  const addedNumbers = after.some((n) => !before.includes(n) && !allowed.includes(n));
  const allPresent = keywords.every((k) => keywordAppearsLiterally(candidate, k));
  const room = keywords.join(" ").length + (note?.length ?? 0) + 220 + 60 * (keywords.length - 1);
  const ok = candidate.length > 0 && allPresent && keptNumbers && !addedNumbers && candidate.length <= text.length + room;

  return { text: ok ? candidate : appendPlainly(text, keywords, note), categories: readCategories(out.categories) };
}

/** File skills into known categories first; ask the model only for unclear terms. */
async function chooseCategories(keywords: string[], kb: KnowledgeBase): Promise<Record<string, string>> {
  if (kb.skills.length === 0) return {};
  const categories: Record<string, string> = {};
  for (const keyword of keywords) {
    const category = skillCategoryForKeyword(kb, keyword);
    if (category) categories[keyword.toLowerCase()] = category;
  }
  const unresolved = keywords.filter((keyword) => !categories[keyword.toLowerCase()]);
  if (unresolved.length === 0) return categories;

  try {
    const out = await callGroqJSON<{ categories?: unknown }>({
      system:
        'You file skills into a resume skills section. For each skill in SKILLS pick the single best category from CATEGORIES, by what kind of skill it is (a language, a web or backend technology, a cloud service, an AI technique, a business tool). Each category is shown with its current items. Copy the category name exactly. Respond with ONLY JSON: { "categories": { "<skill>": "<category>" } }',
      user: [
        `SKILLS: ${unresolved.join(", ")}`,
        "CATEGORIES:",
        ...kb.skills.map((sk) => `- ${sk.category}: ${sk.items.slice(0, 8).join(", ")}`),
      ].join("\n"),
      temperature: 0,
      maxTokens: 400,
    });
    return { ...readCategories(out.categories), ...categories };
  } catch {
    return categories;
  }
}

function addToSkills(kb: KnowledgeBase, keyword: string, preferred: string | null): string {
  const key = keyword.toLowerCase();
  const holding = kb.skills.find((s) => s.items.some((i) => i.toLowerCase() === key));
  if (holding) return holding.category;

  let category = kb.skills.find((s) => preferred && s.category.toLowerCase() === preferred.toLowerCase());
  if (!category) category = kb.skills[kb.skills.length - 1];
  if (!category) {
    category = { category: "Additional Skills", domains: ["default"], items: [] };
    kb.skills.push(category);
  }
  category.items.push(keyword);
  return category.category;
}

/**
 * Applies one claim - one or several skills used together in the same place -
 * to the knowledge base (mutating the copy passed in) and reports what
 * changed. Several skills go through a single rewrite so the sentence reads
 * naturally rather than being edited once per skill. The caller is
 * responsible for saving the result.
 */
export async function applyClaim(kb: KnowledgeBase, input: ClaimInput): Promise<ClaimResult> {
  const unique = new Map<string, string>();
  for (const raw of input.keywords) {
    const k = raw.trim();
    if (k && !unique.has(k.toLowerCase())) unique.set(k.toLowerCase(), k);
  }
  const keywords = [...unique.values()];
  if (keywords.length === 0) throw new Error("No keyword given.");
  const categoryNames = kb.skills.map((s) => s.category);
  const { target } = input;

  const finish = (where: string, oldText: string | undefined, newText: string | undefined, preferred: Record<string, string>): ClaimResult => {
    const skillCategories: Record<string, string> = {};
    for (const k of keywords) skillCategories[k] = addToSkills(kb, k, preferred[k.toLowerCase()] ?? null);
    return { keywords, where, oldText, newText, skillCategories };
  };
  const addTags = (tags: string[]) => {
    for (const k of keywords) if (!tags.some((t) => t.toLowerCase() === k.toLowerCase())) tags.push(k);
  };

  if (target.type === "experience") {
    const experience = kb.experience.find((entry) => entry.id === target.experienceId);
    if (!experience || experience.bullets.length === 0) {
      throw new Error("That experience has no resume bullet to update.");
    }
    const bullet =
      experience.bullets.find((item) =>
        keywords.some((keyword) =>
          [item.text, ...item.variants, ...item.tags].some((text) => keywordMatches(text.toLowerCase(), keyword))
        )
      ) ?? experience.bullets[0];
    return applyClaim(kb, {
      ...input,
      target: { type: "bullet", experienceId: experience.id, bulletId: bullet.id },
    });
  }

  if (target.type === "bullet") {
    const exp = kb.experience.find((e) => e.id === target.experienceId);
    const bullet = exp?.bullets.find((b) => b.id === target.bulletId);
    if (!exp || !bullet) throw new Error("That experience bullet no longer exists in the knowledge base.");

    const oldText = bullet.text;
    let newText = oldText;
    let preferred: Record<string, string> = {};
    const toAdd = keywords.filter((k) => !keywordAppearsLiterally(oldText, k));
    if (toAdd.length > 0) {
      const rewritten = await rewriteWithSkills(oldText, toAdd, input.note, categoryNames, input.supportingContext);
      newText = rewritten.text;
      preferred = rewritten.categories;
      // The previous wording stays available as an alternative phrasing.
      if (!bullet.variants.includes(oldText)) bullet.variants.push(oldText);
      bullet.text = newText;
    }
    addTags(bullet.tags);
    return finish(exp.company, oldText, newText, preferred);
  }

  if (target.type === "project") {
    const project = kb.projects.find((p) => p.id === target.projectId);
    if (!project) throw new Error("That project no longer exists in the knowledge base.");

    const oldText = project.text;
    let newText = oldText;
    let preferred: Record<string, string> = {};
    const haystack = `${project.text} ${project.stack.join(", ")}`.toLowerCase();
    const toAdd = keywords.filter((k) => !keywordAppearsLiterally(haystack, k));
    if (toAdd.length > 0) {
      const rewritten = await rewriteWithSkills(oldText, toAdd, input.note, categoryNames, input.supportingContext);
      newText = rewritten.text;
      preferred = rewritten.categories;
      project.text = newText;
    }
    addTags(project.tags);
    return finish(project.name, oldText, newText, preferred);
  }

  return finish("Skills", undefined, undefined, await chooseCategories(keywords, kb));
}

const GENERIC_SKILL_KEYWORDS = new Set(["ai", "ml", "llm"]);

function skillCategoryForKeyword(kb: KnowledgeBase, keyword: string): string | undefined {
  const direct = kb.skills.find((category) =>
    category.items.some((item) => keywordMatches(item.toLowerCase(), keyword))
  );
  if (direct) return direct.category;

  const rules: Array<{ keyword: RegExp; category: RegExp }> = [
    { keyword: /\b(?:video|motion graphics|animation|visual effects|after effects|premiere|ffmpeg|whisper|higgsfield|seedance)\b/i, category: /motion graphics.*ai video/i },
    { keyword: /\b(?:illustrator|photoshop|graphic design|brand design|typography)\b/i, category: /design.*creative tools/i },
    { keyword: /\b(?:meta ads|google ads|paid media|campaign|advertising|ad creative)\b/i, category: /campaign advertising|creative ai.*content automation/i },
    { keyword: /\b(?:claude|gpt|gemini|llm|language model|rag|agentic|orchestration)\b/i, category: /agentic ai.*llm/i },
    { keyword: /\b(?:next\.?js|react|fastapi|flask|api|backend|frontend|node\.?js)\b/i, category: /full.stack/i },
    { keyword: /\b(?:cloud|deployment|docker|kubernetes|azure|aws|gcp|supabase|vercel|railway|linux|alerting|monitoring)\b/i, category: /cloud.*devops/i },
    { keyword: /\b(?:data|python|sql|postgres|database|pipeline|etl)\b/i, category: /programming.*data/i },
    { keyword: /\b(?:crm|sales automation|lead generation)\b/i, category: /crm.*sales/i },
    { keyword: /\b(?:machine learning|ml|model|training|vision|controlnet|cnn)\b/i, category: /computer vision.*deep learning/i },
  ];
  const rule = rules.find((item) => item.keyword.test(keyword));
  return rule ? kb.skills.find((category) => rule.category.test(category.category))?.category : undefined;
}

function skillCategoriesForKeyword(kb: KnowledgeBase, keyword: string): string[] {
  if (GENERIC_SKILL_KEYWORDS.has(keyword.toLowerCase())) return [];

  const matchingCategories = [
    ...new Set(
      kb.skills
        .filter((category) => category.items.some((item) => keywordMatches(item.toLowerCase(), keyword)))
        .map((category) => category.category)
    ),
  ];
  if (matchingCategories.length > 0) return matchingCategories;
  const hasDocumentedEvidence = findKnowledgeBaseEvidence(kb, keyword).some(
    (item) =>
      item.strength === "direct" &&
      ["achievement", "project", "certification", "candidate-confirmation"].includes(item.sourceType)
  );
  if (!hasDocumentedEvidence) return [];

  const category =
    skillCategoryForKeyword(kb, keyword) ??
    kb.skills.find((entry) => /\btools?\b/i.test(entry.category))?.category ??
    kb.skills[kb.skills.length - 1]?.category;
  return category ? [category] : [];
}

export function autoIncludedSkillKeywords(kb: KnowledgeBase, jd: JDAnalysis): string[] {
  if (kb.sectionVisibility?.skills === false) return [];
  kb = visibleKnowledgeBase(kb);
  const existing = jdKeywords(jd).filter((keyword) => skillCategoriesForKeyword(kb, keyword).length > 0);
  const modelSupported = (verifiedCandidateKeywordAssessments(kb, jd) ?? [])
    .filter((assessment) => assessment.status === "have" || assessment.status === "partial")
    .map((assessment) => assessment.keyword);
  return uniqueJdKeywords([...existing, ...modelSupported]);
}

function resumeHasSkill(resume: ResolvedResume, keyword: string): boolean {
  const key = skillItemKey(keyword);
  return resume.skills.some((skill) =>
    skill.items.split(/[,;]\s*/).some((item) => skillItemKey(item) === key)
  );
}

/**
 * Restores JD-relevant skills omitted by model selection. Experience coverage
 * does not replace a skill-list entry; each section is checked independently.
 */
export function topUpSkillsFromKnowledgeBase(resume: ResolvedResume, jd: JDAnalysis, kb: KnowledgeBase): ResolvedResume {
  const next: ResolvedResume = normalizeResolvedResumeSkills(JSON.parse(JSON.stringify(resume)));
  if (kb.sectionVisibility?.skills === false) return next;
  kb = visibleKnowledgeBase(kb);

  const addSkill = (categoryName: string, item: string) => {
    if (resumeHasSkill(next, item)) return;
    const categoryKey = skillCategoryKey(categoryName);
    let line = next.skills.find((skill) => skillCategoryKey(skill.category) === categoryKey);
    if (!line) {
      line = { category: categoryName, items: "" };
      next.skills.push(line);
    }
    line.items = line.items.trim() ? `${line.items.trim().replace(/[,;.]+$/, "")}, ${item}` : item;
  };

  for (const keyword of jdKeywords(jd)) {
    for (const category of skillCategoriesForKeyword(kb, keyword)) addSkill(category, keyword);
  }
  for (const assessment of verifiedCandidateKeywordAssessments(kb, jd) ?? []) {
    if (assessment.status !== "have" && assessment.status !== "partial") continue;
    const categories = skillCategoriesForKeyword(kb, assessment.keyword);
    for (const category of categories.length > 0 ? categories : ["Core Competencies"]) {
      addSkill(category, assessment.keyword);
    }
  }
  return normalizeResolvedResumeSkills(next);
}

/** Ensures confirmed experience/project placements survive model selection. */
export function ensureClaimedPlacements(
  content: ResumeContent,
  keywords: string[],
  kb: KnowledgeBase
): ResumeContent {
  const next: ResumeContent = JSON.parse(JSON.stringify(content));
  kb = visibleKnowledgeBase(kb);
  const confirmed = new Set(keywords.map((keyword) => keyword.toLowerCase()));
  for (const claim of kb.confirmedSkillClaims ?? []) {
    if (!confirmed.has(claim.keyword.toLowerCase())) continue;

    if (claim.placementType === "experience" && claim.placementId) {
      const source = kb.experience.find((entry) => entry.id === claim.placementId);
      if (!source) continue;
      const bullet = source.bullets.find((item) => keywordMatches(item.text.toLowerCase(), claim.keyword));
      if (!bullet) continue;

      let selected = next.selectedExperience.find((entry) => entry.experienceId === source.id);
      if (!selected) {
        selected = {
          experienceId: source.id,
          title: source.titleVariants[next.domain] || source.titleVariants.default,
          selectedBulletIds: [],
        };
        next.selectedExperience.push(selected);
      }
      if (!selected.selectedBulletIds.includes(bullet.id)) selected.selectedBulletIds.push(bullet.id);
      if (selected.customBulletText) delete selected.customBulletText[bullet.id];
    }

    if (
      claim.placementType === "project" &&
      claim.placementId &&
      kb.projects.some((project) => project.id === claim.placementId) &&
      !next.selectedProjectIds.includes(claim.placementId)
    ) {
      next.selectedProjectIds.push(claim.placementId);
    }
  }
  return next;
}

/**
 * Adds each confirmed keyword to the skills section as well as its selected
 * experience/project, keeping the ATS term through page fitting.
 */
export function ensureKeywordsOnResume(resume: ResolvedResume, keywords: string[], kb: KnowledgeBase): ResolvedResume {
  const next: ResolvedResume = normalizeResolvedResumeSkills(JSON.parse(JSON.stringify(resume)));
  if (kb.sectionVisibility?.skills === false) return next;
  kb = visibleKnowledgeBase(kb);

  for (const raw of keywords) {
    const keyword = raw.trim();
    if (!keyword || resumeHasSkill(next, keyword)) continue;

    const kbCategory = kb.skills.find((s) =>
      s.items.some((item) => skillItemKey(item) === skillItemKey(keyword))
    );
    const category = kbCategory?.category ?? skillCategoryForKeyword(kb, keyword);
    const categoryKey = category ? skillCategoryKey(category) : "";
    let line = next.skills.find((s) => categoryKey && skillCategoryKey(s.category) === categoryKey);
    if (!line && category) {
      line = { category, items: "" };
      next.skills.push(line);
    }
    if (!line) line = next.skills[next.skills.length - 1];
    if (!line) {
      line = { category: "Additional Skills", items: "" };
      next.skills.push(line);
    }
    line.items = line.items.trim() ? `${line.items.trim().replace(/[,;.]+$/, "")}, ${keyword}` : keyword;
  }
  return normalizeResolvedResumeSkills(next);
}

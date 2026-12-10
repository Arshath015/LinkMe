import "server-only";
import { callGroqJSON } from "@/lib/groq/client";
import { getKnowledgeBase } from "@/lib/knowledge-base";
import { keywordMatches } from "@/lib/matching/ats-score";
import type { JDAnalysis, ResolvedProject, ResolvedResume, ResumeContent } from "@/lib/types";
import type {
  ExperienceEntry,
  ProjectEntry,
  ResumeFormat,
  KnowledgeBase,
  ResumeTrack,
  SkillCategory,
} from "@/lib/knowledge-base/types";
import type { UserDataScope } from "@/lib/store";
import { uniqueJdKeywords } from "@/lib/jd/keywords";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import { projectsForExperience } from "@/lib/knowledge-base/project-links";
import {
  areNearDuplicateExperienceBullets,
  isProjectDuplicatedByExperience,
} from "@/lib/resume/experience-bullets";
import { skillCategoryKey, skillItemKey } from "@/lib/resume/skill-normalization";
import { resolveProjectEntries } from "@/lib/resume/resolve";

const RECOMMENDED_EXPERIENCE_BULLET_MAX_CHARS = 300;

interface RawSelection {
  domain: string;
  tagline: string;
  summary: string;
  selectedExperience: {
    experienceId: string;
    titleDomainKey?: string;
    selectedBulletIds: string[];
    bulletTextChoice?: Record<string, string>; // bulletId -> chosen literal text (must match canonical text or one of its variants)
  }[];
  selectedProjectIds: string[];
  selectedSkillCategories: { category: string; items: string[] }[];
  includeCertifications: boolean;
  includePublications: boolean;
  includeLeadership: boolean;
  extraBullets?: { experienceId: string; text: string }[];
}

/**
 * The selection is made in two model calls rather than one. Groq's free tier
 * caps a single request at roughly 7-8k tokens, and the whole catalog in one
 * prompt is bigger than that, so no key could ever accept it. Splitting it
 * into "experience" and "everything else" keeps each request comfortably
 * inside the cap, and the two run in parallel on different keys.
 */
interface RawExperienceSelection {
  selectedExperience?: {
    experienceId: string;
    selectedBulletIds?: string[];
    /** bulletId -> which wording to use: 0 = canonical, 1 = first variant, ... */
    bulletWording?: Record<string, number>;
  }[];
  extraBullets?: { experienceId: string; text: string }[];
}

interface RawProfileSelection {
  domain?: string;
  tagline?: string;
  summary?: string;
  selectedProjectIds?: string[];
  selectedSkillCategories?: { category: string; items: string[] }[];
  includeCertifications?: boolean;
  includePublications?: boolean;
  includeLeadership?: boolean;
}

export function buildExperienceCatalog(kb: KnowledgeBase): string {
  const lines: string[] = ["=== EXPERIENCE (grouped by company, most recent first) ==="];
  for (const e of kb.experience) {
    lines.push(`\n[experienceId: ${e.id}] ${e.company} | ${e.location} | ${e.startDate} - ${e.endDateLabel}`);
    lines.push(`titles: ${Object.values(e.titleVariants).join(" / ")}`);
    if (e.contextLine) lines.push(`context: ${e.contextLine}`);
    const linkedProjects = projectsForExperience(kb.projects, e.id);
    if (linkedProjects.length > 0) {
      lines.push("projects explicitly linked to this experience (project tools belong only to bullets that support their use):");
      for (const project of linkedProjects) {
        lines.push(`  [projectId: ${project.id}] ${project.name} | tools: ${project.stack.join(", ") || "(not listed)"}`);
      }
    }
    for (const b of e.bullets) {
      lines.push(`  [bulletId: ${b.id}] tags=${b.tags.join(",")}`);
      lines.push(`    wording 0: ${b.text}`);
      b.variants.forEach((v, i) => lines.push(`    wording ${i + 1}: ${v}`));
    }
  }
  return lines.join("\n");
}

function buildProfileCatalog(kb: KnowledgeBase): string {
  const lines: string[] = [];

  lines.push("=== EXPERIENCE (for context only - already handled separately) ===");
  for (const e of kb.experience) {
    const title = e.titleVariants.default || Object.values(e.titleVariants).find(Boolean) || "Role";
    lines.push(`- ${title} at ${e.company}, ${e.startDate} - ${e.endDateLabel}`);
  }

  lines.push("\n=== PROJECTS ===");
  for (const p of kb.projects) {
    lines.push(`[projectId: ${p.id}] ${p.name}${p.subtitle ? " - " + p.subtitle : ""} | stack: ${p.stack.join(", ")} | tags: ${p.tags.join(",")}`);
    lines.push(`  text: ${p.text}`);
  }

  lines.push("\n=== SKILL CATEGORIES (only use items that literally appear here) ===");
  for (const sc of kb.skills) {
    lines.push(`[category: ${sc.category}] domains=${sc.domains.join(",")}`);
    lines.push(`  items: ${sc.items.join(" | ")}`);
  }

  lines.push("\n=== SUMMARY VARIANTS (reuse/lightly adapt wording from these, keyed by domain) ===");
  for (const [domain, text] of Object.entries(kb.profile.summaryVariants)) {
    lines.push(`[${domain}]: ${text}`);
  }

  lines.push("\n=== TAGLINES (keyed by domain) ===");
  for (const [domain, text] of Object.entries(kb.profile.taglines)) {
    lines.push(`[${domain}]: ${text}`);
  }

  lines.push("\n=== CERTIFICATIONS ===");
  for (const c of kb.certifications) lines.push(`- ${c.name}, ${c.issuer}${c.detail ? " - " + c.detail : ""}`);

  return lines.join("\n");
}

const SHARED_RULES = `PUNCTUATION: Use plain, simple punctuation. No em dashes or en dashes - use a comma, period, or parentheses instead. Hyphens are fine for compound words (end-to-end, full-stack).

ABSOLUTE RULE - NO FABRICATION: You may ONLY use facts, metrics, tools, and phrasing that literally appear in the CANDIDATE CATALOG provided below. You must never invent a new metric, number, tool, employer, project, or claim.

Prioritize: (1) content whose tags and text best match the JD's requiredSkills/responsibilities/atsKeywords, (2) recency (most recent roles first), (3) covering as many distinct ATS keywords as truthfully possible.`;

const EXPERIENCE_SYSTEM_PROMPT = `You are an expert resume writer and career coach tailoring a candidate's resume to a specific job description. In this step you choose the EXPERIENCE bullets.

${SHARED_RULES}

You may:
- Select which bullets represent each experience entry (by id) and their order.
- Choose between each bullet's listed wordings ("wording 0" is the canonical text, "wording 1" and up are alternative phrasings of the same fact) by giving the wording NUMBER, whichever phrasing best fits the target role. You never write bullet text yourself.

DEPTH: Choose up to 4 relevant source bullets for each role, ordered by relevance. The final resume retains every experience entry. A downstream evidence-validated step may split an overloaded source bullet into multiple focused resume bullets.

QUALITY: Prefer a concise, standalone bullet about one project, responsibility, technical contribution, or measurable outcome. Avoid selecting near-duplicate bullets or bullets that combine unrelated work. Prefer a shorter stored wording only when it preserves the source's metrics and relevant JD terms. Do not copy tools from a linked project into a bullet unless that bullet itself supports their use. Use project links only to associate work with the correct employer; they do not prove that every bullet used the project's tools.

Respond with ONLY a JSON object of this exact shape:
{
  "selectedExperience": [
    {
      "experienceId": string,
      "selectedBulletIds": string[],                 // most relevant bullet ids for this role, ordered by relevance - see DEPTH guidance above for how many
      "bulletWording": { [bulletId: string]: number } // for each selected bullet, the wording number you chose (0 if unsure)
    }
  ],
  "extraBullets": [ { "experienceId": string, "text": string } ]  // only from ADDITIONAL CANDIDATE INFORMATION if provided, else []
}

Keep the selected bullets concise so relevant projects remain visible. Do not invent or rewrite bullet text.

If an ADDITIONAL CANDIDATE INFORMATION section is provided below, it was typed directly by the candidate himself for this specific generation and is trusted ground truth - unlike everything else, it is NOT required to already appear in the catalog. If it describes work done at one of the listed employers, you may add it as a new "extraBullets" entry attached to the most relevant existing experienceId (use the candidate's own words, lightly tightened for resume style, but do not add claims beyond what he wrote). Keep each extra bullet focused and concise, ideally within 2-3 rendered lines. If no such section is provided, return an empty extraBullets array and do not invent one.`;

const PROFILE_SYSTEM_PROMPT = `You are an expert resume writer and career coach tailoring a candidate's resume to a specific job description. In this step you write the summary and tagline and choose the projects and skills. The experience bullets are chosen separately.

${SHARED_RULES}

You may:
- Pick a "domain" key (one of: ai-engineer, automation-engineer, creative-engineer, ml-engineer, default) that best matches the JD, used to choose title variants/taglines/summary tone.
- Write a new SUMMARY and TAGLINE, but every factual claim/number in them must be traceable to the catalog's summary variants, taglines, or projects - you may recombine and rephrase sentence structure, not invent content.
- Select which projects and skill-category items to include (by id / literal item) and their order.

PROJECTS: Select 3-4 of the most relevant projects that exist in the catalog, or all available if there are fewer than 3. Never invent or pad.
SKILLS: Select only the most relevant skills for this job. Do not return every item in a category.

Respond with ONLY a JSON object of this exact shape:
{
  "domain": string,
  "tagline": string,
  "summary": string,
  "selectedProjectIds": string[],   // see PROJECTS guidance above
  "selectedSkillCategories": [ { "category": string, "items": string[] } ],  // items must be a subset of that category's listed items
  "includeCertifications": boolean,
  "includePublications": boolean,
  "includeLeadership": boolean
}

If an ADDITIONAL CANDIDATE INFORMATION section is provided below, it was typed directly by the candidate himself for this specific generation and is trusted ground truth - unlike everything else, it is NOT required to already appear in the catalog. You may fold it into the summary (use the candidate's own words, lightly tightened, without adding claims beyond what he wrote).`;

function requiredBulletDetails(
  canonical: string,
  metrics: string[],
  jdTerms: string[]
): string[] {
  const numericDetails = canonical.match(/(?:[$€£]\s*)?\b\d[\d,.]*(?:\s?%|\s?(?:x|k|m|b|million|billion))?\b/gi) ?? [];
  const jdDetails = jdTerms.filter((term) => keywordMatches(canonical, term));
  return [...new Set([...metrics, ...numericDetails, ...jdDetails].map((detail) => detail.trim().toLowerCase()).filter(Boolean))];
}

function preservesBulletDetails(text: string, requiredDetails: string[]): boolean {
  const normalized = text.toLowerCase();
  return requiredDetails.every((detail) => normalized.includes(detail));
}

export function chooseConciseExperienceWording(
  canonical: string,
  variants: string[],
  modelChoice: string | undefined,
  metrics: string[] = [],
  jdTerms: string[] = []
): string {
  const requiredDetails = requiredBulletDetails(canonical, metrics, jdTerms);
  const candidates = [...new Set([canonical, ...variants])]
    .filter((text) => preservesBulletDetails(text, requiredDetails));
  const selected = modelChoice && candidates.includes(modelChoice) ? modelChoice : canonical;
  const conciseCandidates = candidates.filter(
    (text) => text.length <= RECOMMENDED_EXPERIENCE_BULLET_MAX_CHARS
  );
  if (conciseCandidates.length === 0) return selected;
  if (selected.length <= RECOMMENDED_EXPERIENCE_BULLET_MAX_CHARS) return selected;
  return conciseCandidates.sort((a, b) => a.length - b.length)[0] ?? selected;
}

export function preserveExperienceContent(
  selected: ResumeContent["selectedExperience"],
  experiences: ExperienceEntry[],
  domain: string,
  jd?: JDAnalysis
): ResumeContent["selectedExperience"] {
  const selectedById = new Map(selected.map((entry) => [entry.experienceId, entry]));
  const terms = jd
    ? uniqueJdKeywords([...jd.requiredSkills, ...jd.preferredSkills, ...jd.atsKeywords])
    : [];
  let remainingBulletCount = experiences.reduce(
    (count, experience) => count + Math.min(4, experience.bullets.length),
    0
  );

  return experiences.map((experience, index) => {
    const suggestion = selectedById.get(experience.id);
    const prioritized = [...new Set(suggestion?.selectedBulletIds ?? [])]
      .filter((id) => experience.bullets.some((bullet) => bullet.id === id))
      .slice(0, Math.min(4, experience.bullets.length));
    const targetCount = Math.min(4, experience.bullets.length);
    const capacity = Math.min(
      targetCount,
      Math.max(
        0,
        remainingBulletCount -
          experiences.slice(index + 1).reduce((count, entry) => count + Math.min(4, entry.bullets.length), 0)
      )
    );
    const fallback = experience.bullets
      .filter((bullet) => !prioritized.includes(bullet.id))
      .map((bullet, bulletIndex) => ({
        bullet,
        bulletIndex,
        score:
          (bullet.tags.includes("core") ? 0.25 : 0) +
          terms.reduce(
            (score, term) => score + (keywordMatches(bullet.text.toLowerCase(), term) ? 1 : 0),
            0
          ),
      }))
      .sort((a, b) => b.score - a.score || a.bulletIndex - b.bulletIndex)
      .map(({ bullet }) => bullet.id);
    const selectedBulletIds: string[] = [];
    for (const id of [...prioritized, ...fallback]) {
      const bullet = experience.bullets.find((item) => item.id === id);
      if (!bullet) continue;
      const hasDuplicate = selectedBulletIds.some((selectedId) => {
        const selectedBullet = experience.bullets.find((item) => item.id === selectedId);
        return selectedBullet ? areNearDuplicateExperienceBullets(bullet.text, selectedBullet.text) : false;
      });
      if (hasDuplicate) continue;
      selectedBulletIds.push(id);
      if (selectedBulletIds.length >= capacity) break;
    }
    remainingBulletCount -= selectedBulletIds.length;
    const customBulletText = Object.fromEntries(
      selectedBulletIds.flatMap((id) => {
        const text = suggestion?.customBulletText?.[id];
        return text ? [[id, text]] : [];
      })
    );

    return {
      experienceId: experience.id,
      title: suggestion?.title || experience.titleVariants[domain] || experience.titleVariants.default,
      selectedBulletIds,
      ...(Object.keys(customBulletText).length > 0 ? { customBulletText } : {}),
    };
  });
}

export function preserveSkillContent(
  selected: ResumeContent["selectedSkillCategories"],
  categories: SkillCategory[]
): ResumeContent["selectedSkillCategories"] {
  const categoriesByKey = new Map<string, SkillCategory[]>();
  for (const category of categories) {
    const key = skillCategoryKey(category.category);
    if (!key) continue;
    const matching = categoriesByKey.get(key) ?? [];
    matching.push(category);
    categoriesByKey.set(key, matching);
  }

  const seenItems = new Set<string>();
  const preservedByCategory = new Map<string, ResumeContent["selectedSkillCategories"][number]>();
  for (const suggestion of selected) {
    const key = skillCategoryKey(suggestion.category);
    const matchingCategories = categoriesByKey.get(key);
    if (!matchingCategories) continue;

    const items = suggestion.items.filter((item) => {
      const itemKey = skillItemKey(item);
      if (!matchingCategories.some((category) => category.items.includes(item)) || seenItems.has(itemKey)) {
        return false;
      }
      seenItems.add(itemKey);
      return true;
    });
    if (items.length === 0) continue;

    const existing = preservedByCategory.get(key);
    if (existing) {
      existing.items.push(...items);
    } else {
      preservedByCategory.set(key, { category: matchingCategories[0].category, items });
    }
  }
  return [...preservedByCategory.values()];
}

export function preserveCoreAiSkillContent(
  selected: ResumeContent["selectedSkillCategories"],
  categories: SkillCategory[]
): ResumeContent["selectedSkillCategories"] {
  const coreAiCategories = categories.filter((category) =>
    /\b(?:ai|ml|llm|machine learning|deep learning|computer vision|generative)\b/i.test(category.category)
  );
  return preserveSkillContent(
    [
      ...selected,
      ...coreAiCategories.map((category) => ({
        category: category.category,
        items: category.items,
      })),
    ],
    categories
  );
}

export function preserveProjectContent(
  selectedIds: string[],
  projects: ProjectEntry[],
  jd: JDAnalysis,
  experienceBullets: string[] = []
): string[] {
  const eligibleProjects = projects.filter(
    (project) => !isProjectDuplicatedByExperience(project, experienceBullets)
  );
  const validSelected = [...new Set(selectedIds)].filter((id) =>
    eligibleProjects.some((project) => project.id === id)
  );
  const prioritized = validSelected.slice(0, 4);
  const terms = uniqueJdKeywords([...jd.requiredSkills, ...jd.preferredSkills, ...jd.atsKeywords]);
  const fallback = eligibleProjects
    .filter((project) => !prioritized.includes(project.id))
    .map((project, index) => {
      const text = [
        project.name,
        project.subtitle ?? "",
        ...project.stack,
        ...project.tags,
        project.text,
        ...project.variants,
      ]
        .join(" ")
        .toLowerCase();
      return {
        project,
        index,
        score:
          (project.tags.includes("core") ? 0.25 : 0) +
          terms.reduce((score, term) => score + (keywordMatches(text, term) ? 1 : 0), 0),
      };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ project }) => project.id);
  const minimum = Math.min(3, eligibleProjects.length);
  return [...prioritized, ...fallback].slice(0, Math.max(minimum, prioritized.length)).slice(0, 4);
}

export function reconcileResolvedProjects(
  resume: ResolvedResume,
  projects: ProjectEntry[],
  jd: JDAnalysis
): ResolvedResume {
  const experienceBullets = resume.experience.flatMap((experience) => experience.bullets);
  const projectIds = new Set(projects.map((project) => project.id));
  const unlinkedProjects = resume.projects.filter(
    (project) =>
      (!project.sourceProjectId || !projectIds.has(project.sourceProjectId)) &&
      !isProjectDuplicatedByExperience(project, experienceBullets)
  );
  const exclusionText = [
    ...experienceBullets,
    ...unlinkedProjects.map((project) =>
      [project.name, project.subtitle ?? "", project.stack, project.text].join(" ")
    ),
  ];
  const currentById = new Map<string, ResolvedProject>();
  for (const project of resume.projects) {
    if (project.sourceProjectId) currentById.set(project.sourceProjectId, project);
  }
  const selectedIds = preserveProjectContent(
    resume.projects.flatMap((project) =>
      project.sourceProjectId && projectIds.has(project.sourceProjectId) ? [project.sourceProjectId] : []
    ),
    projects,
    jd,
    exclusionText
  );
  const resolvedById = new Map<string, ResolvedProject>();
  for (const project of resolveProjectEntries(selectedIds, projects)) {
    if (project.sourceProjectId) resolvedById.set(project.sourceProjectId, project);
  }
  const linkedProjects = selectedIds.flatMap((id) => [
    currentById.get(id) ?? resolvedById.get(id),
  ]).filter((project): project is ResolvedProject => Boolean(project));
  const distinctLinkedProjects = linkedProjects.filter(
    (project, index) =>
      linkedProjects.findIndex((candidate) => candidate.sourceProjectId === project.sourceProjectId) === index
  );
  return {
    ...resume,
    projects: [...unlinkedProjects, ...distinctLinkedProjects].slice(0, 4),
  };
}

/** First non-empty string; imported resumes may have no summary or tagline at all. */
export function firstText(...values: unknown[]): string {
  return values.find((value): value is string => typeof value === "string" && value.trim().length > 0) ?? "";
}

/** If the AI service fails, the code-level rules below still build a factual selection. */
function emptyOnFailure(error: unknown): Record<string, never> {
  console.warn("content selection fell back to rules only", error instanceof Error ? error.message : error);
  return {};
}

export async function selectTailoredContent(
  jd: JDAnalysis,
  format: ResumeFormat,
  additionalInfo?: string,
  /** JD keywords the candidate confirmed real experience with; the catalog already carries them. */
  confirmedKeywords: string[] = [],
  track: ResumeTrack = "core-ai",
  dataScope: UserDataScope = "legacy"
): Promise<ResumeContent> {
  const kb: KnowledgeBase = visibleKnowledgeBase(await getKnowledgeBase(track, dataScope));
  const trimmedAdditionalInfo = additionalInfo?.trim();

  const jdBlock = `TARGET JOB DESCRIPTION ANALYSIS:
Job Title: ${jd.jobTitle}
Company: ${jd.company}
Seniority: ${jd.seniorityLevel}
Responsibilities: ${jd.responsibilities.join("; ")}
Required Skills: ${jd.requiredSkills.join(", ")}
Preferred Skills: ${jd.preferredSkills.join(", ")}
ATS Keywords: ${jd.atsKeywords.join(", ")}
Resume format being generated: ${format === "gulf" ? "Gulf/international (concise, relocation-ready tone)" : "domestic India"}${
    confirmedKeywords.length > 0
      ? `
Candidate-confirmed keywords (the candidate has confirmed real experience with these for this job, and the catalog contains them - make sure the bullets, projects and skill items that mention them are selected): ${confirmedKeywords.join(", ")}`
      : ""
  }`;

  const additionalBlock = trimmedAdditionalInfo
    ? `\n\nADDITIONAL CANDIDATE INFORMATION (trusted, typed by the candidate for this generation):\n${trimmedAdditionalInfo}`
    : "";

  const [experienceRaw, profileRaw] = await Promise.all([
    callGroqJSON<RawExperienceSelection>({
      system: EXPERIENCE_SYSTEM_PROMPT,
      user: `${jdBlock}\n\nCANDIDATE CATALOG:\n${buildExperienceCatalog(kb)}${additionalBlock}`,
      temperature: 0.3,
      maxTokens: 2000,
    }).catch(emptyOnFailure),
    callGroqJSON<RawProfileSelection>({
      system: PROFILE_SYSTEM_PROMPT,
      user: `${jdBlock}\n\nCANDIDATE CATALOG:\n${buildProfileCatalog(kb)}${additionalBlock}`,
      temperature: 0.3,
      maxTokens: 2500,
    }).catch(emptyOnFailure),
  ]);

  // Turn the model's wording numbers back into literal catalog text, so the
  // guardrails below see exactly what they always have.
  const raw: RawSelection = {
    domain: profileRaw.domain ?? "default",
    tagline: profileRaw.tagline ?? "",
    summary: profileRaw.summary ?? "",
    selectedExperience: (Array.isArray(experienceRaw.selectedExperience) ? experienceRaw.selectedExperience : []).map(
      (sel) => {
        const entry = kb.experience.find((e) => e.id === sel.experienceId);
        const selectedBulletIds = Array.isArray(sel.selectedBulletIds) ? sel.selectedBulletIds : [];
        const bulletTextChoice: Record<string, string> = {};
        for (const bid of selectedBulletIds) {
          const bullet = entry?.bullets.find((b) => b.id === bid);
          const wording = Number(sel.bulletWording?.[bid]);
          if (bullet && Number.isInteger(wording) && wording >= 1 && wording <= bullet.variants.length) {
            // Never trade away a confirmed keyword for an alternative wording
            // that doesn't mention it.
            const variant = bullet.variants[wording - 1];
            const losesConfirmed = confirmedKeywords.some(
              (kw) => keywordMatches(bullet.text.toLowerCase(), kw) && !keywordMatches(variant.toLowerCase(), kw)
            );
            if (!losesConfirmed) bulletTextChoice[bid] = variant;
          }
        }
        return { experienceId: sel.experienceId, selectedBulletIds, bulletTextChoice };
      }
    ),
    selectedProjectIds: Array.isArray(profileRaw.selectedProjectIds) ? profileRaw.selectedProjectIds : [],
    selectedSkillCategories: Array.isArray(profileRaw.selectedSkillCategories)
      ? profileRaw.selectedSkillCategories.filter((sc) => sc && Array.isArray(sc.items))
      : [],
    includeCertifications: profileRaw.includeCertifications ?? true,
    includePublications: profileRaw.includePublications ?? false,
    includeLeadership: profileRaw.includeLeadership ?? false,
    extraBullets: Array.isArray(experienceRaw.extraBullets) ? experienceRaw.extraBullets : [],
  };

  // --- Code-level anti-fabrication guardrails (do not trust the LLM alone) ---
  const validDomain =
    track !== "core-ai" && kb.profile.taglines["creative-engineer"]
      ? "creative-engineer"
      : kb.profile.taglines[raw.domain]
        ? raw.domain
        : "default";

  const experienceSuggestions: ResumeContent["selectedExperience"] = raw.selectedExperience
    .map((sel) => {
      const entry = kb.experience.find((e) => e.id === sel.experienceId);
      if (!entry) return null;
      const validBulletIds = sel.selectedBulletIds.filter((id) => entry.bullets.some((b) => b.id === id));
      const customBulletText: Record<string, string> = {};
      for (const bid of validBulletIds) {
        const bullet = entry.bullets.find((b) => b.id === bid)!;
        const chosen = chooseConciseExperienceWording(
          bullet.text,
          bullet.variants,
          sel.bulletTextChoice?.[bid],
          bullet.metrics,
          uniqueJdKeywords([...jd.requiredSkills, ...jd.preferredSkills, ...jd.atsKeywords])
        );
        if (chosen !== bullet.text) customBulletText[bid] = chosen;
      }
      return {
        experienceId: entry.id,
        title: entry.titleVariants[validDomain] || entry.titleVariants.default,
        selectedBulletIds: validBulletIds,
        customBulletText,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const selectedExperience = preserveExperienceContent(experienceSuggestions, kb.experience, validDomain, jd);

  const selectedExperienceBullets = selectedExperience.flatMap((selection) => {
    const entry = kb.experience.find((experience) => experience.id === selection.experienceId);
    if (!entry) return [];
    return selection.selectedBulletIds.flatMap((id) => {
      const text = selection.customBulletText?.[id] ?? entry.bullets.find((bullet) => bullet.id === id)?.text;
      return text ? [text] : [];
    });
  });
  const selectedProjectIds = preserveProjectContent(
    raw.selectedProjectIds,
    kb.projects,
    jd,
    selectedExperienceBullets
  );

  const skillSuggestions = raw.selectedSkillCategories
    .map((sc) => {
      const categoryKey = skillCategoryKey(sc.category);
      const matchingCategories = kb.skills.filter(
        (category) => skillCategoryKey(category.category) === categoryKey
      );
      if (matchingCategories.length === 0) return null;
      const items = sc.items.filter((item) =>
        matchingCategories.some((category) => category.items.includes(item))
      );
      return items.length > 0 ? { category: matchingCategories[0].category, items } : null;
    })
    .filter((x): x is { category: string; items: string[] } => x !== null);
  const selectedSkillCategories =
    track === "core-ai"
      ? preserveCoreAiSkillContent(skillSuggestions, kb.skills)
      : preserveSkillContent(skillSuggestions, kb.skills);

  // Guardrail: extra bullets are only ever allowed when the candidate actually
  // typed additional information for this generation - otherwise drop
  // anything the model tried to add here, and cap length/count either way.
  const extraBullets = trimmedAdditionalInfo
    ? (raw.extraBullets ?? [])
        .filter((b) => kb.experience.some((e) => e.id === b.experienceId) && b.text?.trim())
        .slice(0, 4)
        .map((b) => ({ experienceId: b.experienceId, text: b.text.trim().slice(0, 400) }))
    : [];

  return {
    domain: validDomain,
    tagline: firstText(raw.tagline, kb.profile.taglines[validDomain], kb.profile.taglines.default),
    summary: firstText(
      raw.summary,
      kb.profile.summaryVariants[validDomain],
      kb.profile.summaryVariants.default,
      ...Object.values(kb.profile.summaryVariants)
    ),
    selectedExperience,
    selectedProjectIds,
    selectedSkillCategories,
    includeCertifications: raw.includeCertifications ?? true,
    includePublications: raw.includePublications ?? false,
    includeLeadership: raw.includeLeadership ?? false,
    extraBullets,
  };
}

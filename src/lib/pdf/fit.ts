import "server-only";
import { ResumeDocument, MAX_DENSITY, type Density } from "@/lib/pdf/templates/ResumeDocument";
import { renderPdfBuffer } from "@/lib/pdf/render";
import type { ResolvedResume } from "@/lib/types";
import type { ProfilePhoto } from "@/lib/knowledge-base/personal";
import { areNearDuplicateExperienceBullets } from "@/lib/resume/experience-bullets";
import { normalizeResolvedResumeSkills } from "@/lib/resume/skill-normalization";

/**
 * The two-page target is checked against the real rendered PDF. Content is
 * never deleted to force a fit; callers reject an over-limit result with
 * guidance so the candidate can choose what to shorten.
 *
 * If the resume runs over, it is squeezed without deleting any experience or
 * project content, re-rendering and re-counting after every step:
 *
 *   1. tighter line and item spacing
 *   2. merge near-duplicate short bullets from the same role when doing so saves a line
 *   3. use compact spacing and smaller body text, then merge again
 *
 * Every adjustment preserves the original facts and all selected sections.
 */
export const MAX_RESUME_PAGES = 2;

/** Roughly how many characters fit on one bullet line at normal body size. */
const CHARS_PER_BULLET_LINE = 118;
/** Bullets longer than this are full statements on their own; leave them alone. */
const MAX_MERGE_SOURCE_CHARS = 260;
const MAX_MERGED_CHARS = 440;

export function countPdfPages(pdf: Buffer): number {
  // Page objects are written uncompressed; "/Type /Pages" is the page tree, not a page.
  return (pdf.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
}

function clone(resume: ResolvedResume): ResolvedResume {
  return JSON.parse(JSON.stringify(resume));
}

function lines(chars: number): number {
  return Math.max(1, Math.ceil(chars / CHARS_PER_BULLET_LINE));
}

function joinBullets(a: string, b: string): string {
  const first = a.trim();
  return `${/[.!?]$/.test(first) ? first : first + "."} ${b.trim()}`;
}

function areMergeableExperienceBullets(first: string, second: string): boolean {
  return areNearDuplicateExperienceBullets(first, second);
}

/**
 * Merges the one pair of short, near-duplicate bullets within a role whose
 * merge saves the most lines. Distinct accomplishments remain separate.
 */
function mergeOneBulletPair(resume: ResolvedResume): string | null {
  let best: { exp: number; a: number; b: number; saved: number; length: number } | null = null;

  resume.experience.forEach((exp, ei) => {
    if (exp.bullets.length < 2) return;
    for (let a = 0; a < exp.bullets.length; a++) {
      for (let b = a + 1; b < exp.bullets.length; b++) {
        if (!areMergeableExperienceBullets(exp.bullets[a], exp.bullets[b])) continue;
        const la = exp.bullets[a].trim().length;
        const lb = exp.bullets[b].trim().length;
        const merged = la + lb + 2;
        if (la > MAX_MERGE_SOURCE_CHARS || lb > MAX_MERGE_SOURCE_CHARS || merged > MAX_MERGED_CHARS) continue;
        const saved = lines(la) + lines(lb) - lines(merged);
        if (saved < 1) continue;
        if (!best || saved > best.saved || (saved === best.saved && merged < best.length)) {
          best = { exp: ei, a, b, saved, length: merged };
        }
      }
    }
  });

  if (!best) return null;
  const { exp, a, b } = best as { exp: number; a: number; b: number };
  const role = resume.experience[exp];
  role.bullets[a] = joinBullets(role.bullets[a], role.bullets[b]);
  role.bullets.splice(b, 1);
  if (role.sourceBulletIds) {
    role.sourceBulletIds[a] =
      role.sourceBulletIds[a] === role.sourceBulletIds[b] ? role.sourceBulletIds[a] : null;
    role.sourceBulletIds.splice(b, 1);
  }
  return `merged two short bullets at ${role.company}`;
}

export interface FittedResume {
  /** The resume as rendered - identical to the input unless it had to be squeezed. */
  resume: ResolvedResume;
  pdf: Buffer;
  pages: number;
  density: Density;
  /** What was done to make it fit, in order. Empty when it fit as it was. */
  adjustments: string[];
}

export async function fitResumeToPageLimit(input: ResolvedResume, photo?: ProfilePhoto): Promise<FittedResume> {
  const resume = normalizeResolvedResumeSkills(clone(input));
  const adjustments: string[] = [];
  let density: Density = 0;

  const render = async () => {
    const pdf = await renderPdfBuffer(ResumeDocument({ resume, density, photo }));
    return { pdf, pages: countPdfPages(pdf) };
  };
  const done = (r: { pdf: Buffer; pages: number }): FittedResume => ({ resume, ...r, density, adjustments });

  let result = await render();
  if (result.pages <= MAX_RESUME_PAGES) return done(result);

  // Each stage is a function that makes one change and returns a description,
  // or null when it has nothing left to do.
  const tighten = (to: Density) => () => {
    if (density >= to) return null;
    density = to;
    return to === MAX_DENSITY ? "tightest spacing and slightly smaller text" : "tighter spacing";
  };
  const stages: (() => string | null)[] = [
    tighten(1),
    () => mergeOneBulletPair(resume),
    tighten(2),
    () => mergeOneBulletPair(resume),
    tighten(MAX_DENSITY),
    () => mergeOneBulletPair(resume),
  ];

  for (const stage of stages) {
    // A stage repeats (e.g. merge another pair) until it has nothing left.
    for (let guard = 0; guard < 40; guard++) {
      const change = stage();
      if (!change) break;
      adjustments.push(change);
      result = await render();
      if (result.pages <= MAX_RESUME_PAGES) return done(result);
    }
  }

  console.warn(
    `[fit] resume is still ${result.pages} pages after compact layout adjustments (${adjustments.length} applied); no experience or project content was removed.`
  );
  return done(result);
}

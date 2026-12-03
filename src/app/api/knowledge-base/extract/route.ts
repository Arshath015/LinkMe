import { NextRequest, NextResponse } from "next/server";
import { callGroqJSON } from "@/lib/groq/client";
import { getAuthenticatedAccount } from "@/lib/session";

const PROJECT_SYSTEM_PROMPT = `You extract a resume-ready project entry from raw source material (a GitHub repo's description/README, or a plain web page's text) that the user pasted a URL for.

PUNCTUATION: Use plain, simple punctuation. No em dashes or en dashes - use a comma, period, or parentheses instead. Hyphens are fine for compound words (end-to-end, full-stack).

RULE - NO FABRICATION: Only state what the source material actually supports. If something isn't mentioned (e.g. a metric, a specific technology), don't invent it. It's fine for fields to be sparse if the source is sparse.

Respond with ONLY JSON of this exact shape:
{
  "name": string,                 // project name, title-cased, no repo-slug formatting
  "subtitle": string | null,      // a short one-line tagline if one is implied, else null
  "stack": string[],              // technologies/languages/frameworks actually mentioned
  "tags": string[],               // 2-5 short lowercase topical tags (e.g. "rag", "computer-vision", "cli-tool")
  "text": string                  // 1-3 sentence factual description in third person past tense ("Built a ...", "Implemented ..."), matching the voice of a resume project bullet
}`;

const BULLET_SYSTEM_PROMPT = `You extract resume bullet points from raw source material (a GitHub repo's description/README, or a plain web page's text) that the user pasted a URL for, to add to an EXISTING job/experience entry's list of accomplishments.

PUNCTUATION: Use plain, simple punctuation. No em dashes or en dashes - use a comma, period, or parentheses instead. Hyphens are fine for compound words (end-to-end, full-stack).

RULE - NO FABRICATION: Only state what the source material actually supports. Never invent a metric, number, or outcome that isn't present in the source.

Each bullet: starts with a strong past-tense action verb (Built, Implemented, Designed, Integrated...), is concrete and specific about what was built and with what, and is a single sentence suitable as one line on a resume. Produce 1 to 4 bullets depending on how much distinct, substantive content the source actually supports - don't pad with filler bullets if there's only enough material for one or two.

Respond with ONLY JSON of this exact shape:
{ "bullets": string[] }`;

interface ExtractedProjectDraft {
  name: string;
  subtitle: string | null;
  stack: string[];
  tags: string[];
  text: string;
}

interface ExtractedBulletsDraft {
  bullets: string[];
}

function parseGitHubUrl(url: string): { owner: string; repo: string } | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)github\.com$/.test(u.hostname)) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    return { owner: parts[0], repo: parts[1].replace(/\.git$/, "") };
  } catch {
    return null;
  }
}

async function fetchGitHubSource(owner: string, repo: string): Promise<string> {
  const metaRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!metaRes.ok) throw new Error(`GitHub repo not found or not accessible (${metaRes.status}).`);
  const meta = await metaRes.json();

  let readme = "";
  try {
    const readmeRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/readme`, {
      headers: { Accept: "application/vnd.github.raw+json" },
    });
    if (readmeRes.ok) readme = await readmeRes.text();
  } catch {
    // README is optional - proceed without it.
  }

  return [
    `Repo: ${owner}/${repo}`,
    meta.description ? `Description: ${meta.description}` : "",
    meta.language ? `Primary language: ${meta.language}` : "",
    Array.isArray(meta.topics) && meta.topics.length ? `Topics: ${meta.topics.join(", ")}` : "",
    readme ? `\nREADME:\n${readme.slice(0, 6000)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchGenericSource(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (resume-builder knowledge-base extractor)" } });
  if (!res.ok) throw new Error(`Could not fetch that URL (${res.status}).`);
  const html = await res.text();
  return stripHtml(html).slice(0, 6000);
}

export async function POST(req: NextRequest) {
  if (!(await getAuthenticatedAccount(req))) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const { url, kind } = (await req.json()) as { url?: string; kind?: "project" | "bullets" };
    if (!url || typeof url !== "string") {
      return NextResponse.json({ error: "A URL is required." }, { status: 400 });
    }

    const gh = parseGitHubUrl(url);
    const source = gh ? await fetchGitHubSource(gh.owner, gh.repo) : await fetchGenericSource(url);

    if (!source.trim()) {
      return NextResponse.json({ error: "Couldn't find any usable content at that URL." }, { status: 422 });
    }

    if (kind === "bullets") {
      const result = await callGroqJSON<ExtractedBulletsDraft>({
        system: BULLET_SYSTEM_PROMPT,
        user: `SOURCE MATERIAL:\n${source}`,
        temperature: 0.3,
        maxTokens: 700,
      });
      if (!result.bullets || result.bullets.length === 0) {
        return NextResponse.json({ error: "Couldn't find enough substantive content to turn into bullets." }, { status: 422 });
      }
      return NextResponse.json({ bullets: result.bullets, sourceUrl: url });
    }

    const draft = await callGroqJSON<ExtractedProjectDraft>({
      system: PROJECT_SYSTEM_PROMPT,
      user: `SOURCE MATERIAL:\n${source}`,
      temperature: 0.3,
      maxTokens: 700,
    });

    return NextResponse.json({ draft, sourceUrl: url });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not extract from that URL.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

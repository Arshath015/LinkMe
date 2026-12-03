export type ResumeProfileLinks = {
  linkedin: string;
  github: string;
  portfolio: string;
};

export type ResumeExperienceTimeline = {
  title: string;
  company: string;
  location: string;
  startDate: string;
  endDate: string;
  current: boolean;
};

export type ResumeSkillCategory = {
  category: string;
  domains: string[];
  items: string[];
};

export type ResumeProjectSource = {
  name: string;
  subtitle?: string;
  stack: string[];
  text: string;
};

const MONTH_PATTERN =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const DATE_PATTERN = `(?:${MONTH_PATTERN}\\s+\\d{4}|\\d{4}(?:[-/]\\d{1,2})?|\\d{1,2}/\\d{4})`;
const DATE_RANGE_PATTERN = new RegExp(
  `^(.*?)\\s+(${DATE_PATTERN})\\s*(?:-|–|—|to)\\s*(Present|${DATE_PATTERN})\\s*$`,
  "i"
);
const DATE_ONLY_PATTERN = new RegExp(`^${DATE_PATTERN}\\s*(?:-|–|—|to)\\s*(?:Present|${DATE_PATTERN})$`, "i");

function cleanLine(value: string): string {
  return value.replace(/^[\s•●▪*-]+/, "").replace(/\s+/g, " ").trim();
}

function normalizedHeading(value: string): string {
  return cleanLine(value).replace(/[:：]$/, "").toUpperCase();
}

function isExperienceHeading(value: string): boolean {
  return /^(?:(?:PROFESSIONAL|WORK|EMPLOYMENT|CAREER|INTERNSHIP)\s+)?EXPERIENCE(?:\s+HISTORY)?$/.test(
    normalizedHeading(value)
  ) || /^(?:INTERNSHIPS?|CO-?OPS?|APPRENTICESHIPS?)$/.test(normalizedHeading(value));
}

function isMajorSectionHeading(value: string): boolean {
  return /^(?:SUMMARY|PROFESSIONAL SUMMARY|PROFILE|EDUCATION|KEY SKILLS|SKILLS|TECHNICAL SKILLS|CORE SKILLS|CORE COMPETENCIES|PROJECTS?|PERSONAL PROJECTS|SELECTED PROJECTS|CERTIFICATIONS?|CERTIFICATES|PUBLICATIONS?|LEADERSHIP|LANGUAGES|AWARDS|VOLUNTEERING|VOLUNTEER EXPERIENCE|INTERESTS|INTERNSHIPS?|INTERNSHIP EXPERIENCE|CO-?OPS?|APPRENTICESHIPS?)$/.test(
    normalizedHeading(value)
  );
}

function sectionLines(
  text: string,
  isStart: (line: string) => boolean,
  isStop: (line: string) => boolean
): string[] {
  const result: string[] = [];
  let active = false;
  for (const line of text.split(/\r?\n/)) {
    if (!active && isStart(line)) {
      active = true;
      continue;
    }
    if (active && isStop(line)) break;
    if (active) result.push(line);
  }
  return result;
}

function splitListItems(value: string): string[] {
  const items: string[] = [];
  let current = "";
  let depth = 0;
  for (const character of value) {
    if (character === "(" || character === "[" || character === "{") depth += 1;
    if (character === ")" || character === "]" || character === "}") depth = Math.max(0, depth - 1);
    if ((character === "," || character === ";" || character === "•") && depth === 0) {
      if (current.trim()) items.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  if (current.trim()) items.push(current.trim());
  return [...new Set(items.map((item) => item.replace(/[.;]+$/, "").trim()).filter(Boolean))];
}

function normalizeProfileUrl(value: string): string {
  const raw = value.trim().replace(/[),.;]+$/, "");
  const withProtocol = /^https?:\/\//i.test(raw)
    ? raw
    : /^(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(raw)
      ? `https://${raw}`
      : "";
  if (!withProtocol) return "";
  try {
    const url = new URL(withProtocol);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function profileLinkKind(label: string, url: string): keyof ResumeProfileLinks | null {
  const normalizedLabel = label.toLowerCase();
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  if (host === "linkedin.com" || host.endsWith(".linkedin.com") || normalizedLabel.includes("linkedin")) return "linkedin";
  if (host === "github.com" || host.endsWith(".github.com") || normalizedLabel.includes("github")) return "github";
  if (normalizedLabel.includes("portfolio")) return "portfolio";
  return null;
}

export function extractResumeProfileLinks(text: string): ResumeProfileLinks {
  const summaryIndex = text.search(/^\s*(?:PROFESSIONAL\s+)?SUMMARY\s*$/im);
  const header = summaryIndex >= 0 ? text.slice(0, summaryIndex) : text.slice(0, 2500);
  const links: ResumeProfileLinks = { linkedin: "", github: "", portfolio: "" };
  const markdownPattern = /\[([^\]]{1,100})\]\((https?:\/\/[^)\s]+)\)/gi;

  for (const match of header.matchAll(markdownPattern)) {
    const url = normalizeProfileUrl(match[2]);
    const kind = url ? profileLinkKind(match[1], url) : null;
    if (kind && !links[kind]) links[kind] = url;
  }

  const plainUrls = /(?:https?:\/\/|www\.)[^\s|)<>\]]+|(?:linkedin\.com|github\.com)\/[^\s|)<>\]]+/gi;
  for (const match of header.matchAll(plainUrls)) {
    const url = normalizeProfileUrl(match[0]);
    if (!url) continue;
    const prefix = header.slice(Math.max(0, match.index - 100), match.index);
    const label = prefix.match(/(?:^|[|,\s])(LinkedIn|GitHub|Portfolio)\s*[:|]?\s*$/i)?.[1] ?? "";
    const kind = profileLinkKind(label, url);
    if (kind && !links[kind]) links[kind] = url;
  }

  return links;
}

function monthNumber(value: string): string | null {
  const month = value.toLowerCase().slice(0, 3);
  const months: Record<string, string> = {
    jan: "01",
    feb: "02",
    mar: "03",
    apr: "04",
    may: "05",
    jun: "06",
    jul: "07",
    aug: "08",
    sep: "09",
    oct: "10",
    nov: "11",
    dec: "12",
  };
  return months[month] ?? null;
}

function normalizeResumeDate(value: string): string {
  const raw = value.trim();
  const monthYear = raw.match(new RegExp(`^(${MONTH_PATTERN})\\s+(\\d{4})$`, "i"));
  if (monthYear) {
    const month = monthNumber(monthYear[1]);
    return month ? `${monthYear[2]}-${month}` : "";
  }

  const yearMonth = raw.match(/^(\d{4})[-/](\d{1,2})$/);
  if (yearMonth && Number(yearMonth[2]) >= 1 && Number(yearMonth[2]) <= 12) {
    return `${yearMonth[1]}-${yearMonth[2].padStart(2, "0")}`;
  }

  const monthYearNumeric = raw.match(/^(\d{1,2})\/(\d{4})$/);
  if (monthYearNumeric && Number(monthYearNumeric[1]) >= 1 && Number(monthYearNumeric[1]) <= 12) {
    return `${monthYearNumeric[2]}-${monthYearNumeric[1].padStart(2, "0")}`;
  }

  return /^\d{4}$/.test(raw) ? raw : "";
}

function parseExperienceHeading(line: string): ResumeExperienceTimeline | null {
  const match = line.match(DATE_RANGE_PATTERN);
  if (!match) return null;
  const parts = match[1].split("|").map((part) => part.trim());
  if (parts.length < 2 || !parts[0] || !parts[1]) return null;
  const current = match[3].toLowerCase() === "present";
  const startDate = normalizeResumeDate(match[2]);
  const endDate = current ? "" : normalizeResumeDate(match[3]);
  if (!startDate || (!current && !endDate)) return null;
  return {
    title: parts[0],
    company: parts[1],
    location: parts.slice(2).join(" | "),
    startDate,
    endDate,
    current,
  };
}

export function extractResumeExperienceTimelines(text: string): ResumeExperienceTimeline[] {
  const lines = text.split(/\r?\n/);
  const timelines: ResumeExperienceTimeline[] = [];
  let inExperience = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = cleanLine(lines[index]);
    if (!line) continue;
    if (isExperienceHeading(line)) {
      inExperience = true;
      continue;
    }
    if (inExperience && isMajorSectionHeading(line)) {
      inExperience = false;
      continue;
    }
    if (!inExperience) continue;

    let timeline = parseExperienceHeading(line);
    if (!timeline && lines[index + 1] && DATE_ONLY_PATTERN.test(cleanLine(lines[index + 1]))) {
      timeline = parseExperienceHeading(`${line} ${cleanLine(lines[index + 1])}`);
      if (timeline) index += 1;
    }
    if (timeline) timelines.push(timeline);
  }

  return timelines;
}

export function extractResumeSkillCategories(text: string): ResumeSkillCategory[] {
  const lines = sectionLines(
    text,
    (line) => /^(?:KEY\s+SKILLS|SKILLS|TECHNICAL\s+SKILLS|CORE\s+SKILLS|CORE\s+COMPETENCIES)$/i.test(normalizedHeading(line)),
    isMajorSectionHeading
  );
  const grouped: Array<{ category: string; content: string[] }> = [];
  let current: { category: string; content: string[] } | null = null;

  for (const rawLine of lines) {
    const line = cleanLine(rawLine);
    if (!line) continue;
    const colon = line.indexOf(":");
    const category = colon > 0 ? line.slice(0, colon).trim() : "";
    if (category && category.length <= 80 && category.split(/\s+/).length <= 10) {
      current = { category, content: [line.slice(colon + 1).trim()] };
      grouped.push(current);
    } else if (current) {
      current.content.push(line);
    }
  }

  return grouped
    .map(({ category, content }) => ({
      category,
      domains: [],
      items: splitListItems(content.join(" ")),
    }))
    .filter((category) => category.items.length > 0);
}

const PROJECT_ACTION_VERBS =
  /^(?:built|created|developed|engineered|implemented|designed|trained|fine[- ]tuned|applied|led|integrated|automated|deployed|constructed|launched|worked|used|produced|architected|contributed|maintained|optimized|prototyped|evaluated)\b/i;
const TITLE_SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to", "with"]);

function looksLikeProjectHeading(line: string): boolean {
  if (line.length > 180 || PROJECT_ACTION_VERBS.test(line) || /[.!?]$/.test(line)) return false;
  const words = line.match(/[A-Za-z0-9]+(?:[./&'+-][A-Za-z0-9]+)*/g) ?? [];
  const titleWords = words.filter((word) => !TITLE_SMALL_WORDS.has(word.toLowerCase()));
  if (titleWords.length < 3) return false;
  const capitalized = titleWords.filter((word) => /^[A-Z0-9]/.test(word)).length;
  return capitalized / titleWords.length >= 0.65;
}

function parseProjectHeading(heading: string): Pick<ResumeProjectSource, "name" | "subtitle" | "stack"> {
  const parenthetical = heading.match(/\s*\(([^()]*)\)\s*$/);
  const name = parenthetical ? heading.slice(0, parenthetical.index).trim() : heading.trim();
  if (!parenthetical) return { name, stack: [] };
  const content = parenthetical[1].trim();
  const items = splitListItems(content);
  if (items.length === 1 && /^(?:final|capstone|personal|academic|college)\b/i.test(content)) {
    return { name, subtitle: content, stack: [] };
  }
  return { name, stack: items };
}

export function extractResumeProjects(text: string): ResumeProjectSource[] {
  const lines = sectionLines(
    text,
    (line) => /^(?:(?:PERSONAL|SELECTED|KEY)\s+)?PROJECTS?$/i.test(normalizedHeading(line)),
    isMajorSectionHeading
  );
  const projects: ResumeProjectSource[] = [];
  let current: { heading: string; description: string[] } | null = null;

  const saveCurrent = () => {
    if (!current) return;
    const text = current.description.join(" ").replace(/\s+/g, " ").trim();
    if (text) projects.push({ ...parseProjectHeading(current.heading), text });
  };

  for (const rawLine of lines) {
    if (/^--\s+\d+\s+of\s+\d+\s+--$/.test(rawLine.trim())) continue;
    const line = cleanLine(rawLine);
    if (!line) continue;
    if (looksLikeProjectHeading(line)) {
      saveCurrent();
      current = { heading: line, description: [] };
    } else if (current) {
      current.description.push(line);
    }
  }
  saveCurrent();
  return projects;
}

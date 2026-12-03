import {
  APPLICATION_STATUSES,
  type ApplicationStatus,
  type CareerAnalytics,
  type CareerApplication,
  type CareerRecommendation,
} from "./types";

const RESPONSE_STAGES = new Set<ApplicationStatus>(["Assessment", "Interview", "Offer", "Rejected"]);

function reachedStatus(application: CareerApplication, status: ApplicationStatus): boolean {
  return application.status === status ||
    application.events.some((event) => event.statusTo === status);
}

function hasResponse(application: CareerApplication): boolean {
  return [...RESPONSE_STAGES].some((status) => reachedStatus(application, status));
}

function reachedInterview(application: CareerApplication): boolean {
  return reachedStatus(application, "Interview");
}

function roleCategory(title: string): string {
  if (/\b(ai|artificial intelligence|machine learning|ml|deep learning|llm|nlp)\b/i.test(title)) {
    return "AI & Machine Learning";
  }
  if (/\b(data|analytics|bi|business intelligence|quantitative)\b/i.test(title)) {
    return "Data & Analytics";
  }
  if (/\b(product|program|project|scrum|delivery)\b/i.test(title)) {
    return "Product & Delivery";
  }
  if (/\b(engineer|developer|software|frontend|backend|full.?stack|devops|cloud)\b/i.test(title)) {
    return "Software & Engineering";
  }
  if (/\b(design|ux|ui|creative|content|marketing)\b/i.test(title)) {
    return "Design & Marketing";
  }
  return "Other";
}

function monthKey(date: string): string | null {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 7);
}

function monthRange(now: Date, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - count + index + 1, 1));
    return {
      key: date.toISOString().slice(0, 7),
      label: new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(date),
    };
  });
}

function rate(numerator: number, denominator: number): number {
  return denominator ? Math.round((numerator / denominator) * 100) : 0;
}

function skillKeys(application: CareerApplication): Map<string, string> {
  const skills = new Map<string, string>();
  for (const group of application.submittedResume.resumeContent.skills) {
    for (const item of group.items.split(/[,;|\n]/)) {
      const label = item.trim();
      const key = label.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim();
      if (key.length >= 2 && !skills.has(key)) skills.set(key, label);
    }
  }
  return skills;
}

function experienceKeys(application: CareerApplication): Map<string, string> {
  const entries = new Map<string, string>();
  for (const experience of application.submittedResume.resumeContent.experience) {
    const title = experience.title.trim();
    const titleKey = normalizeText(title);
    if (titleKey.length >= 3 && !entries.has(`title:${titleKey}`)) {
      entries.set(`title:${titleKey}`, title);
    }
    for (const bullet of experience.bullets) {
      const label = bullet.trim();
      const key = normalizeText(label);
      if (key.length >= 12 && !entries.has(`description:${key}`)) {
        entries.set(`description:${key}`, label.length > 110 ? `${label.slice(0, 107)}…` : label);
      }
    }
  }
  return entries;
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").replace(/\s+/g, " ").trim();
}

function includesTerm(text: string, term: string): boolean {
  const normalizedText = ` ${normalizeText(text)} `;
  const normalizedTerm = ` ${normalizeText(term)} `;
  return normalizedTerm.length > 2 && normalizedText.includes(normalizedTerm);
}

function submittedResumeText(application: CareerApplication): string {
  const resume = application.submittedResume.resumeContent;
  return [
    resume.summary,
    ...resume.experience.flatMap((experience) => [experience.title, ...experience.bullets]),
    ...resume.education.flatMap((education) => [education.degree, education.field ?? "", education.detail]),
    ...resume.skills.map((skill) => skill.items),
    ...resume.projects.flatMap((project) => [project.name, project.subtitle ?? "", project.stack, project.text]),
    ...resume.certifications.map((certification) => [certification.name, certification.issuer, certification.detail ?? ""].join(" ")),
  ].join(" ");
}

function missingRepeatedRequirements(applications: CareerApplication[]) {
  const missing = new Map<string, { label: string; count: number }>();
  for (const application of applications) {
    const jobDescription = application.jobDescription || application.submittedResume.jobDescription;
    if (!jobDescription.trim()) continue;
    const resumeText = submittedResumeText(application);
    const requirements = new Map<string, string>();
    for (const requirement of [
      ...application.submittedResume.jdAnalysis.requiredSkills,
      ...application.submittedResume.jdAnalysis.preferredSkills,
      ...application.submittedResume.jdAnalysis.atsKeywords,
    ]) {
      const key = normalizeText(requirement);
      if (key && !requirements.has(key)) requirements.set(key, requirement);
    }
    for (const [key, requirement] of requirements) {
      if (key.length < 2 || !includesTerm(jobDescription, requirement) || includesTerm(resumeText, requirement)) continue;
      const item = missing.get(key) ?? { label: requirement.trim(), count: 0 };
      item.count += 1;
      missing.set(key, item);
    }
  }
  return [...missing.values()].filter((item) => item.count >= 2).sort((a, b) => b.count - a.count);
}

function confidence(sampleSize: number): CareerRecommendation["confidence"] {
  if (sampleSize >= 20) return "Higher";
  if (sampleSize >= 8) return "Moderate";
  return "Low";
}

function recommendation(
  id: string,
  category: CareerRecommendation["category"],
  title: string,
  text: string,
  evidence: string,
  sampleSize: number,
  caveat: string
): CareerRecommendation {
  return {
    id,
    category,
    title,
    recommendation: text,
    evidence,
    confidence: confidence(sampleSize),
    sampleSize,
    caveat,
  };
}

function buildRecommendations(applications: CareerApplication[]): CareerRecommendation[] {
  const submitted = applications.filter((application) =>
    application.status !== "Saved" ||
    application.events.some((event) => event.statusTo && event.statusTo !== "Saved")
  );
  const resolved = submitted.filter((application) => hasResponse(application));
  const recommendations: CareerRecommendation[] = [];

  if (resolved.length < 5) {
    recommendations.push(recommendation(
      "outcome-coverage",
      "data-quality",
      "Build a more reliable outcome baseline",
      "Record status changes and dated hiring events as they happen. More completed outcomes will make comparisons between resume versions and role types more useful.",
      `${resolved.length} of ${submitted.length} submitted applications currently have a recorded employer response.`,
      resolved.length,
      "Early guidance is based on data completeness, not a prediction of hiring success."
    ));
  }

  const formatGroups = new Map<string, CareerApplication[]>();
  for (const application of submitted) {
    const format = application.submittedResume.format;
    formatGroups.set(format, [...(formatGroups.get(format) ?? []), application]);
  }
  const formats = [...formatGroups.entries()].filter(([, group]) => group.length >= 3);
  for (let left = 0; left < formats.length; left += 1) {
    for (let right = left + 1; right < formats.length; right += 1) {
      const [leftFormat, leftGroup] = formats[left];
      const [rightFormat, rightGroup] = formats[right];
      const leftInterviews = leftGroup.filter(reachedInterview).length;
      const rightInterviews = rightGroup.filter(reachedInterview).length;
      const difference = Math.abs(rate(leftInterviews, leftGroup.length) - rate(rightInterviews, rightGroup.length));
      if (difference < 20) continue;
      const strongerFormat = leftInterviews / leftGroup.length > rightInterviews / rightGroup.length
        ? leftFormat
        : rightFormat;
      const strongerCount = strongerFormat === leftFormat ? leftInterviews : rightInterviews;
      const strongerGroup = strongerFormat === leftFormat ? leftGroup : rightGroup;
      const weakerFormat = strongerFormat === leftFormat ? rightFormat : leftFormat;
      const weakerCount = strongerFormat === leftFormat ? rightInterviews : leftInterviews;
      const weakerGroup = strongerFormat === leftFormat ? rightGroup : leftGroup;
      const sampleSize = strongerGroup.length + weakerGroup.length;
      recommendations.push(recommendation(
        `format-${strongerFormat}-${weakerFormat}`,
        "resume-pattern",
        "Compare resume formats by recorded interview progress",
        `Your ${strongerFormat} submissions have a higher recorded interview rate in this sample. Consider continuing to test this format for similar roles rather than treating it as a universal preference.`,
        `${strongerCount}/${strongerGroup.length} ${strongerFormat} applications and ${weakerCount}/${weakerGroup.length} ${weakerFormat} applications reached an explicitly recorded interview stage.`,
        sampleSize,
        "This is an observed correlation; role mix, timing, and other factors may explain the difference."
      ));
    }
  }

  const categoryGroups = new Map<string, CareerApplication[]>();
  for (const application of submitted) {
    const category = roleCategory(application.jobTitle);
    categoryGroups.set(category, [...(categoryGroups.get(category) ?? []), application]);
  }
  const categories = [...categoryGroups.entries()].filter(([, group]) => group.length >= 3);
  for (let left = 0; left < categories.length; left += 1) {
    for (let right = left + 1; right < categories.length; right += 1) {
      const [leftCategory, leftGroup] = categories[left];
      const [rightCategory, rightGroup] = categories[right];
      const leftInterviews = leftGroup.filter(reachedInterview).length;
      const rightInterviews = rightGroup.filter(reachedInterview).length;
      const difference = Math.abs(rate(leftInterviews, leftGroup.length) - rate(rightInterviews, rightGroup.length));
      if (difference < 20) continue;
      const sampleSize = leftGroup.length + rightGroup.length;
      recommendations.push(recommendation(
        `role-category-${leftCategory}-${rightCategory}`,
        "job-category",
        "Compare progress by role category",
        "Use the recorded difference to guide which role groups you continue testing; it is not evidence that a category or resume change caused the outcome.",
        `${leftCategory}: ${leftInterviews}/${leftGroup.length} reached an explicitly recorded interview stage. ${rightCategory}: ${rightInterviews}/${rightGroup.length}.`,
        sampleSize,
        "Role categories are inferred from job titles, and the sample may differ in seniority, timing, and competition."
      ));
    }
  }

  const interviewGroup = submitted.filter(reachedInterview);
  const rejectedBeforeInterview = submitted.filter((application) =>
    reachedStatus(application, "Rejected") && !reachedInterview(application)
  );
  const repeatedRequirement = missingRepeatedRequirements(submitted)[0];
  if (repeatedRequirement) {
    recommendations.push(recommendation(
      `jd-evidence-${normalizeText(repeatedRequirement.label).replace(/\s+/g, "-")}`,
      "skill-evidence",
      "Review a recurring job requirement",
      `“${repeatedRequirement.label}” appears in multiple job descriptions but is not present in the linked submitted resume versions. If you have relevant project or experience evidence, document and verify it before deciding whether to include it; do not add the term based on matching alone.`,
      `${repeatedRequirement.count} linked application descriptions list this requirement; the corresponding submitted versions do not contain the term.`,
      repeatedRequirement.count,
      "A missing resume term does not prove a missing skill. Only add claims supported by your actual work."
    ));
  }

  if (interviewGroup.length >= 2 && rejectedBeforeInterview.length >= 2) {
    const averageAts = (group: CareerApplication[]) =>
      group.reduce((sum, application) => sum + application.submittedResume.atsScore, 0) / group.length;
    const interviewAts = averageAts(interviewGroup);
    const rejectionAts = averageAts(rejectedBeforeInterview);
    if (Math.abs(interviewAts - rejectionAts) >= 5) {
      recommendations.push(recommendation(
        "ats-score-outcomes",
        "ats-alignment",
        "Interpret ATS scores alongside outcomes",
        "Compare the scores and application mix before deciding whether ATS alignment needs more attention. The score is a resume-to-job match measure, not a hiring probability.",
        `Interview-stage versions averaged ${interviewAts.toFixed(1)} ATS points (n=${interviewGroup.length}); versions rejected before interview averaged ${rejectionAts.toFixed(1)} (n=${rejectedBeforeInterview.length}).`,
        interviewGroup.length + rejectedBeforeInterview.length,
        "This observed score difference does not establish that ATS alignment caused a hiring outcome."
      ));
    }

    const signalCandidates = new Map<string, { label: string; positive: number; negative: number }>();
    for (const application of interviewGroup) {
      for (const [key, label] of skillKeys(application)) {
        const signal = signalCandidates.get(key) ?? { label, positive: 0, negative: 0 };
        signal.positive += 1;
        signalCandidates.set(key, signal);
      }
    }
    for (const application of rejectedBeforeInterview) {
      for (const [key, label] of skillKeys(application)) {
        const signal = signalCandidates.get(key) ?? { label, positive: 0, negative: 0 };
        signal.negative += 1;
        signalCandidates.set(key, signal);
      }
    }
    const skillSignal = [...signalCandidates.values()]
      .filter((signal) => signal.positive >= 2 && signal.negative >= 2)
      .sort((a, b) => (b.positive / interviewGroup.length) - (b.negative / rejectedBeforeInterview.length) -
        ((a.positive / interviewGroup.length) - (a.negative / rejectedBeforeInterview.length)))[0];
    if (skillSignal) {
      recommendations.push(recommendation(
        `skill-evidence-${skillSignal.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        "skill-evidence",
        "Strengthen evidence for a recurring skill",
        `Review whether your experience or project examples clearly demonstrate ${skillSignal.label}. Keep the claim tied to specific work; do not add it based on keyword presence alone.`,
        `${skillSignal.label} appears in ${skillSignal.positive}/${interviewGroup.length} submitted versions that reached interviews and ${skillSignal.negative}/${rejectedBeforeInterview.length} versions rejected before interview.`,
        interviewGroup.length + rejectedBeforeInterview.length,
        "This small observational comparison does not show that the skill caused an outcome."
      ));
    }

    const experienceSignals = new Map<string, { label: string; positive: number; negative: number }>();
    for (const application of interviewGroup) {
      for (const [key, label] of experienceKeys(application)) {
        const signal = experienceSignals.get(key) ?? { label, positive: 0, negative: 0 };
        signal.positive += 1;
        experienceSignals.set(key, signal);
      }
    }
    for (const application of rejectedBeforeInterview) {
      for (const [key, label] of experienceKeys(application)) {
        const signal = experienceSignals.get(key) ?? { label, positive: 0, negative: 0 };
        signal.negative += 1;
        experienceSignals.set(key, signal);
      }
    }
    const experienceSignal = [...experienceSignals.values()]
      .filter((signal) => signal.positive >= 2 && signal.negative >= 2)
      .sort((a, b) => (b.positive / interviewGroup.length) - (b.negative / rejectedBeforeInterview.length) -
        ((a.positive / interviewGroup.length) - (a.negative / rejectedBeforeInterview.length)))[0];
    if (experienceSignal) {
      recommendations.push(recommendation(
        `experience-${experienceSignal.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        "experience",
        "Review experience emphasis across outcomes",
        `Consider making the scope and results of your ${experienceSignal.label} experience easier to find for comparable roles, while keeping the wording faithful to the source record.`,
        `${experienceSignal.label} appears in ${experienceSignal.positive}/${interviewGroup.length} submitted versions that reached interviews and ${experienceSignal.negative}/${rejectedBeforeInterview.length} versions rejected before interview.`,
        interviewGroup.length + rejectedBeforeInterview.length,
        "This is an observational pattern, not evidence that changing emphasis will cause an interview."
      ));
    }
  }

  if (recommendations.length === 0) {
    recommendations.push(recommendation(
      "no-stable-pattern",
      "data-quality",
      "Keep linking submitted resume versions",
      "Continue recording applications and their outcomes with the exact resume version used. There is not yet a repeatable pattern strong enough to recommend a particular format, skill emphasis, or experience section.",
      `${submitted.length} submitted applications are recorded; ${resolved.length} have a recorded employer response.`,
      resolved.length,
      "No prediction is made while the user-specific sample is limited."
    ));
  }
  return recommendations.slice(0, 4);
}

export function calculateCareerAnalytics(
  applications: CareerApplication[],
  now = new Date()
): CareerAnalytics {
  const submitted = applications.filter((application) =>
    application.status !== "Saved" ||
    application.events.some((event) => event.statusTo && event.statusTo !== "Saved")
  );
  const responseCount = submitted.filter(hasResponse).length;
  const interviewCount = submitted.filter(reachedInterview).length;
  const rejectionCount = submitted.filter((application) => reachedStatus(application, "Rejected")).length;
  const offers = submitted.filter((application) => reachedStatus(application, "Offer")).length;
  const statusDistribution = APPLICATION_STATUSES.map((status) => ({
    status,
    count: applications.filter((application) => application.status === status).length,
  }));
  const categoryCounts = new Map<string, number>();
  for (const application of applications) {
    const category = roleCategory(application.jobTitle);
    categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
  }
  const activity = monthRange(now, 6).map(({ key, label }) => {
    let applicationCount = 0;
    let responses = 0;
    let interviews = 0;
    for (const application of applications) {
      if (monthKey(application.applicationDate) === key) applicationCount += 1;
      for (const event of application.events) {
        if (monthKey(event.occurredAt) !== key) continue;
        if (event.statusTo && RESPONSE_STAGES.has(event.statusTo)) responses += 1;
        if (event.statusTo === "Interview" || event.type === "interview") interviews += 1;
      }
    }
    return { month: key, label, applications: applicationCount, responses, interviews };
  });
  const performance = monthRange(now, 6).map(({ key, label }) => {
    const cohort = applications.filter((application) => monthKey(application.applicationDate) === key);
    return {
      month: key,
      label,
      applications: cohort.length,
      responseRate: rate(cohort.filter(hasResponse).length, cohort.length),
      interviewRate: rate(cohort.filter(reachedInterview).length, cohort.length),
    };
  });

  return {
    totalApplications: applications.length,
    submittedApplications: submitted.length,
    responseCount,
    interviewCount,
    rejectionCount,
    offers,
    responseRate: rate(responseCount, submitted.length),
    interviewRate: rate(interviewCount, submitted.length),
    rejectionRate: rate(rejectionCount, submitted.length),
    statusDistribution,
    roleCategories: [...categoryCounts.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count),
    activity,
    performance,
    recommendations: buildRecommendations(applications),
    metricsNote: "Counts are recorded outcomes. Rates are calculated from submitted applications; saved-only entries are excluded.",
  };
}

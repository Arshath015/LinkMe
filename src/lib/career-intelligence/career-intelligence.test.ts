import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { calculateCareerAnalytics } from "./analytics";
import { applicationPrefillFromResume } from "./prefill";
import {
  careerResumeKey,
  dismissCareerResumeOption,
  filterDismissedCareerResumeOptions,
  unaddedCareerResumeOptions,
} from "./resumes";
import type {
  ApplicationStatus,
  CareerApplication,
  CareerApplicationEvent,
  CreateApplicationInput,
  CareerResumeOption,
} from "./types";
import type { GenerationVersionSnapshot } from "@/lib/store";
import type { GenerationRecord } from "@/lib/types";

function generation(id: string): GenerationRecord {
  return {
    id,
    createdAt: "2025-05-01T10:00:00.000Z",
    jobTitle: "AI Engineer",
    company: "Example Corp",
    format: "domestic",
    track: "core-ai",
    domain: "ai-engineer",
    jdRawText: "Build reliable machine learning services.",
    additionalInfo: "",
    jdAnalysis: {
      jobTitle: "AI Engineer",
      company: "Example Corp",
      location: "",
      isRemote: false,
      region: "domestic",
      responsibilities: ["Build machine learning services"],
      requiredSkills: ["Python"],
      preferredSkills: [],
      atsKeywords: ["Python", "MLOps"],
      seniorityLevel: "",
      summary: "",
    },
    resumeContent: {
      domain: "ai-engineer",
      tagline: "",
      summary: "",
      selectedExperience: [],
      selectedProjectIds: [],
      selectedSkillCategories: [],
      includeCertifications: false,
      includePublications: false,
      includeLeadership: false,
      extraBullets: [],
    },
    resolvedResume: {
      format: "domestic",
      track: "core-ai",
      domain: "ai-engineer",
      name: "Candidate",
      tagline: "",
      contact: { phone: "", email: "", linkedin: "", github: "", portfolio: "" },
      summary: "Machine learning engineer",
      experience: [{
        title: "ML Engineer",
        company: "Past Company",
        location: "",
        dateRange: "2022–2025",
        bullets: ["Built production model services"],
      }],
      education: [],
      skills: [{ category: "AI", items: "Python, MLOps" }],
      projects: [],
      certifications: [],
      includePublications: false,
      includeLeadership: false,
    },
    hasCoverLetter: false,
    coverLetterParagraphs: [],
    atsScore: 82,
    missingKeywords: [],
  };
}

function versionSnapshot(record: GenerationRecord, versionNumber = 3): GenerationVersionSnapshot {
  return {
    versionNumber,
    savedAt: "2025-05-03T10:00:00.000Z",
    record: { ...record, versionNumber },
    availableFiles: ["resume.pdf"],
  };
}

test("application prefill uses the selected resume's saved job details without inventing a description", () => {
  const record = generation(randomUUID());
  assert.deepEqual(applicationPrefillFromResume(record), {
    company: "Example Corp",
    jobTitle: "AI Engineer",
    jobDescription: "Build reliable machine learning services.",
  });

  const incompleteRecord = {
    ...record,
    company: " ",
    jobTitle: "",
    jdRawText: "",
    jdAnalysis: {
      ...record.jdAnalysis,
      company: "Analysis Company",
      jobTitle: "Analysis Role",
    },
  };
  assert.deepEqual(applicationPrefillFromResume(incompleteRecord), {
    company: "Analysis Company",
    jobTitle: "Analysis Role",
    jobDescription: "",
  });
});

test("lists resume versions not already linked to an application", () => {
  const resumeOptions: CareerResumeOption[] = [
    {
      generationId: "generation-a",
      versionNumber: 1,
      savedAt: "2025-05-01T10:00:00.000Z",
      jobTitle: "AI Engineer",
      company: "Example Corp",
      format: "domestic",
      track: "core-ai",
      domain: "ai-engineer",
      atsScore: 82,
      current: false,
    },
    {
      generationId: "generation-a",
      versionNumber: 2,
      savedAt: "2025-05-02T10:00:00.000Z",
      jobTitle: "AI Engineer",
      company: "Example Corp",
      format: "domestic",
      track: "core-ai",
      domain: "ai-engineer",
      atsScore: 85,
      current: true,
    },
    {
      generationId: "generation-b",
      versionNumber: 1,
      savedAt: "2025-05-03T10:00:00.000Z",
      jobTitle: "Data Engineer",
      company: "Other Corp",
      format: "domestic",
      track: "core-ai",
      domain: "data-engineer",
      atsScore: 78,
      current: true,
    },
  ];

  const unadded = unaddedCareerResumeOptions(resumeOptions, [
    { generationId: "generation-a", versionNumber: 1 },
    { generationId: "generation-a", versionNumber: 1 },
  ]);

  assert.deepEqual(
    unadded.map(({ generationId, versionNumber }) => ({ generationId, versionNumber })),
    [
      { generationId: "generation-a", versionNumber: 2 },
      { generationId: "generation-b", versionNumber: 1 },
    ]
  );
  assert.deepEqual(
    unaddedCareerResumeOptions(resumeOptions, resumeOptions),
    []
  );
});

test("dismissing a resume version hides only its chooser entry and leaves its saved option intact", () => {
  const resumeOptions: CareerResumeOption[] = [{
    generationId: "generation-dismiss",
    versionNumber: 4,
    savedAt: "2025-05-04T10:00:00.000Z",
    jobTitle: "Platform Engineer",
    company: "Example Corp",
    format: "domestic",
    track: "core-ai",
    domain: "platform-engineer",
    atsScore: 80,
    current: true,
  }];
  const dismissedKeys = dismissCareerResumeOption([], resumeOptions[0]);

  assert.deepEqual(filterDismissedCareerResumeOptions(resumeOptions, dismissedKeys), []);
  assert.equal(resumeOptions.length, 1);
  assert.equal(resumeOptions[0].versionNumber, 4);
});

async function loadPersistence() {
  const originalBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = "";
  const [applications, store] = await Promise.all([
    import("./applications"),
    import("@/lib/store"),
  ]);
  if (originalBlobToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
  else process.env.BLOB_READ_WRITE_TOKEN = originalBlobToken;
  const resumeDismissals = await import("./resume-dismissals");
  return { applications, store, resumeDismissals };
}

test("resume dismissals persist per account, restore cleanly, and leave saved resumes intact", async (context) => {
  const { store, resumeDismissals } = await loadPersistence();
  const scope = randomUUID();
  const otherScope = randomUUID();
  context.after(async () => Promise.all([
    store.deleteUserData(scope),
    store.deleteUserData(otherScope),
  ]));

  const record = generation(randomUUID());
  await store.saveGeneration(record, scope);
  const option: CareerResumeOption = {
    generationId: record.id,
    versionNumber: 1,
    savedAt: record.createdAt,
    jobTitle: record.jobTitle,
    company: record.company,
    format: record.format,
    track: record.track ?? "core-ai",
    domain: record.domain,
    atsScore: record.atsScore,
    current: true,
  };
  const resumeId = careerResumeKey(option);

  await resumeDismissals.dismissResumeVersion(scope, resumeId);
  const reloadedDismissedIds = await resumeDismissals.getDismissedResumeIds(scope);
  assert.deepEqual(reloadedDismissedIds, [resumeId]);
  assert.deepEqual(filterDismissedCareerResumeOptions([option], reloadedDismissedIds), []);
  assert.deepEqual(await resumeDismissals.getDismissedResumeIds(otherScope), []);
  assert.deepEqual((await store.listHistory(50, scope)).map((item) => item.id), [record.id]);

  await resumeDismissals.restoreDismissedResumeVersions(scope);
  const restoredDismissedIds = await resumeDismissals.getDismissedResumeIds(scope);
  assert.deepEqual(restoredDismissedIds, []);
  assert.deepEqual(filterDismissedCareerResumeOptions([option], restoredDismissedIds), [option]);
  assert.deepEqual((await store.listHistory(50, scope)).map((item) => item.id), [record.id]);
});

test("application CRUD records dated status transitions and preserves the exact resume version", async (context) => {
  const { applications, store } = await loadPersistence();
  const scope = randomUUID();
  const otherScope = randomUUID();
  context.after(async () => Promise.all([
    store.deleteUserData(scope),
    store.deleteUserData(otherScope),
  ]));

  const record = generation(randomUUID());
  const selectedVersion = versionSnapshot(record, 3);
  const startedAt = Date.now();
  const applicationDate = new Date(startedAt).toISOString().slice(0, 10);
  const appliedAt = new Date(startedAt + 60_000).toISOString();
  const interviewAt = new Date(startedAt + 120_000).toISOString();
  const input: CreateApplicationInput = {
    company: "New Company",
    jobTitle: "Machine Learning Engineer",
    jobDescription: "Build reliable machine learning services.",
    applicationDate,
    source: "Referral",
    applicationUrl: "https://example.com/jobs/123",
    status: "Saved",
    notes: "Follow up next week.",
    generationId: record.id,
    versionNumber: 3,
  };
  const created = await applications.createApplication(input, selectedVersion, scope);
  assert.equal(created.status, "Saved");
  assert.equal(created.submittedResume.generationId, record.id);
  assert.equal(created.submittedResume.versionNumber, 3);
  assert.equal(created.submittedResume.atsScore, 82);
  assert.equal(created.submittedResume.format, "domestic");
  assert.equal(created.submittedResume.jobDescription, record.jdRawText);
  assert.equal(created.events[0].statusTo, "Saved");
  record.resolvedResume.summary = "Changed after submission";
  assert.equal(created.submittedResume.resumeContent.summary, "Machine learning engineer");

  const applied = await applications.updateApplication(created.id, {
    status: "Applied",
    statusOccurredAt: appliedAt,
  }, scope);
  assert.equal(applied?.status, "Applied");
  assert.equal(applied?.events.at(-1)?.statusFrom, "Saved");
  assert.equal(applied?.events.at(-1)?.statusTo, "Applied");
  assert.equal(applied?.events.at(-1)?.occurredAt, appliedAt);

  const interviewed = await applications.addApplicationEvent(created.id, {
    type: "interview",
    occurredAt: interviewAt,
    title: "Recruiter interview",
    details: "Initial screen.",
  }, scope);
  assert.equal(interviewed?.status, "Interview");
  const interviewEvent = interviewed?.events.find((item) => item.type === "interview");
  assert.equal(interviewEvent?.statusFrom, "Applied");
  assert.equal(interviewEvent?.occurredAt, interviewAt);

  const edited = await applications.updateApplication(created.id, {
    company: "Updated Company",
    status: "Rejected",
    submittedResume: { versionNumber: 99 },
  }, scope);
  assert.equal(edited?.company, "Updated Company");
  assert.equal(edited?.submittedResume.versionNumber, 3);
  assert.equal(edited?.submittedResume.atsScore, 82);

  await assert.rejects(
    applications.updateApplication(created.id, { status: "Hired" }, scope),
    applications.CareerApplicationValidationError
  );
  assert.equal(await applications.updateApplication(created.id, { status: "Offer" }, otherScope), null);
  assert.equal(await applications.getApplication(created.id, otherScope), null);
  assert.equal((await applications.listApplications(otherScope)).length, 0);
  assert.equal(await applications.deleteApplication(created.id, otherScope), false);
  await assert.rejects(
    applications.createApplication({ ...input, versionNumber: 2 }, selectedVersion, scope),
    applications.CareerApplicationValidationError
  );
  assert.equal((await applications.listApplications(scope))[0].status, "Rejected");
  assert.equal(await applications.deleteApplication(created.id, scope), true);
  assert.equal((await applications.listApplications(scope)).length, 0);
});

function application(
  status: ApplicationStatus,
  applicationDate: string,
  statusHistory: { status: ApplicationStatus; occurredAt: string }[],
  options: { id?: string; format?: "domestic" | "gulf"; skill?: string; title?: string; atsScore?: number } = {}
): CareerApplication {
  const record = generation(randomUUID());
  const events: CareerApplicationEvent[] = statusHistory.map((item, index) => ({
    id: `${options.id ?? status}-${index}`,
    type: "status-change",
    occurredAt: item.occurredAt,
    title: `Status changed to ${item.status}`,
    details: "",
    statusTo: item.status,
  }));
  return {
    id: options.id ?? randomUUID(),
    company: "Example Company",
    jobTitle: options.title ?? "AI Engineer",
    jobDescription: record.jdRawText,
    applicationDate,
    source: "",
    applicationUrl: "",
    status,
    notes: "",
    submittedResume: {
      generationId: record.id,
      versionNumber: 2,
      savedAt: "2025-05-01T10:00:00.000Z",
      atsScore: options.atsScore ?? record.atsScore,
      format: options.format ?? "domestic",
      track: "core-ai",
      domain: record.domain,
      jobTitle: record.jobTitle,
      company: record.company,
      jobDescription: record.jdRawText,
      jdAnalysis: record.jdAnalysis,
      resumeContent: {
        summary: record.resolvedResume.summary,
        experience: options.title === "Product Manager"
          ? [{ ...record.resolvedResume.experience[0], title: "Product Manager" }]
          : record.resolvedResume.experience,
        education: [],
        skills: options.skill
          ? [{ category: "Engineering", items: options.skill }]
          : record.resolvedResume.skills,
        projects: [],
        certifications: [],
      },
    },
    events,
    createdAt: "2025-05-01T10:00:00.000Z",
    updatedAt: "2025-05-01T10:00:00.000Z",
  };
}

test("analytics separates recorded outcomes from calculated rates and groups role categories", () => {
  const applications = [
    application("Interview", "2025-06-10", [
      { status: "Applied", occurredAt: "2025-06-10T12:00:00.000Z" },
      { status: "Interview", occurredAt: "2025-06-20T12:00:00.000Z" },
    ], { title: "AI Engineer" }),
    application("Rejected", "2025-06-11", [
      { status: "Applied", occurredAt: "2025-06-11T12:00:00.000Z" },
      { status: "Rejected", occurredAt: "2025-06-28T12:00:00.000Z" },
    ], { title: "AI Engineer" }),
    application("Saved", "2025-06-12", [
      { status: "Saved", occurredAt: "2025-06-12T12:00:00.000Z" },
    ]),
    application("Offer", "2025-07-10", [
      { status: "Applied", occurredAt: "2025-07-10T12:00:00.000Z" },
      { status: "Offer", occurredAt: "2025-07-25T12:00:00.000Z" },
    ]),
  ];
  const analytics = calculateCareerAnalytics(applications, new Date("2025-07-30T12:00:00.000Z"));
  assert.equal(analytics.totalApplications, 4);
  assert.equal(analytics.submittedApplications, 3);
  assert.equal(analytics.responseCount, 3);
  assert.equal(analytics.interviewCount, 1);
  assert.equal(analytics.rejectionCount, 1);
  assert.equal(analytics.offers, 1);
  assert.equal(analytics.responseRate, 100);
  assert.equal(analytics.interviewRate, 33);
  assert.equal(analytics.rejectionRate, 33);
  assert.equal(analytics.statusDistribution.find((item) => item.status === "Saved")?.count, 1);
  assert.equal(analytics.roleCategories.find((item) => item.category === "AI & Machine Learning")?.count, 4);
  assert.equal(analytics.activity.find((item) => item.month === "2025-06")?.applications, 3);
  assert.equal(analytics.performance.find((item) => item.month === "2025-06")?.responseRate, 67);
  assert.match(analytics.metricsNote, /recorded outcomes/i);
});

test("recommendations cite user-specific resume evidence and report sample confidence", () => {
  const applications = [
    ...Array.from({ length: 4 }, (_, index) => application(
      "Interview",
      `2025-05-0${index + 1}`,
      [{ status: "Interview", occurredAt: `2025-05-1${index + 1}T12:00:00.000Z` }],
      { id: `interview-${index}`, skill: "Python", title: "Product Manager", atsScore: 90 }
    )),
    ...Array.from({ length: 4 }, (_, index) => application(
      "Rejected",
      `2025-05-0${index + 5}`,
      [{ status: "Rejected", occurredAt: `2025-05-2${index + 1}T12:00:00.000Z` }],
      { id: `rejected-${index}`, skill: "Python", title: "Product Manager", atsScore: 60 }
    )),
  ];
  const recommendations = calculateCareerAnalytics(
    applications,
    new Date("2025-06-01T12:00:00.000Z")
  ).recommendations;
  const skillRecommendation = recommendations.find((item) => item.category === "skill-evidence");
  assert.ok(skillRecommendation);
  assert.equal(skillRecommendation.confidence, "Moderate");
  assert.equal(skillRecommendation.sampleSize, 8);
  assert.match(skillRecommendation.evidence, /Python appears in 4\/4/);
  assert.match(skillRecommendation.caveat, /does not show that the skill caused/i);
  const atsRecommendation = recommendations.find((item) => item.category === "ats-alignment");
  assert.ok(atsRecommendation);
  assert.match(atsRecommendation.evidence, /averaged 90\.0 ATS points/);
  assert.match(atsRecommendation.caveat, /does not establish that ATS alignment caused/i);
  assert.ok(recommendations.every((item) => item.evidence.length > 0 && item.caveat.length > 0));
});

test("recommendations flag recurring JD terms missing from submitted versions without treating them as skills", () => {
  const applications = Array.from({ length: 2 }, (_, index) => {
    const item = application(
      "Applied",
      `2025-05-0${index + 1}`,
      [{ status: "Applied", occurredAt: `2025-05-0${index + 1}T12:00:00.000Z` }],
      { id: `jd-gap-${index}`, skill: "MLOps" }
    );
    return {
      ...item,
      jobDescription: "This position requires Python and cloud model deployment.",
      submittedResume: {
        ...item.submittedResume,
        jdAnalysis: {
          ...item.submittedResume.jdAnalysis,
          requiredSkills: ["Python"],
          preferredSkills: [],
          atsKeywords: ["Python"],
        },
      },
    };
  });
  const recommendations = calculateCareerAnalytics(
    applications,
    new Date("2025-06-01T12:00:00.000Z")
  ).recommendations;
  const missingEvidence = recommendations.find((item) => item.title === "Review a recurring job requirement");
  assert.ok(missingEvidence);
  assert.match(missingEvidence.evidence, /2 linked application descriptions/);
  assert.match(missingEvidence.recommendation, /do not add the term based on matching alone/i);
  assert.equal(missingEvidence.confidence, "Low");
});

test("career recommendations compare role categories using recorded interview outcomes", () => {
  const applications = [
    ...Array.from({ length: 3 }, (_, index) => application(
      "Interview",
      `2025-05-0${index + 1}`,
      [{ status: "Interview", occurredAt: `2025-05-1${index + 1}T12:00:00.000Z` }],
      { id: `ai-role-${index}`, title: "AI Engineer", skill: "Python" }
    )),
    ...Array.from({ length: 3 }, (_, index) => application(
      "Rejected",
      `2025-05-0${index + 4}`,
      [{ status: "Rejected", occurredAt: `2025-05-2${index + 1}T12:00:00.000Z` }],
      { id: `data-role-${index}`, title: "Data Analyst", skill: "Python" }
    )),
  ];
  const recommendations = calculateCareerAnalytics(
    applications,
    new Date("2025-06-01T12:00:00.000Z")
  ).recommendations;
  const categorySignal = recommendations.find((item) => item.category === "job-category");
  assert.ok(categorySignal);
  assert.match(categorySignal.evidence, /AI & Machine Learning/);
  assert.match(categorySignal.evidence, /Data & Analytics/);
  assert.match(categorySignal.caveat, /inferred from job titles/i);
});

test("career recommendations compare resume formats without claiming causation", () => {
  const applications = [
    ...Array.from({ length: 3 }, (_, index) => application(
      "Interview",
      `2025-05-0${index + 1}`,
      [{ status: "Interview", occurredAt: `2025-05-1${index + 1}T12:00:00.000Z` }],
      { id: `domestic-${index}`, format: "domestic" }
    )),
    ...Array.from({ length: 3 }, (_, index) => application(
      "Rejected",
      `2025-05-0${index + 4}`,
      [{ status: "Rejected", occurredAt: `2025-05-2${index + 1}T12:00:00.000Z` }],
      { id: `gulf-${index}`, format: "gulf" }
    )),
  ];
  const recommendations = calculateCareerAnalytics(
    applications,
    new Date("2025-06-01T12:00:00.000Z")
  ).recommendations;
  const formatSignal = recommendations.find((item) => item.category === "resume-pattern");
  assert.ok(formatSignal);
  assert.match(formatSignal.evidence, /domestic applications/);
  assert.match(formatSignal.evidence, /gulf applications/);
  assert.match(formatSignal.caveat, /correlation/i);
});

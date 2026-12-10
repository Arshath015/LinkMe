import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { buildResumeDocx } from "@/lib/docx/resumeDocx";
import { renderDocxBuffer } from "@/lib/docx/render";
import { extractTextFromUpload } from "@/lib/jd/parseUpload";
import {
  collectExperienceBulletsToRewrite,
  restructureExperienceBullets,
} from "@/lib/resume/experience-structure";
import { isExperienceBulletCoveredByProject } from "@/lib/resume/experience-bullets";
import { normalizeResolvedResumeSkills } from "@/lib/resume/skill-normalization";
import { reconcileResolvedProjects } from "@/lib/matching/select-content";
import type { JDAnalysis, ResolvedResume } from "@/lib/types";
import type { ProjectEntry } from "@/lib/knowledge-base/types";
import ts from "typescript";

async function renderResumePdf(resume: ResolvedResume): Promise<Buffer> {
  const root = path.join(process.cwd(), "src", "lib", "pdf");
  const templateDir = path.join(root, "templates");
  const temporaryDir = await mkdtemp(path.join(root, ".test-pdf-output-"));
  try {
    const transpile = async (filePath: string) => {
      const source = await readFile(filePath, "utf8");
      return ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText;
    };
    const fonts = await transpile(path.join(root, "fonts.ts"));
    const tokens = await transpile(path.join(root, "design-tokens.ts"));
    const source = await transpile(path.join(templateDir, "ResumeDocument.tsx"));
    const resumePath = path.join(temporaryDir, "resume.json");
    const pdfPath = path.join(temporaryDir, "resume.pdf");
    await Promise.all([
      writeFile(path.join(temporaryDir, "fonts.mjs"), fonts),
      writeFile(path.join(temporaryDir, "design-tokens.mjs"), tokens),
      writeFile(
        path.join(temporaryDir, "ResumeDocument.mjs"),
        source
          .replace('from "../fonts"', 'from "./fonts.mjs"')
          .replace('from "../design-tokens"', 'from "./design-tokens.mjs"')
      ),
      writeFile(resumePath, JSON.stringify(resume)),
      writeFile(
        path.join(temporaryDir, "render.mjs"),
        `import { readFile, writeFile } from "node:fs/promises";
import { renderToBuffer } from "@react-pdf/renderer";
import { ResumeDocument } from "./ResumeDocument.mjs";
const resume = JSON.parse(await readFile(process.argv[2], "utf8"));
const pdf = await renderToBuffer(ResumeDocument({ resume }));
await writeFile(process.argv[3], pdf);`
      ),
    ]);

    await promisify(execFile)(
      process.execPath,
      [path.join(temporaryDir, "render.mjs"), resumePath, pdfPath],
      { cwd: process.cwd() }
    );
    return await readFile(pdfPath);
  } finally {
    await rm(temporaryDir, { recursive: true, force: true });
  }
}

const STAMP_SIZE_SOURCE = "Own architecture, development, and delivery of four AI platforms end to end, from requirements to production, including AI/ML workload deployment, GPU workloads, automation and deployment on GCP, and model monitoring, working directly with clients on demos and rollout, handling customer inquiries, using container orchestration, Computer Vision, Google Cloud Platform (vision model, Drive API, image generation model) and CI/CD pipeline development (used for data engineering and data analysis over various projects) with PySpark, and handling databases with Supabase, Azure, AWS for SQL schema development, migration and management. Built ETL pipelines (Extra Transfer Load used in most of data handling projects). Used Frontend framework: React, Typescript, HTML, CSS, JS, Streamlit, Flask. As a Forward Deployed Engineer, I also worked directly facing client for discovering, identifying problems, understanding requirement, delivering insights and solution iterations, applying DevOps fundamentals such as CI/CD pipelines and version control to automate testing, deployment, and continuous monitoring of machine learning models in production, and performed data onboarding by creating automated ingestion pipelines to extract, transform, and load raw data from various sources into centralized cloud storage for model training, incorporating data quality checks throughout. Marketing Analytics to optimize lead automation and campaign performance, leveraging MCP to connect AI models with external tools, APIs, and data sources as explored in my work with LangChain and LangGraph.";
const STAMP_RAG_SOURCE = "Built and deployed a RAG-based root-cause-analysis service (Flask, Gunicorn) on Azure App Service, using Azure AI Search to retrieve over indexed incident documents and Azure OpenAI to generate answers grounded in evidence. Shipped through Azure DevOps CI/CD and debugged production issues with Log Stream and Kudu diagnostics.";
const STAMP_OS_SOURCE = "Built STAMP OS, an AI orchestration system for fashion catalog production. Benchmarked 6 generation models (including a custom Flux LoRA), built a routing engine that assigns each garment to the best performing model, and designed a quality scoring layer using CLIP similarity that auto-selects the best 3 to 5 variants, removing manual review in most cases.";
const STAMP_LEAD_OPS_SOURCE = "Developed Lead Ops AI, consolidating leads from 6 sources into one database with AI classification and team routing, cutting repetitive manual handling by 80%. Added a lead generation and sales outreach CRM module to find, research, and qualify thousands of leads: bulk imports, ICP filtering, AI research, personalized email drafting, email tracking, and automated follow-ups, taking each lead from discovery to research, outreach, engagement, and follow-up in one platform.";

const ALTOSSA_SOURCE = "Built an end-to-end Windows application (Python, PyQt) that converts one reference product photo into a precise 2D CAD line drawing and a lightweight 3D asset, cutting manual drafting effort by about 80%. Leveraging Google Cloud Platform - using its vision model, Drive API, image generation model, containers and container orchestration - for automation and deployment on GCP, and performing deployment of AI/ML workloads and monitoring of models, I also handled GPU workloads for training and monetized model tracking and API usage. I wrap trained models into reliable APIs and integrate them directly into user-facing applications to deliver real-time, scalable AI features, demonstrating Product Engineering. Created the training dataset from scratch: collected 3D renders of furniture models and wrote a Blender (Python) script that captures each model from 50 different camera angles, producing 1,000+ labeled image samples that tie each view to its clean line-art target, using CI/CD pipeline development for data.";

function evidence(source: string, start: string, end: string): string {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt);
  assert.ok(startAt >= 0 && endAt > startAt, `Could not locate evidence range: ${start}`);
  return source.slice(startAt, endAt + end.length);
}

function suggestion(
  id: string,
  factId: string,
  source: string,
  bullets: {
    text: string;
    start: string;
    end: string;
    additionalEvidence?: { start: string; end: string }[];
  }[]
) {
  return {
    id,
    factId,
    bullets: bullets.map(({ text, start, end, additionalEvidence = [] }) => ({
      factId,
      text,
      evidenceQuotes: [
        evidence(source, start, end),
        ...additionalEvidence.map((quote) => evidence(source, quote.start, quote.end)),
      ],
    })),
  };
}

function productionStyleResume(): ResolvedResume {
  return {
    format: "domestic",
    domain: "ai-engineer",
    name: "Candidate",
    tagline: "AI Engineer",
    location: "Bangalore, India",
    contact: { phone: "", email: "", linkedin: "", github: "", portfolio: "" },
    summary: "",
    experience: [
      {
        title: "AI Automation Engineer",
        company: "Stampsize",
        location: "Bangalore",
        dateRange: "Mar 2026 - Sep 2026",
        bullets: [
          STAMP_SIZE_SOURCE,
          STAMP_RAG_SOURCE,
          STAMP_OS_SOURCE,
          STAMP_LEAD_OPS_SOURCE,
        ],
        sourceExperienceId: "stamp-experience",
        sourceBulletIds: ["stamp-architecture", "stamp-rag", "stamp-os", "stamp-lead-ops"],
      },
      {
        title: "AI Engineer",
        company: "Altossa Projects LLP",
        location: "Hyderabad",
        dateRange: "May 2025 - Feb 2026",
        bullets: [ALTOSSA_SOURCE],
        sourceExperienceId: "altossa-experience",
        sourceBulletIds: ["altossa-product"],
      },
    ],
    education: [],
    skills: [{ category: "AI Engineering", items: "Python, PySpark, React, TypeScript, Flask, Azure, AWS, GCP" }],
    projects: [
      {
        name: "STAMP OS",
        stack: "Flux LoRA, CLIP",
        text: STAMP_OS_SOURCE,
        sourceProjectId: "stamp-os-project",
      },
      {
        name: "Lead Ops AI",
        stack: "AI classification, CRM",
        text: STAMP_LEAD_OPS_SOURCE,
        sourceProjectId: "lead-ops-project",
      },
    ],
    certifications: [],
    includePublications: false,
    includeLeadership: false,
  };
}

function productionStyleProjects(): ProjectEntry[] {
  return [
    {
      id: "stamp-os-project",
      name: "STAMP OS",
      stack: ["Flux LoRA", "CLIP"],
      tags: [],
      text: STAMP_OS_SOURCE,
      variants: [],
    },
    {
      id: "lead-ops-project",
      name: "Lead Ops AI",
      stack: ["AI classification", "CRM"],
      tags: [],
      text: STAMP_LEAD_OPS_SOURCE,
      variants: [],
    },
    {
      id: "accessibility-audit",
      name: "Accessibility Audit",
      stack: ["Playwright"],
      tags: [],
      text: "Audited keyboard navigation and screen-reader labels across a static portfolio site.",
      variants: [],
    },
    {
      id: "inventory-tool",
      name: "Inventory Reconciliation Tool",
      stack: ["Go", "PostgreSQL"],
      tags: [],
      text: "Built a stock reconciliation tool that flags count mismatches before weekly fulfillment.",
      variants: [],
    },
    {
      id: "partner-reporting",
      name: "Partner Reporting Toolkit",
      stack: ["SQL"],
      tags: [],
      text: "Created a weekly partner reporting workflow for finance operations.",
      variants: [],
    },
  ];
}

const EMPTY_JD: JDAnalysis = {
  jobTitle: "AI Engineer",
  company: "",
  location: "",
  isRemote: false,
  region: "domestic",
  responsibilities: [],
  requiredSkills: [],
  preferredSkills: [],
  atsKeywords: [],
  seniorityLevel: "",
  summary: "",
};

function productionStyleSuggestions(resume: ResolvedResume) {
  const sources = collectExperienceBulletsToRewrite(resume);
  const source = (experienceIndex: number, bulletIndex: number) =>
    sources.find((item) => item.experienceIndex === experienceIndex && item.bulletIndex === bulletIndex);
  const id = (experienceIndex: number, bulletIndex: number) =>
    source(experienceIndex, bulletIndex)?.id ?? "";
  const factId = (experienceIndex: number, bulletIndex: number) =>
    source(experienceIndex, bulletIndex)?.factId ?? "";

  return [
    suggestion(id(0, 0), factId(0, 0), STAMP_SIZE_SOURCE, [
      {
        text: "Owned architecture, development, and production delivery of four AI platforms, including AI/ML and GPU workload deployment on GCP and CI/CD automation for testing, deployment, and model monitoring.",
        start: "Own architecture",
        end: "model monitoring",
        additionalEvidence: [{ start: "applying DevOps fundamentals", end: "in production" }],
      },
      {
        text: "Partnered with clients as a Forward Deployed Engineer to identify problems, define requirements, run demos, support rollouts, handle customer inquiries, and iterate on solutions.",
        start: "working directly",
        end: "customer inquiries",
        additionalEvidence: [{ start: "As a Forward Deployed Engineer", end: "solution iterations" }],
      },
      {
        text: "Built ETL ingestion pipelines to load source data into centralized cloud storage for model training, with automated data-quality checks.",
        start: "performed data onboarding",
        end: "throughout",
        additionalEvidence: [{ start: "Built ETL pipelines", end: "data handling projects" }],
      },
      {
        text: "Applied PySpark to data engineering and data analysis across projects.",
        start: "CI/CD pipeline development",
        end: "with PySpark",
      },
      {
        text: "Managed SQL schemas, migrations, and databases across Supabase, Azure, and AWS.",
        start: "and handling databases",
        end: "management.",
      },
      {
        text: "Connected AI models to external tools, APIs, and data sources with MCP, LangChain, and LangGraph to support lead automation and campaign optimization.",
        start: "Marketing Analytics",
        end: "LangGraph.",
      },
    ]),
    suggestion(id(0, 1), factId(0, 1), STAMP_RAG_SOURCE, [
      {
        text: "Built and deployed a Flask/Gunicorn RAG service on Azure App Service, using Azure AI Search to retrieve incident documents and Azure OpenAI to generate evidence-grounded root-cause analyses.",
        start: "Built and deployed",
        end: "grounded in evidence.",
      },
      {
        text: "Shipped the service through Azure DevOps CI/CD and debugged production issues with Log Stream and Kudu diagnostics.",
        start: "Shipped through",
        end: "Kudu diagnostics.",
      },
    ]),
    suggestion(id(0, 2), factId(0, 2), STAMP_OS_SOURCE, [
      {
        text: "Benchmarked six generation models, including a custom Flux LoRA, for STAMP OS, an AI orchestration system for fashion catalog production.",
        start: "Benchmarked 6 generation models",
        end: "Flux LoRA",
        additionalEvidence: [{ start: "Built STAMP OS", end: "fashion catalog production." }],
      },
      {
        text: "Built a routing engine to assign each garment to the best-performing model and used CLIP similarity to select the best 3 to 5 variants, removing manual review in most cases.",
        start: "built a routing engine",
        end: "most cases",
      },
    ]),
    suggestion(id(0, 3), factId(0, 3), STAMP_LEAD_OPS_SOURCE, [
      {
        text: "Developed Lead Ops AI to consolidate leads from six sources, classify them with AI, and route them to teams, reducing manual handling by 80%.",
        start: "Developed Lead Ops AI",
        end: "80%.",
      },
      {
        text: "Built a sales-outreach CRM module with bulk imports, ICP filtering, AI research, personalized emails, tracking, and automated follow-ups, taking leads from discovery through engagement in one platform.",
        start: "Added a lead generation",
        end: "automated follow-ups",
        additionalEvidence: [{ start: "taking each lead", end: "one platform." }],
      },
    ]),
    suggestion(id(1, 0), factId(1, 0), ALTOSSA_SOURCE, [
      {
        text: "Built an end-to-end Windows application (Python, PyQt) that converts one reference product photo into a precise 2D CAD line drawing and a lightweight 3D asset, cutting manual drafting effort by about 80%.",
        start: "Built an end-to-end",
        end: "80%.",
      },
      {
        text: "Deployed vision and image-generation workflows on Google Cloud Platform, using Drive API, containers, and orchestration to automate model operations.",
        start: "Leveraging Google Cloud Platform",
        end: "deployment on GCP",
      },
      {
        text: "Managed AI/ML and GPU workloads for model training and monitoring, including monetized model tracking and API usage.",
        start: "performing deployment",
        end: "API usage",
      },
      {
        text: "Integrated trained models into user-facing applications through reliable APIs, enabling real-time AI features.",
        start: "I wrap trained models",
        end: "real-time, scalable AI features",
      },
      {
        text: "Wrote a Blender/Python script to capture furniture renders from 50 camera angles, producing 1,000+ labeled image-to-line-art samples; developed CI/CD pipelines for the data workflow.",
        start: "Created the training dataset",
        end: "clean line-art target",
        additionalEvidence: [{ start: "using CI/CD pipeline development", end: "for data." }],
      },
    ]),
  ];
}

test("restructures screenshot-style Stampsize and Altossa entries with source IDs and preserves attribution", async () => {
  const input = productionStyleResume();
  const suggestions = productionStyleSuggestions(input);
  const result = restructureExperienceBullets(input, suggestions);
  const stamp = result.resume.experience[0];
  const altossa = result.resume.experience[1];
  const finalResume = reconcileResolvedProjects(
    result.resume,
    productionStyleProjects(),
    EMPTY_JD
  );

  assert.deepEqual(result.rejectionCounts, {});
  assert.equal(result.restructuredCount, 5);
  assert.equal(result.fallbackCount, 0);
  assert.equal(result.unresolvedCount, 0);
  assert.ok(stamp.bullets.length > input.experience[0].bullets.length);
  assert.ok(altossa.bullets.length > 1);
  assert.equal(stamp.company, "Stampsize");
  assert.equal(stamp.dateRange, "Mar 2026 - Sep 2026");
  assert.equal(altossa.company, "Altossa Projects LLP");
  assert.equal(altossa.dateRange, "May 2025 - Feb 2026");
  assert.equal(stamp.sourceBulletIds?.filter((id) => id === "stamp-architecture").length, 6);
  assert.deepEqual(stamp.sourceBulletIds?.slice(-2), ["stamp-lead-ops", "stamp-lead-ops"]);
  assert.deepEqual(altossa.sourceBulletIds, Array(5).fill("altossa-product"));
  assert.ok([...stamp.bullets, ...altossa.bullets].every((bullet) => bullet.length <= 320));
  assert.ok(stamp.bullets.every((bullet) =>
    /^(Owned|Partnered|Built|Applied|Managed|Connected|Shipped|Benchmarked|Developed)\b/.test(bullet)
  ));
  assert.ok(altossa.bullets.every((bullet) =>
    /^(Built|Deployed|Managed|Integrated|Created|Developed|Wrote)\b/.test(bullet)
  ));
  assert.ok(!stamp.bullets.includes("Handling customer inquiries."));
  assert.ok(!stamp.bullets.includes("As a Forward Deployed Engineer."));
  assert.ok(!stamp.bullets.includes("Follow-up in one platform."));
  assert.ok(stamp.bullets.some((bullet) => /for STAMP OS/.test(bullet)));
  assert.ok(stamp.bullets.some((bullet) => /^Developed Lead Ops AI/.test(bullet)));
  assert.ok(finalResume.projects.some((project) => project.name === "Accessibility Audit"));
  assert.ok(!finalResume.projects.some((project) => /STAMP OS|Lead Ops AI/.test(project.name)));
  assert.ok(result.resume.experience.every((entry) =>
    entry.bullets.every((bullet) =>
      finalResume.projects.every((project) =>
        !isExperienceBulletCoveredByProject(
          bullet,
          [project.name, project.subtitle ?? "", project.text].filter(Boolean).join(" ")
        )
      )
    )
  ));
  assert.ok(altossa.bullets.some((bullet) => bullet.includes("1,000+")));

  const pdf = await renderResumePdf(finalResume);
  const pdfText = await extractTextFromUpload(
    new File([Uint8Array.from(pdf)], "resume.pdf", { type: "application/pdf" })
  );
  const docx = await renderDocxBuffer(buildResumeDocx(finalResume));
  const docxText = await extractTextFromUpload(
    new File([Uint8Array.from(docx)], "resume.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    })
  );

  for (const rendered of [pdfText, docxText]) {
    const normalized = rendered.replace(/\s+/g, " ");
    assert.match(normalized, /Stampsize/);
    assert.match(normalized, /Altossa Projects LLP/);
    assert.match(normalized, /Mar 2026 - Sep 2026/);
    assert.match(normalized, /May 2025 - Feb 2026/);
    assert.match(normalized, /1,000\+/);
    assert.match(normalized, /50 camera angles/);
    assert.match(normalized, /80%/);
    assert.match(normalized, /Accessibility Audit/);
    assert.equal((normalized.match(/\bSTAMP OS\b/g) ?? []).length, 1);
    assert.equal((normalized.match(/\bLead Ops AI\b/g) ?? []).length, 1);
    assert.match(normalized, /PyQt/);
    assert.match(normalized, /CI\/CD/);
    for (const bullet of [...stamp.bullets, ...altossa.bullets]) {
      assert.ok(normalized.includes(bullet), `Rendered output did not preserve the complete bullet: ${bullet}`);
    }
    assert.match(normalized, /Benchmarked six generation models/);
    assert.match(normalized, /Built a sales-outreach CRM module/);
    assert.match(normalized, /handle customer inquiries/);
    assert.doesNotMatch(normalized, /Handling customer inquiries\./);
    assert.doesNotMatch(normalized, /As a Forward Deployed Engineer\./);
    assert.doesNotMatch(normalized, /Follow-up in one platform\./);
    assert.doesNotMatch(normalized, /I wrap trained models/);
  }
});

test("keeps the original source intact when model output is fragmented, duplicated, unsupported, or ungrammatical", () => {
  const input = productionStyleResume();
  const sources = collectExperienceBulletsToRewrite(input);
  const source = sources[0];
  assert.ok(source);
  const isolatedInput = structuredClone(input);
  isolatedInput.experience = [{
    ...isolatedInput.experience[0],
    bullets: [STAMP_SIZE_SOURCE],
    sourceBulletIds: ["stamp-architecture"],
  }];
  isolatedInput.projects = [];

  const fragmentOutputs = [
    "Handling customer inquiries.",
    "As a Forward Deployed Engineer.",
    "Follow-up in one platform.",
    "Used React, TypeScript, Flask, and AWS.",
    "I built four AI platforms.",
    "Built four AI platforms and deploys them.",
    "Built four AI platforms and integrate them with APIs.",
    "Built four AI platforms. Improved model monitoring.",
  ];
  for (const text of fragmentOutputs) {
    const result = restructureExperienceBullets(isolatedInput, [{
      id: source.id,
      factId: source.factId,
      bullets: [{
        factId: source.factId,
        text,
        evidenceQuotes: [evidence(STAMP_SIZE_SOURCE, "Own architecture", "production")],
      }],
    }]);

    assert.equal(result.rejectionCounts["incomplete-or-unprofessional-bullet"], 1, text);
    assert.equal(result.fallbackCount, 1);
    assert.ok(result.unresolvedCount > 0);
    assert.equal(result.resume.experience[0].bullets.join(" "), STAMP_SIZE_SOURCE);
    assert.ok(result.resume.experience[0].sourceBulletIds?.every((id) => id === "stamp-architecture"));
    assert.equal(result.resume.experience[0].rewriteStatus, "preserved_original");
  }

  const fallbackWithProjectDuplicate = structuredClone(isolatedInput);
  fallbackWithProjectDuplicate.projects = [{
    ...input.projects[0],
    text: STAMP_SIZE_SOURCE,
  }];
  const preservedDuplicate = restructureExperienceBullets(fallbackWithProjectDuplicate, []);
  assert.equal(preservedDuplicate.resume.experience[0].bullets.join(" "), STAMP_SIZE_SOURCE);
  assert.deepEqual(preservedDuplicate.resume.projects, []);
  assert.equal(preservedDuplicate.resume.experience[0].rewriteStatus, "preserved_original");

  const unsupported = restructureExperienceBullets(isolatedInput, [{
    id: source.id,
    factId: source.factId,
    bullets: [{
      factId: source.factId,
      text: "Built four AI platforms with Kubernetes and achieved a 99% reduction in costs.",
      evidenceQuotes: [evidence(STAMP_SIZE_SOURCE, "Own architecture", "production")],
    }],
  }]);
  assert.equal(unsupported.rejectionCounts["unsupported-anchor"], 1);
  assert.equal(unsupported.resume.experience[0].bullets.join(" "), STAMP_SIZE_SOURCE);

  const ragResume = structuredClone(input);
  ragResume.experience = [{
    ...ragResume.experience[0],
    bullets: [STAMP_RAG_SOURCE],
    sourceBulletIds: ["stamp-rag"],
  }];
  ragResume.projects = [];
  const duplicateBullet = {
    text: "Built and deployed a RAG service on Azure App Service using Azure AI Search and Azure OpenAI.",
    evidenceQuotes: [evidence(STAMP_RAG_SOURCE, "Built and deployed", "grounded in evidence.")],
  };
  const duplicate = restructureExperienceBullets(ragResume, [{
    id: "experience-0-bullet-0",
    factId: "stamp-rag",
    bullets: [{
      ...duplicateBullet,
      factId: "stamp-rag",
    }, {
      ...structuredClone(duplicateBullet),
      factId: "stamp-rag",
    }],
  }]);
  assert.equal(duplicate.rejectionCounts["duplicate-accomplishment"], 1);
  assert.equal(duplicate.resume.experience[0].bullets[0], STAMP_RAG_SOURCE);
});

test("splits preserved multi-sentence fallback paragraphs and keeps exact words and provenance in PDF/DOCX", async () => {
  const sentences = Array.from({ length: 6 }, (_, index) => {
    const phase = index + 1;
    return [
      `Built phase ${phase} of the data workflow to validate incoming records, preserve source identifiers, and report exceptions to the review queue.`,
      "The process also stores a dated audit record, tracks approved corrections, and routes verified updates to the next processing step for review.",
    ].join(" ");
  });
  const source = sentences.join(" ");
  assert.ok(source.length > 420);
  assert.ok(source.split(/\s+/).length > 200);

  const input = productionStyleResume();
  input.experience = [{
    ...input.experience[0],
    bullets: [source],
    sourceBulletIds: ["synthetic-long-entry"],
  }];
  input.projects = [];

  const result = restructureExperienceBullets(input, []);
  const experience = result.resume.experience[0];
  assert.equal(experience.rewriteStatus, "preserved_original");
  assert.ok(experience.bullets.length > 1);
  assert.ok(experience.bullets.every((bullet) => bullet.length <= 420));
  assert.equal(experience.bullets.join(" "), source);
  assert.deepEqual(experience.sourceBulletIds, Array(experience.bullets.length).fill("synthetic-long-entry"));

  const pdf = await renderResumePdf(result.resume);
  const pdfText = await extractTextFromUpload(
    new File([Uint8Array.from(pdf)], "resume.pdf", { type: "application/pdf" })
  );
  const docx = await renderDocxBuffer(buildResumeDocx(result.resume));
  const docxText = await extractTextFromUpload(
    new File([Uint8Array.from(docx)], "resume.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    })
  );

  for (const rendered of [pdfText, docxText]) {
    const normalized = rendered.replace(/\s+/g, " ");
    for (const bullet of experience.bullets) {
      assert.ok(normalized.includes(bullet), `Rendered output did not preserve the complete sentence group: ${bullet}`);
    }
  }
});

test("renders merged skill categories and aliases once in PDF", async () => {
  const resume = productionStyleResume();
  resume.experience = [];
  resume.skills = [
    { category: "Agentic AI & LLM Systems", items: "REST APIs, LLMs, Python Programming, Computer Vision" },
    { category: "Agentic AI and LLM Systems", items: "REST API, Large Language Models, Python, computer vision" },
    { category: "Core Competencies", items: "REST API, Large Language Models, Python" },
  ];

  const pdf = await renderResumePdf(normalizeResolvedResumeSkills(resume));
  const pdfText = await extractTextFromUpload(
    new File([Uint8Array.from(pdf)], "resume.pdf", { type: "application/pdf" })
  );
  const normalized = pdfText.replace(/\s+/g, " ");
  assert.equal((normalized.match(/Agentic AI & LLM Systems/gi) ?? []).length, 1);
  assert.equal((normalized.match(/REST APIs/gi) ?? []).length, 1);
  assert.equal((normalized.match(/\bREST API\b/gi) ?? []).length, 0);
  assert.equal((normalized.match(/\bLLMs\b/gi) ?? []).length, 1);
  assert.equal((normalized.match(/Large Language Models/gi) ?? []).length, 0);
  assert.equal((normalized.match(/Python Programming/gi) ?? []).length, 1);
  assert.equal((normalized.match(/\bComputer Vision\b/gi) ?? []).length, 1);
  assert.doesNotMatch(normalized, /Core Competencies/i);
});

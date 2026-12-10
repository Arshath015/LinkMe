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
  restructureExperienceBullets,
  collectLongExperienceBullets,
} from "@/lib/resume/experience-structure";
import type { ResolvedResume } from "@/lib/types";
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
  source: string,
  bullets: { text: string; start: string; end: string }[]
) {
  return {
    id,
    bullets: bullets.map(({ text, start, end }) => ({
      text,
      evidenceQuote: evidence(source, start, end),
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
    skills: [],
    projects: [],
    certifications: [],
    includePublications: false,
    includeLeadership: false,
  };
}

function productionStyleSuggestions(resume: ResolvedResume) {
  const sources = collectLongExperienceBullets(resume);
  const id = (experienceIndex: number, bulletIndex: number) =>
    sources.find((source) => source.experienceIndex === experienceIndex && source.bulletIndex === bulletIndex)?.id ?? "";

  return [
    suggestion(id(0, 0), STAMP_SIZE_SOURCE, [
      {
        text: "Owned architecture, development, and delivery of four AI platforms end to end, from requirements to production.",
        start: "Own architecture",
        end: "production",
      },
      {
        text: "AI/ML workload deployment, GPU workloads, automation and deployment on GCP, and model monitoring.",
        start: "including AI/ML workload deployment",
        end: "model monitoring",
      },
      {
        text: "Worked directly with clients on demos and rollout, handling customer inquiries.",
        start: "working directly",
        end: "customer inquiries",
      },
      {
        text: "Container orchestration and Computer Vision with Google Cloud Platform: vision model, Drive API, and image generation model.",
        start: "using container orchestration",
        end: "image generation model)",
      },
      {
        text: "CI/CD pipeline development was used for data engineering and data analysis over various projects with PySpark.",
        start: "and CI/CD pipeline development",
        end: "with PySpark",
      },
      {
        text: "Handled databases with Supabase, Azure, and AWS for SQL schema development, migration, and management.",
        start: "and handling databases",
        end: "management.",
      },
      {
        text: "Built ETL pipelines (Extra Transfer Load) for data handling projects.",
        start: "Built ETL pipelines",
        end: "data handling projects",
      },
      {
        text: "Used frontend frameworks: React, Typescript, HTML, CSS, JS, Streamlit, and Flask.",
        start: "Used Frontend framework",
        end: "Flask.",
      },
      {
        text: "As a Forward Deployed Engineer, worked directly facing client for discovering, identifying problems, understanding requirement, delivering insights, and solution iterations.",
        start: "As a Forward Deployed Engineer",
        end: "solution iterations",
      },
      {
        text: "Applied DevOps fundamentals, CI/CD pipelines, and version control to automate testing, deployment, and continuous monitoring of machine learning models in production.",
        start: "applying DevOps fundamentals",
        end: "in production",
      },
      {
        text: "Performed data onboarding by creating automated ingestion pipelines to extract, transform, and load raw data into centralized cloud storage for model training, incorporating data quality checks.",
        start: "performed data onboarding",
        end: "throughout",
      },
      {
        text: "Marketing Analytics to optimize lead automation and campaign performance, leveraging MCP to connect AI models with external tools, APIs, and data sources as explored in my work with LangChain and LangGraph.",
        start: "Marketing Analytics",
        end: "LangGraph.",
      },
    ]),
    suggestion(id(0, 1), STAMP_RAG_SOURCE, [
      {
        text: "Built and deployed a RAG-based root-cause-analysis service (Flask, Gunicorn) on Azure App Service, using Azure AI Search to retrieve indexed incident documents.",
        start: "Built and deployed",
        end: "incident documents",
      },
      {
        text: "Azure OpenAI generated answers grounded in evidence; shipped through Azure DevOps CI/CD and debugged production issues with Log Stream and Kudu diagnostics.",
        start: "Azure OpenAI",
        end: "Kudu diagnostics.",
      },
    ]),
    suggestion(id(0, 2), STAMP_OS_SOURCE, [
      {
        text: "Built STAMP OS, an AI orchestration system for fashion catalog production, and benchmarked 6 generation models, including a custom Flux LoRA.",
        start: "Built STAMP OS",
        end: "Flux LoRA",
      },
      {
        text: "Built a routing engine that assigns each garment to the best performing model and designed a quality scoring layer using CLIP similarity to auto-select the best 3 to 5 variants, removing manual review.",
        start: "built a routing engine",
        end: "most cases",
      },
    ]),
    suggestion(id(0, 3), STAMP_LEAD_OPS_SOURCE, [
      {
        text: "Developed Lead Ops AI, consolidating leads from 6 sources into one database with AI classification and team routing, cutting repetitive manual handling by 80%.",
        start: "Developed Lead Ops AI",
        end: "80%.",
      },
      {
        text: "Added a lead generation and sales outreach CRM module to find, research, and qualify thousands of leads through bulk imports, ICP filtering, AI research, personalized email drafting, email tracking, and automated follow-ups.",
        start: "Added a lead generation",
        end: "automated follow-ups",
      },
    ]),
    suggestion(id(1, 0), ALTOSSA_SOURCE, [
      {
        text: "Built an end-to-end Windows application (Python, PyQt) that converts one reference product photo into a precise 2D CAD line drawing and a lightweight 3D asset, cutting manual drafting effort by about 80%.",
        start: "Built an end-to-end",
        end: "80%.",
      },
      {
        text: "Leveraged Google Cloud Platform, its vision model, Drive API, image generation model, containers, and container orchestration for automation and deployment on GCP.",
        start: "Leveraging Google Cloud Platform",
        end: "deployment on GCP",
      },
      {
        text: "Performed deployment of AI/ML workloads and monitoring of models; handled GPU workloads for training and monetized model tracking and API usage.",
        start: "performing deployment",
        end: "API usage",
      },
      {
        text: "Wrapped trained models into reliable APIs and integrated them directly into user-facing applications to deliver real-time, scalable AI features, demonstrating Product Engineering.",
        start: "I wrap trained models",
        end: "Product Engineering.",
      },
      {
        text: "Created the training dataset from scratch: collected 3D furniture renders and wrote a Blender (Python) script to capture each model from 50 camera angles, producing 1,000+ labeled image samples that tie each view to its clean line-art target, using CI/CD pipeline development for data.",
        start: "Created the training dataset",
        end: "for data.",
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
  assert.equal(stamp.sourceBulletIds?.filter((id) => id === "stamp-architecture").length, 12);
  assert.deepEqual(altossa.sourceBulletIds, Array(5).fill("altossa-product"));
  assert.ok([...stamp.bullets, ...altossa.bullets].every((bullet) => bullet.length <= 320));
  assert.ok(stamp.bullets.some((bullet) => bullet.includes("80%")));
  assert.ok(altossa.bullets.some((bullet) => bullet.includes("1,000+")));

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
    assert.match(normalized, /Stampsize/);
    assert.match(normalized, /Altossa Projects LLP/);
    assert.match(normalized, /Mar 2026 - Sep 2026/);
    assert.match(normalized, /May 2025 - Feb 2026/);
    assert.match(normalized, /1,000\+/);
    assert.match(normalized, /50 camera angles/);
    assert.match(normalized, /80%/);
    assert.match(normalized, /Computer Vision/);
    assert.match(normalized, /LangChain and LangGraph/);
    assert.match(normalized, /PyQt/);
    assert.match(normalized, /CI\/CD/);
  }
});

test("rejects unsupported, uncited, or overlong model restructuring and falls back without losing metrics", () => {
  const input = productionStyleResume();
  const sources = collectLongExperienceBullets(input);
  const source = sources[0];
  assert.ok(source);

  const result = restructureExperienceBullets(input, [{
    id: source.id,
    bullets: [
      {
        text: "Invented a 99% improvement using Kubernetes.",
        evidenceQuote: "Owned architecture, development, and delivery",
      },
      {
        text: "Another unsupported sentence.",
        evidenceQuote: "This quote is not in the source.",
      },
    ],
  }]);

  assert.ok(result.fallbackCount > 0);
  assert.ok(result.resume.experience[0].bullets.some((bullet) => bullet.includes("four AI platforms")));
  assert.ok(result.resume.experience[0].bullets.some((bullet) => bullet.includes("1,000+")) === false);
  assert.ok(result.resume.experience[1].bullets.some((bullet) => bullet.includes("1,000+")));
  assert.ok(result.resume.experience[0].bullets.every((bullet) => !bullet.includes("Kubernetes")));
});

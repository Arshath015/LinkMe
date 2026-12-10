# LinkMe

Your personal resume builder.

A multi-user AI resume and cover letter builder. People can create an account,
optionally import an existing resume, review their own structured Knowledge
Base, and generate tailored documents from a job description. Each account's
Knowledge Base, resume history, and generated files are stored separately.
My Resumes can delete an individual generation and its saved resume and
cover-letter files.

## How it works

- **Knowledge base** (`src/data/knowledge-base/*.json`): the original seed data
  for the reserved owner account only. New accounts start with an empty
  Knowledge Base, or import factual sections from their own PDF, DOCX, or TXT
  resume. Missing sections remain empty rather than being fabricated.
  Core AI and Creative AI are the initial resume types; each account can add
  named Knowledge Base types, starting empty or copying an existing type. The
  selected type is used consistently for JD analysis, ATS alignment, and
  generation. Personal information is shared across types, and an uploaded
  JPG/PNG profile photo is included in Abroad/Gulf PDF and DOCX exports.
- **Groq** (`src/lib/groq/client.ts`): server-only client that groups numbered
  `GROQ_API_KEY_n` keys by optional, non-secret organization buckets. A 429
  cools down that bucket for the affected model before trying another bucket
  or model family. Without an explicit mapping, all keys share one conservative
  fallback bucket. Organization-restricted or invalid keys are quarantined for
  24 hours in the usage snapshot, then rechecked. Model output is
  sanitized (typographic dashes/quotes normalized) before it touches any
  document. The usage panel saves Groq's latest request/token limit headers in
  persistent storage, migrates legacy snapshots, and displays the provider
  snapshot timestamp. Usage is not summed across keys because Groq limits are
  organization-wide.
- **Pipeline** (`src/lib/pipeline/generate.ts`): Generate first analyzes the
  JD against the selected account's visible Knowledge Base and shows ATS
  alignment. The model classifies each ATS-eligible keyword as have, partial, or
  not documented, with quoted evidence tied back to saved source records. Have and
  partial terms count as ATS-supported and are added to Key Skills automatically;
  they do not enter a manual evidence-review or placement step. Only terms with
  no supporting saved history remain in the missing-keyword confirmation flow.
  Candidate evidence is scanned in bounded 6,000-character batches. If a
  response omits or fails validation for a keyword, only unresolved keywords
  are retried, then retried individually; analysis fails explicitly rather than
  treating an incomplete scan as missing evidence. Groq token-limit rejections
  retry with smaller response budgets before analysis fails.
  "Not documented" means absent from the saved Knowledge Base, not proof about
  facts the candidate has not entered. The comparison uses visible career facts,
  not profile contact details, passport information, or photos; quoted matches
  must resolve to current server-side Knowledge Base records before inclusion.
  Analysis includes source labels and quoted evidence, plus separate matched,
  partial, and missing assessments for required/preferred skills, stated years of
  experience, education, and certifications. Responsibilities remain available as
  interview discussion, not ATS resume gaps. Hidden sections and
  custom sections not opted into resumes are excluded consistently from evidence,
  coverage, skill recovery, and generated output. For a generated resume, users can
  review eligible Knowledge Base records for missing keywords and explicitly add
  selected source content; approved source references remain attached to the saved
  resume for traceability. Schedule/availability conditions, communication channels,
  and generic communication, customer-handling, support, troubleshooting, and
  documentation duties are excluded from ATS alignment and never auto-added as
  resume skills. For legacy analyses without an AI evidence assessment,
  unresolved keywords with Knowledge Base evidence remain available in the
  separate review group.
  Education may support
  foundational concepts such as computer science
  fundamentals, but advanced tools such as PyTorch need direct skills,
  project, or experience evidence. Experience placements are mapped to
  existing projects per keyword and experience; project-to-employer links are
  maintained in the Knowledge Base Projects editor, and older records are
  linked only when their metadata explicitly names the employer. The mapped
  project evidence guides the factual rewrite. “Both experiences”
  is checked and mapped separately for each experience. Supported keywords
  in a mixed selection are saved while unsupported placements remain pending
  with the missing experience names shown. Confirmed claims retain their
  evidence, placement, and mapped project references in the persistent
  knowledge base. Resume Type selects an isolated Core AI or Creative AI
  knowledge base; Resume Format independently controls Domestic or Abroad/Gulf
  formatting. The Creative AI seed is based on the supplied creative-engineer
  resume of the owner account.
  Final generation restores JD-relevant supported skills omitted by model
  selection, then selects tailored content with code-level checks against
  knowledge-base evidence -> resolves to
  plain text -> renders PDF (`@react-pdf/renderer`,
  Carlito font, ligatures disabled to keep the PDF's text layer intact for
  ATS parsing) and DOCX (`docx`) for both the resume and cover letter ->
  deterministic ATS keyword score -> persist.
- **Persistence** (`src/lib/store/index.ts`): Vercel Blob when
  `BLOB_READ_WRITE_TOKEN` is set, otherwise a local `.data/` folder. Account
  profile photos and custom Knowledge Base definitions use the same
  account-scoped storage. Saved resumes keep a monotonically numbered current
  revision and immutable snapshots of prior records and available PDF/DOCX
  files. My Resumes can inspect, compare, restore, and download prior versions;
  restoring creates a new revision and retains the revision that was current.
  Knowledge Base updates likewise retain timestamped snapshots, while the
  existing one-step undo remains available. Resume edits only update their
  saved generation by default. The editor's unchecked-by-default synchronization
  option only updates uniquely mapped sources when the edited wording is
  already supported by saved Knowledge Base content; ambiguous, hidden, stale,
  or unsupported changes are left resume-only and reported.
- **Career Intelligence** (`src/lib/career-intelligence/`): the authenticated
  application tracker stores account-scoped JSON at
  `career-intelligence/applications.json`. Every application captures an
  immutable snapshot of the exact selected generation/version, including ATS
  score, resume format, job description, and career-relevant resume content.
  Status updates and dated assessment/interview/offer/rejection events are
  retained on a timeline. Analytics distinguish recorded counts from rates
  calculated over submitted applications. Rule-based recommendations compare
  recorded outcomes, linked resume content, JD terms, role categories, formats,
  and ATS scores; each includes sample size, confidence, and a correlation
  caveat. The module does not modify resumes or Knowledge Bases.
- **Auth** (`src/proxy.ts`): email/password accounts, scrypt password hashes,
  signed HTTP-only sessions, and per-account storage scopes. Existing global
  Knowledge Base and history paths remain assigned to the account matching
  `LEGACY_OWNER_EMAIL`; other accounts use isolated `users/<id>/` paths.

## Local development

```bash
npm install
npm run dev
```

Create `.env.local` (gitignored) with at least:

```
GROQ_API_KEY_1=...
GROQ_API_KEY_2=...
# Continue with GROQ_API_KEY_3, GROQ_API_KEY_4, and so on as needed
# Optional: map key-slot numbers to opaque, non-secret organization buckets
# GROQ_KEY_ORG_BUCKETS={"1":"org-a","2":"org-a","3":"org-b"}
GROQ_MODEL=llama-3.3-70b-versatile
GROQ_FALLBACK_MODEL=openai/gpt-oss-120b
AUTH_SECRET=<a long random secret>
LEGACY_OWNER_EMAIL=<email reserved for the existing Knowledge Base>
```

The current workspace runs in local-only mode: keep `BLOB_READ_WRITE_TOKEN`
and `LEGACY_OWNER_EMAIL` blank in `.env.local`. Account data, Knowledge Bases,
Groq usage, generated files, and history are stored under `.data/` locally
(gitignored) and do not sync to Vercel. Local accounts are separate from
accounts stored in Blob, and each local signup gets its own deletable account
scope. The legacy-owner mapping is only used when Blob storage is configured.
Resume import during signup is optional; the final step requires an explicit
button click to import or skip it.

See [the storage and live-migration handoff](docs/storage-and-live-migration.md)
before changing storage providers or redeploying.

## Environment variables (Vercel)

| Variable | Required | Purpose |
|---|---|---|
| `GROQ_API_KEY_n` (numbered from 1) | Yes | All non-empty numbered keys are loaded in numeric order; organization-restricted or invalid keys are skipped for 24 hours |
| `GROQ_KEY_ORG_BUCKETS` | No | Optional JSON object mapping key-slot numbers to non-secret organization bucket labels, e.g. `{"1":"org-a","2":"org-a","3":"org-b"}`. Without it, all keys share one conservative cooldown bucket |
| `GROQ_MODEL` | No (defaults to `llama-3.3-70b-versatile`) | Primary chat model |
| `GROQ_FALLBACK_MODEL` | No (defaults to `openai/gpt-oss-120b`) | Used if the primary model fails on every key |
| `BLOB_READ_WRITE_TOKEN` | Yes in production | Enable the Vercel Blob store integration in the project dashboard; it injects this automatically |
| `AUTH_SECRET` | Yes in production | Long random secret used to sign sessions; keep it stable between deployments |
| `LEGACY_OWNER_EMAIL` | Yes in production | Account that retains the existing shared Knowledge Base and history |

None of these are ever sent to the browser - they're only read in server
route handlers and `server-only`-marked modules.

## Deployment

Judges and visitors can use **Try the demo** on the sign-in page (fictional sample data).

1. Push to GitHub, import the repo in Vercel.
2. Add a private Blob store (Storage tab) so `BLOB_READ_WRITE_TOKEN` is set.
3. Add the environment variables above in Project Settings -> Environment Variables.
4. Deploy and sign up with `LEGACY_OWNER_EMAIL` before sharing the public URL.
5. After the owner account is established, users can sign up with their own email and password.

## Notes

- Personal seed data (`src/data/knowledge-base/`) and photos
  (`src/data/assets/`) are gitignored. A fresh clone gets fictional sample data
  from `src/data/knowledge-base-sample/`.
- Raw source documents under `knowledge-base/` are gitignored on purpose.
- Resume version history is exposed through the authenticated
  `/api/generation/[id]/versions` endpoints and version-selectable downloads.
  Knowledge Base history uses `/api/knowledge-base/versions`; the existing
  generation and Knowledge Base endpoints remain the current-record APIs.
- Career Intelligence uses authenticated `/api/career-intelligence/applications`
  and `/api/career-intelligence/applications/[id]` CRUD endpoints,
  `/api/career-intelligence/applications/[id]/events` for dated events,
  `/api/career-intelligence/resume-options` for immutable version choices, and
  `/api/career-intelligence/analytics` for calculated metrics and recommendations.
- Passwords are never stored in plaintext; signup requires at least 8
  characters. Email verification and password recovery are not configured, so
  set up an email provider before relying on account recovery for a public launch.

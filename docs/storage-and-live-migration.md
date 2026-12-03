# Storage modes and live-migration handoff

Last updated: 2026-11-20

This note records the current local-only setup and the work required before
moving LinkMe's persistent data to another provider for a future live release.

## Current state

- Vercel remains the hosting platform. This workspace change does not alter the
  Vercel project, its environment variables, or its deployment.
- Local development uses the filesystem adapter in `src/lib/store/index.ts`.
  The local `BLOB_READ_WRITE_TOKEN` and `LEGACY_OWNER_EMAIL` entries in
  `.env.local` are blank, so the adapter stores files beneath `.data/` and
  local signups receive private account scopes. The directory is gitignored.
- `.data/` is local to this machine and is not shared with Vercel or other
  developers. A local account must be created with Sign Up. Existing account
  records and resumes in Vercel Blob are not copied into `.data/`.
- The legacy-owner mapping is only applied when Blob storage is configured.
  Customized Knowledge Base data, personal information, history, photos, and
  generated files that exist only in Blob do not appear in local mode.
- The local account created under the old `.env.local` legacy-owner setting
  has been converted to its account-id scope. This leaves any root `legacy`
  workspace data untouched and private from the account. Its old session
  cookie is no longer valid; sign in again to issue a session for the new
  account scope. Its account-scoped Core AI Knowledge Base is initialized from
  the account name and email with no imported resume content; no legacy data
  was copied.
- Signup's resume import remains optional. Step four now requires an explicit
  button click; Enter cannot submit the form from that final step. The button
  labels distinguish importing a file from skipping the import.
- The existing Vercel production deployment still uses Vercel Blob. It was
  returning `403 Forbidden` after the Blob Simple Operations usage reached
  10,000/10,000 on the Hobby plan. Do not remove or blank the production token
  as a workaround: Vercel's serverless filesystem is not persistent.
- No credential values belong in this document, source control, or chat.

## Persistence map

`src/lib/store/index.ts` is the primary storage adapter. It selects Blob when
`BLOB_READ_WRITE_TOKEN` is non-empty and local files otherwise. In either mode,
the same logical paths and account scopes are used:

- Account JSON: `accounts/<email-hash>.json`, through `src/lib/accounts.ts`.
- Resume history: `history/index.json` and `history/<generation-id>.json`.
- Generated files: `files/<generation-id>/resume.pdf`,
  `resume.docx`, `cover-letter.pdf`, and `cover-letter.docx`.
- Knowledge Base data, custom definitions, profile photos, and other JSON/files
  use the generic scoped read/write helpers in `src/lib/store/index.ts`, called
  by `src/lib/knowledge-base/index.ts` and `src/lib/knowledge-base/personal.ts`.
- Groq usage snapshots use `groq/usage.json` through
  `src/lib/groq/usage.ts`. That module also contains direct Vercel Blob access
  for its production compare-and-swap writes; this path must be migrated too.

The `legacy` scope uses the root logical paths. Other accounts use
`users/<account-id>/...`. Preserve this separation in any replacement provider.

## Local development runbook

1. Keep `BLOB_READ_WRITE_TOKEN` and `LEGACY_OWNER_EMAIL` blank in the ignored
   `.env.local`.
2. Keep the local `AUTH_SECRET` set; do not copy it into this document.
3. Run `npm run dev -- --port 3002`.
4. Sign up a local account, then use the app. Its records persist in `.data/`.
5. Do not delete `.data/` to troubleshoot: it contains local account and
   generated-resume data.

## Future live-storage migration

The provider has not been selected. Supabase Postgres plus private Supabase
Storage is a candidate, not an approved implementation choice. Confirm the
provider, plan limits, expected costs, and backup/retention needs with the user
before changing persistence code.

When authorized:

1. Keep Vercel as the Next.js host. Design the new database and private file
   storage separately if the provider does not offer both.
2. Replace the storage implementation behind the existing helpers in
   `src/lib/store/index.ts`; preserve current account scoping and API request
   and response contracts.
3. Migrate the direct Blob read/conditional-write logic in
   `src/lib/groq/usage.ts` so local and production usage tracking share the
   chosen storage adapter.
4. Add schema migrations and indexes for account records, Knowledge Bases,
   generation records, and history as appropriate. Enforce server-side tenant
   isolation; never expose service credentials to the browser.
5. Plan a one-time migration for existing Blob data after Blob access is
   restored, or document that existing accounts must start fresh. The export
   must include account JSON, scoped Knowledge Bases and personal data,
   history indexes and records, generated PDFs/DOCX, photos, custom sections,
   and Groq usage snapshots.
6. Make migration idempotent and verify counts/checksums before switching
   production. Keep the old Blob data intact until the new provider is
   validated and a rollback/backup is confirmed.
7. Configure provider credentials separately in local `.env.local` and Vercel
   Project Settings. Never commit or print secret values.
8. Test sign-up/login, account isolation, Knowledge Base CRUD/import/photo
   upload, resume generation/editing, PDF/DOCX downloads, history, account
   deletion, and Groq usage read/write in local and Vercel preview.
9. Deploy only after validation. Confirm the live app is using the new provider
   before removing its Blob dependency or changing Blob settings.

The Hobby Blob quota incident is not solved by this local fallback. When the
project returns to live use, either complete this migration or intentionally
restore Blob access and its quota before deploying.

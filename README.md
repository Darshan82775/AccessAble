<div align="center">
  <img src="./public/favicon.svg" alt="AccessAble Logo" width="88" height="88" />
  <h1>AccessAble</h1>
  <p><strong>Understand Accessibility. Repair with Confidence.</strong></p>
  <p>
    An AI-assisted, human-in-the-loop web accessibility evaluation, remediation, and verification platform powered by
    <strong>Playwright</strong>, <strong>axe-core</strong>, <strong>Google Gemini</strong>, <strong>Supabase</strong>, and <strong>GitHub Apps</strong>.
  </p>

  <p>
    <a href="https://accessable-app.vercel.app/">
      <img src="https://img.shields.io/badge/Live%20App-accessable--app.vercel.app-6366F1?style=for-the-badge&logo=vercel&logoColor=FFFFFF" alt="Live Application" />
    </a>
    <img src="https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=000000" alt="React 18" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=FFFFFF" alt="TypeScript 5.7" />
    <img src="https://img.shields.io/badge/Express-4-111827?style=for-the-badge&logo=express&logoColor=FFFFFF" alt="Express 4" />
    <img src="https://img.shields.io/badge/Playwright-Chromium-2EAD33?style=for-the-badge&logo=playwright&logoColor=FFFFFF" alt="Playwright Chromium" />
    <img src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-3FCF8E?style=for-the-badge&logo=supabase&logoColor=000000" alt="Supabase" />
    <img src="https://img.shields.io/badge/Gemini-Structured%20AI-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=FFFFFF" alt="Google Gemini" />
  </p>

  <p>
    <a href="https://accessable-app.vercel.app/">Live App</a> ·
    <a href="#three-assessment-input-methods">Assessment Methods</a> ·
    <a href="#system-architecture">Architecture</a> ·
    <a href="#local-development-setup">Local Setup</a> ·
    <a href="#github-app-integration">GitHub App</a> ·
    <a href="#known-limitations">Limitations</a>
  </p>
</div>

---

## 1. Project Introduction

**AccessAble** is a full-stack web accessibility auditing, AI-assisted remediation, and post-repair verification platform built around deterministic evidence and explicit developer control.

Automated accessibility checkers commonly stop at outputting long lists of unprioritized rule violations. Meanwhile, naive AI "auto-fix" tools risk hallucinating markup changes, breaking builds, or claiming fixes that were never tested in a real browser. AccessAble bridges that gap by pairing **deterministic browser analysis (`Playwright + axe-core`)** with **executable UI interaction contracts**, **computed screen-reader tree inspection**, **evidence-grounded Gemini AI explanations and diffs**, **mandatory human approval**, **isolated 6-layer post-repair verification**, and **verification-gated GitHub Pull Requests**.

---

## 2. Live Application

- **Production Web App:** [https://accessable-app.vercel.app/](https://accessable-app.vercel.app/)
- **Methodology Reference:** [https://accessable-app.vercel.app/research](https://accessable-app.vercel.app/research)
- **Workspace Routes:** Sign in at `/signin` (or `/signup`) to access the workspace under `/app/overview`, `/app/assessments/new`, `/app/projects`, `/app/issues`, `/app/ai-insights`, `/app/screen-reader-lab`, `/app/repairs`, `/app/verification`, `/app/reports`, `/app/github`, and `/app/settings`.

---

## 3. Product Screenshots

Genuine product screenshots have not been captured and committed to the repository yet. To avoid misleading or fabricated visuals, placeholder images are intentionally omitted here.

A dedicated capture directory and checklist have been initialized at [`docs/screenshots/`](./docs/screenshots/README.md). Once captured from the running application, screenshots should be placed in `docs/screenshots/` for the following views:

- **Landing page** (`/`) — `docs/screenshots/landing-page.png`
- **New Assessment page** (`/app/assessments/new`) — `docs/screenshots/new-assessment.png`
- **Assessment results / Overview** (`/app/overview`) — `docs/screenshots/assessment-results.png`
- **Issue Explorer** (`/app/issues`) — `docs/screenshots/issue-explorer.png`
- **AI Insights** (`/app/ai-insights`) — `docs/screenshots/ai-insights.png`
- **Repair Workspace** (`/app/repairs`) — `docs/screenshots/repair-workspace.png`
- **Verification Centre** (`/app/verification`) — `docs/screenshots/verification-centre.png`
- **GitHub Connections** (`/app/github`) — `docs/screenshots/github-connections.png`

---

## 4. Why AccessAble?

| Problem in Standard Workflows | Typical Scanner / Auto-Fix Tool | AccessAble Approach |
| --- | --- | --- |
| **Overwhelming rule dumps** | Flat list of raw errors | Deterministic priority scoring combining severity, rule criticality, task-blocking impact, and frequency |
| **Interactive widgets missed** | Static HTML / initial DOM only | Executable **Playwright interaction contracts** test modals, menus, disclosures, live regions, and forms |
| **Opaque AI claims** | Blends AI guesses with verified facts | Strictly separates deterministic `axe-core`/Playwright evidence from probabilistic Gemini insights & diffs |
| **Unsafe code mutations** | Direct commits or unverified patches | Patches start `PENDING`, require human **Approve / Reject / Revision**, and run in an isolated workspace |
| **Unverified Pull Requests** | Opens PRs without regression testing | Pull Request creation is gated on developer approval **and** a `fixed_and_verified` 6-layer run |
| **Missing audit history** | One-off exports | Longitudinal project grouping, scan-to-scan comparisons, and exportable PDF, JSON, and CSV reports |

---

## 5. Core Features

- **Multi-Source Assessments**: Audit live public URLs, uploaded `.zip` project archives, or connected GitHub repositories and branches. Repeat assessments against the same target reuse the parent project to preserve scan history.
- **Playwright + `axe-core` Engine**: Runs headless Chromium across `2.1-AA`, `2.2-AA`, and `2.2-AAA` rule tags with SSRF filtering, `domcontentloaded` + bounded SPA hydration stabilization, and source-file line mapping for archive/repo scans.
- **Deterministic Priority Scoring**: Ranks findings in `server/src/lib/prioritisation.ts` using severity, critical-task impact (`blocksCriticalTask`), finding confidence, and occurrence frequency.
- **Executable Interaction Contracts**: Runs behavioral Playwright checks for `modal_dialog`, `dropdown_menu`, `expandable_section`, `dynamic_status_message`, and `dynamic_form`, marking absent widgets honestly as `inconclusive`.
- **Screen Reader Intelligence Lab**: Extracts Playwright-computed landmarks, heading hierarchy, focus order, live regions, and accessible tree snapshots while pairing them with an explicit manual assistive-technology testing guide.
- **Evidence-Grounded Gemini Insights & Repair Diffs**: Uses server-side Google Gemini structured JSON synthesis to explain barriers, affected user groups, and caveats, and to draft unified diffs when source files are available.
- **Human-in-the-Loop Repair Approval**: Every candidate patch begins in `PENDING` status and requires an explicit developer **Approve**, **Reject**, or **Request Revision** action persisted in `repair_decisions`.
- **6-Layer Isolated Verification Centre**: Re-builds and re-audits approved patches inside an isolated temporary directory (`project_build`, `axe_core`, `interaction_contracts`, `keyboard_navigation`, `semantic_screen_reader`, `functional_regression`), reporting `fixed_and_verified`, `partially_fixed`, `unresolved`, `verification_failed`, `regression_detected`, or `inconclusive`.
- **Reports, Comparisons & Permanent Deletion**: Compares baseline vs. current scans (`resolved`, `persistent`, `newlyIntroduced`), exports 10-section A4 **PDF**, **JSON**, and **CSV** reports, supports project renaming, and performs clean Storage-first deletion with exact name confirmation.

---

## 6. Three Assessment Input Methods

| Input Method | Supported Targets & Checks | Capabilities & Limits |
| --- | --- | --- |
| **Website URL Assessment** | Public `http://` and `https://` URLs validated against SSRF rules (blocks loopback, private/CGNAT/link-local IPs, `.local`, embedded credentials). | Executes full Chromium rendering, `axe-core` audit, Screen Reader Snapshot, and Interaction Contracts. **Assessment-only:** because source code is unavailable, repair diff generation and GitHub PR workflows do not apply. |
| **Source Folder / Archive Assessment** | Upload client-side project archive (`MAX_ARCHIVE_FILES = 2000`, `MAX_UNCOMPRESSED_BYTES = 150 MB`, max upload `50 MB`). | Maps violations back to source files/lines, supports Gemini repair proposals, and runs 6-layer isolated verification on approved patches. **Limitation:** upload validation accepts `.zip`, `.tar.gz`, and `.tgz`, but automated extraction & scanning currently execute for **`.zip`** files only (`.tar.gz`/`.tgz` remain queued); projects without pre-built `dist/`/`build/` assets must have build scripts runnable without `npm install` on the API server. |
| **GitHub Repository Assessment** | Connected repositories (`owner/repo`) and selected branches authorized through the user's GitHub App installation. | Downloads branch zipball into private Supabase Storage, extracts safely (stripping `.git/`, `.env*`, `.npmrc`, `.yarnrc*`), maps issues to source files, supports AI repair diffs, runs isolated verification, and opens PRs on dedicated `accessable/fix-...` branches. **Safety boundary:** never commits or pushes directly to protected or base branches, and blocks PR creation unless approved and `fixed_and_verified`. |

---

## 7. How AccessAble Works

1. **Authenticate & Connect**: Sign in via Supabase Auth. Optionally install and authorize the AccessAble GitHub App on `/app/github`.
2. **Launch an Assessment**: Choose **Website URL**, **Upload Source** (`.zip`), or **GitHub Repo** in `/app/assessments/new`, select WCAG target level (`2.1-AA`, `2.2-AA`, or `2.2-AAA`), viewport coverage (`desktop`, `mobile`, `both`), and snapshot options.
3. **Inspect Evidence**: Review ranked violations in **Issue Explorer**, computed DOM tree semantics in **Screen Reader Lab**, and plain-language Gemini barrier notes in **AI Insights**.
4. **Propose & Review Repairs**: For archive or GitHub assessments, generate a candidate patch in **Repair Workspace** (`PENDING`), inspect the unified diff, side effects, and verification plan, and click **Approve**, **Reject**, or **Request Revision**.
5. **Verify & Ship Safely**: Execute the 6-layer pipeline in **Verification Centre**. Once outcome equals `fixed_and_verified`, open a Pull Request on a dedicated repair branch or export PDF/JSON/CSV audit reports in **Reports & History**.

---

## 8. Nine-Stage Assessment Pipeline

```text
DETECT ──▶ UNDERSTAND ──▶ TEST ──▶ PRIORITISE ──▶ PROPOSE ──▶ REVIEW ──▶ REPAIR ──▶ VERIFY ──▶ REPORT
```

| Stage | Purpose | Backing Module(s) |
| --- | --- | --- |
| **1. DETECT** | Load target in headless Chromium and run `axe-core` WCAG rules | `accessibilityScanner.ts`, `archiveAssessmentRunner.ts`, `githubAssessmentRunner.ts` |
| **2. UNDERSTAND** | Capture computed accessibility tree + synthesize grounded AI barrier insights | `accessibilityScanner.ts`, `geminiInsightsService.ts`, `persistInsights.ts` |
| **3. TEST** | Replay behavioral keyboard, focus, and live-region interaction contracts | `interactionContractRunner.ts`, `persistContracts.ts` |
| **4. PRIORITISE** | Compute deterministic priority scores and task-blocking indicators | `prioritisation.ts` |
| **5. PROPOSE** | Generate unified source-code diffs (`PENDING`) with caveats and plans | `geminiRepairService.ts`, `routes/repairs.ts` |
| **6. REVIEW** | Enforce human decision (`APPROVED`, `REJECTED`, `REVISION_REQUESTED`) | `routes/repairs.ts` (`repair_decisions`) |
| **7. REPAIR** | Write approved patch only inside isolated workspace or dedicated branch | `verificationRunner.ts`, `githubApp.ts` |
| **8. VERIFY** | Re-run isolated build, `axe-core`, contracts, keyboard, semantics & regression checks | `verificationRunner.ts`, `routes/verification.ts` |
| **9. REPORT** | Export A4 PDF / JSON / CSV audit reports, compare runs, or open gated PR | `pdfReportService.ts`, `routes/reports.ts`, `routes/repairs.ts` |

---

## 9. System Architecture

```mermaid
flowchart TB
  subgraph Client["Frontend (Vercel SPA)"]
    FE["React 18 + Vite 6 + TypeScript\nTailwind CSS 4 + Radix UI"]
  end

  subgraph Backend["Backend (Docker / Render)"]
    API["Express 4 API Gateway\n(JWT Auth + Zod + Helmet + CORS)"]
    SSRF["SSRF & URL Validator\n(DNS + Private IP Guard)"]
    PW["Playwright + Chromium Worker\n(axe-core + Contracts + PDF Renderer)"]
    SANDBOX["Isolated Temp Workspace\n(Zip-Slip Guard + Sanitized Build Env)"]
  end

  subgraph Data["Supabase Platform"]
    AUTH["Supabase Auth (JWT)"]
    PG["PostgreSQL + Row Level Security"]
    ST["Private Storage\n(project-archives, reports)"]
  end

  subgraph External["External Services (Server-Side Only)"]
    GEMINI["Google Gemini REST API\n(Structured JSON Insights & Diffs)"]
    GITHUB["GitHub App & REST API\n(RS256 JWT, OAuth, Webhooks, PRs)"]
  end

  FE -->|"Sign-in / Session"| AUTH
  FE -->|"REST + Bearer JWT"| API
  API -->|"Verify JWT"| AUTH
  API --> SSRF
  API --> PW
  API --> SANDBOX
  SANDBOX --> PW
  API -->|"Service Role Queries"| PG
  API -->|"Upload / Download Archives"| ST
  API -->|"Structured Prompts"| GEMINI
  API -->|"App JWT + Encrypted Token Cache"| GITHUB
```

**Data & Security Flow:**
- All client requests pass through `src/services/apiClient.ts` using Supabase Bearer JWTs; zero AI keys, GitHub secrets, or Supabase service-role credentials ever reach the Vite bundle.
- Long-running scans execute asynchronously after `POST /api/v1/assessments` returns `201`, serialized via `withAuditBrowserLock` so headless Chromium fits safely inside 512 MB RAM containers.

---

## 10. Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 18, TypeScript (~5.7), Vite 6, Tailwind CSS 4, React Router 7, Radix UI (`dialog`, `dropdown-menu`, `select`, `slot`, `switch`, `tabs`, `tooltip`), Framer Motion 12, Lucide React, `@supabase/supabase-js` |
| **Backend API** | Node.js 22+ (`--experimental-strip-types`), Express 4, Zod, Helmet, CORS, Multer, `fflate`, `dotenv` |
| **Browser Engine** | Playwright (`^1.65.2`), `@axe-core/playwright` (`^4.14.1`), Chromium / `chrome-headless-shell` |
| **Database & Storage** | Supabase PostgreSQL (Row Level Security + RPC functions), Supabase Auth, Private Supabase Storage (`project-archives`, `reports`) |
| **AI & Source Control** | Google Gemini REST API (`gemini-3.5-flash` primary with fallback to `gemini-3-flash-preview`, `gemini-3.5-flash-lite`, and `gemini-flash-lite-latest`), GitHub App (`RS256` JWT, AES-256-GCM token cache, HMAC-SHA256 webhook verification) |

---

## 11. Project Directory Structure

```text
AccesAble/
├── docs/
│   ├── ARCHITECTURE.md                     # Frontend & system architecture notes
│   └── screenshots/
│       └── README.md                       # Recommended live screenshot capture guide
├── public/
│   ├── apple-touch-icon.png                # 180x180 touch icon
│   ├── favicon.ico                         # Multi-resolution ICO (16/32/48)
│   ├── favicon.svg                         # Standalone orbital A brand mark
│   └── favicon-{16x16,32x32,48x48}.png     # Raster browser favicons
├── server/
│   ├── Dockerfile                          # Node 22 Bookworm Slim + Chromium + OS deps
│   ├── package.json                        # Backend dependencies & scripts
│   ├── tsconfig.json
│   ├── .env.example
│   ├── scripts/
│   │   └── install-playwright.mjs          # Installs Chromium into .playwright-browsers
│   ├── src/
│   │   ├── config/env.ts                   # Zod-validated server env & CORS/URL helpers
│   │   ├── lib/
│   │   │   ├── archiveSandbox.ts           # Zip-slip guard, sanitized env, ephemeral static server
│   │   │   ├── deletionService.ts          # Storage-first cleanup + transactional DB deletion
│   │   │   ├── geminiClient.ts             # Structured JSON caller with model fallback chain
│   │   │   ├── githubApp.ts                # RS256 JWT, AES-256-GCM token cache, GitHub REST/PRs
│   │   │   ├── persistContracts.ts         # Persists interaction_test_runs
│   │   │   ├── persistInsights.ts          # Persists batched ai_insights
│   │   │   ├── prioritisation.ts           # Deterministic priority score calculation
│   │   │   ├── projectIdentity.ts          # Canonical URL, archive & GitHub project reuse
│   │   │   ├── ssrf.ts                     # Scheme, hostname, DNS & private-IP guardrails
│   │   │   └── supabase.ts                 # Service-role & auth client helpers
│   │   ├── middleware/
│   │   │   ├── auth.ts                     # Supabase JWT verification
│   │   │   └── errorHandler.ts             # Normalized JSON HTTP error handler
│   │   ├── routes/
│   │   │   ├── assessments.ts              # URL, archive upload, GitHub & DELETE endpoints
│   │   │   ├── github.ts                   # Authorize, callback, setup, sync, repos, branches, webhook
│   │   │   ├── health.ts                   # Live DB, Auth, Storage, Playwright, Gemini & GitHub probes
│   │   │   ├── issues.ts                   # Issues, insights, AI explain, screen reader & contracts
│   │   │   ├── overview.ts                 # Workspace metrics & activity summary
│   │   │   ├── projects.ts                 # Project list/detail, rename (PATCH), delete (DELETE)
│   │   │   ├── repairs.ts                  # Proposal generation, approve/reject/revision & PR creation
│   │   │   ├── reports.ts                  # Baseline/current comparison & PDF / JSON / CSV exports
│   │   │   └── verification.ts             # Verification execution & run history
│   │   ├── services/
│   │   │   ├── geminiInsightsService.ts    # Evidence-grounded WCAG barrier explanation
│   │   │   ├── geminiRepairService.ts      # Candidate code diff synthesis
│   │   │   └── pdfReportService.ts         # 10-section HTML-to-PDF A4 audit report generator
│   │   ├── workers/
│   │   │   ├── accessibilityScanner.ts     # Chromium lifecycle, navigation readiness, axe-core & tree capture
│   │   │   ├── archiveAssessmentRunner.ts  # ZIP extraction, build & scan runner
│   │   │   ├── assessmentRunner.ts         # URL assessment orchestrator
│   │   │   ├── githubAssessmentRunner.ts   # Branch zipball snapshot + archive runner
│   │   │   ├── interactionContractRunner.ts# 5 executable dynamic widget contracts
│   │   │   ├── playwrightEnv.ts            # Local .playwright-browsers path bootstrap
│   │   │   └── verificationRunner.ts       # 6-layer isolated post-repair verification
│   │   ├── app.ts                          # Express app factory
│   │   └── index.ts                        # HTTP server entrypoint
│   └── test/                               # 9 Node test suites (*.test.ts)
├── src/
│   ├── components/                         # AccessAbleLogo, landing sections, AppShell, project menus, Radix UI
│   ├── config/                             # Typed client env, navigation registry, WCAG taxonomy
│   ├── hooks/                              # Resource loading, media query, document title, toasts
│   ├── lib/                                # Supabase client, input validation, utilities
│   ├── pages/
│   │   ├── app/                            # 11 authenticated workspace pages + NotFoundPage
│   │   ├── LandingPage.tsx
│   │   ├── ResearchMethodologyPage.tsx
│   │   ├── SignInPage.tsx
│   │   └── SignUpPage.tsx
│   ├── services/                           # Typed API service modules
│   ├── state/                              # AuthContext & AppStateContext
│   └── types/                              # Shared TypeScript interfaces
├── supabase/migrations/
│   ├── 001_initial_schema.sql
│   ├── 002_storage_buckets.sql
│   ├── 003_project_identity_and_dedup.sql
│   ├── 004_transactional_deletion.sql
│   └── 005_github_app_integration.sql
├── .env.example
├── index.html
├── package.json
├── vercel.json
└── vite.config.ts
```

---

## 12. Local Development Setup

### Prerequisites

- **Node.js `v22.13+`** (tested with native `--experimental-strip-types`) and **npm**
- **Chromium / Chrome / Edge** (Playwright automatically installs Chromium into `server/.playwright-browsers` during `npm --prefix server install` via `postinstall`)
- A **Supabase** project (Database, Auth, and Storage)
- A **Google Gemini API key** *(required for AI barrier insights & repair diff proposals)*
- *(Optional)* A **GitHub App** *(required only for GitHub repository scans and PR creation)*

### Step 1: Clone & Install Dependencies

```powershell
git clone https://github.com/Darshan82775/AccessAble.git
cd AccessAble
npm install
npm --prefix server install
```

*(If Chromium is not downloaded or you want to reinstall it explicitly, run `npm --prefix server run playwright:install`.)*

---

## 13. Environment Variables Configuration

> **Security Rule:** Never commit `.env` or `.env.local` files, and never copy API keys, service-role keys, client secrets, or RSA private keys into frontend environment variables.

### Frontend Environment (`.env.local` locally / Vercel Project Settings in production)

Copy `.env.example` to `.env.local` in the repository root:

```powershell
Copy-Item .env.example .env.local
```

| Variable | Required | Where Configured | Purpose |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | **Yes** | `.env.local` / Vercel | Express API base URL (`http://localhost:4000` locally, or your Render service URL in production) |
| `VITE_SUPABASE_URL` | **Yes** | `.env.local` / Vercel | Supabase project origin URL |
| `VITE_SUPABASE_ANON_KEY` | **Yes** | `.env.local` / Vercel | Supabase public anonymous / publishable key |

### Backend Environment (`server/.env` locally / Render Environment in production)

Copy `server/.env.example` to `server/.env`:

```powershell
Copy-Item server\.env.example server\.env
```

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | Optional | `4000` | Express server listen port |
| `CORS_ORIGIN` / `CORS_ORIGINS` | Recommended | Localhost Vite ports (`5173..5179`) | Comma-separated allowed browser origins (must include your Vercel origin in production; wildcards `*` are rejected) |
| `SUPABASE_URL` | **Yes** | `""` | Supabase project root URL |
| `SUPABASE_ANON_KEY` | Recommended | `""` | Supabase anonymous key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes** | `""` | Server-side Supabase service-role key for database and Storage orchestration |
| `GEMINI_API_KEY` | For AI features | `""` | Server-side Google Gemini API key |
| `GEMINI_MODEL` | Optional | — | Optional model name prepended ahead of the candidate fallback list |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` | Optional | Auto-resolved | Explicit path to Chrome/Chromium binary if not using bundled `server/.playwright-browsers` or `/ms-playwright` |
| `PLAYWRIGHT_LAUNCH_TIMEOUT_MS` | Optional | `25000` | Maximum ms allowed to launch headless Chromium |
| `PLAYWRIGHT_NAVIGATION_TIMEOUT_MS` | Optional | `25000` | Maximum ms allowed for `page.goto(..., { waitUntil: 'domcontentloaded' })` |
| `PLAYWRIGHT_SCAN_TIMEOUT_MS` | Optional | `60000` | Overall bounded timeout across an entire Playwright scan |
| `GITHUB_APP_ID` | For GitHub App | `""` | Numeric GitHub App ID |
| `GITHUB_APP_SLUG` | For GitHub App | `""` | GitHub App URL slug (e.g. `access-able`) |
| `GITHUB_CLIENT_ID` | For GitHub App | `""` | GitHub App OAuth Client ID |
| `GITHUB_CLIENT_SECRET` | For GitHub App | `""` | GitHub App OAuth Client Secret |
| `GITHUB_PRIVATE_KEY` | For GitHub App | `""` | GitHub App RSA private key (PEM with `\n` escapes or base64-encoded PEM) |
| `GITHUB_WEBHOOK_SECRET` | For Webhooks | `""` | Secret used to verify `X-Hub-Signature-256` on `POST /api/v1/integrations/github/webhook` |
| `GITHUB_CALLBACK_URL` | Optional | `http://localhost:<PORT>/api/v1/integrations/github/callback` | Publicly reachable callback URL registered in GitHub App settings |
| `FRONTEND_APP_URL` | Optional | `http://localhost:5173` | Frontend URL to redirect back to after GitHub installation/OAuth completes |

---

## 14. Backend and Frontend Setup

### 1. Apply Supabase SQL Migrations

Execute the migrations in `supabase/migrations/` in exact numerical order inside your **Supabase SQL Editor**:

1. `001_initial_schema.sql` — Core schema (`profiles`, `projects`, `assessments`, `issues`, `ai_insights`, `screen_reader_results`, `interaction_contracts`, `interaction_test_runs`, `repair_proposals`, `repair_decisions`, `verification_runs`, `activity_events`), auth user trigger, RLS policies, and built-in contracts
2. `002_storage_buckets.sql` — Private `project-archives` and `reports` buckets with user-scoped policies
3. `003_project_identity_and_dedup.sql` — Canonical URL normalization and deduplicated project matching
4. `004_transactional_deletion.sql` — `service_role`-restricted transactional project/assessment deletion RPCs
5. `005_github_app_integration.sql` — `github_connections`, `github_oauth_states`, encrypted `github_installation_tokens`, and PR metadata columns

### 2. Start Backend & Frontend Servers

Open two terminals in `AccesAble/`:

```powershell
# Terminal 1 — Start Express API Gateway (http://localhost:4000)
npm --prefix server run dev
```

```powershell
# Terminal 2 — Start Vite React Frontend (http://localhost:5173)
npm run dev
```

### 3. Verify Health Probes

Open `http://localhost:5173/app/settings` or inspect `GET http://localhost:4000/health` (add `?probe=true` to force a fresh Chromium launch check). The endpoint reports real connection status for `apiGateway`, `supabaseDatabase`, `supabaseAuth`, `supabaseStorage`, `playwrightWorker`, `geminiService`, and `githubApp`.

---

## 15. Deployment Architecture

AccessAble splits cleanly between static SPA hosting and a containerized worker API:

```text
User Browser ──▶ Vercel (React SPA + vercel.json rewrites)
                     │
                     ▼  VITE_API_BASE_URL + Bearer JWT
                 Render Docker Web Service (server/Dockerfile)
                     ├── Express API Gateway (:4000 / $PORT)
                     └── Headless Chromium (/ms-playwright)
                     │
                     ├──▶ Supabase (Postgres + Auth + Storage)
                     ├──▶ Google Gemini API (Server-Side)
                     └──▶ GitHub App API (Server-Side)
```

- **Frontend (Vercel)**: Uses [`vercel.json`](./vercel.json) to rewrite client-side routes to `/index.html`. Requires `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY`.
- **Backend (Render Docker)**: Built from [`server/Dockerfile`](./server/Dockerfile) on `node:22-bookworm-slim`. Installs dependencies, runs `npx playwright install --with-deps chromium` into `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`, compiles TypeScript (`npm run build`), prunes dev dependencies, and boots `node dist/index.js`.
  - **Important Regional Note for Gemini:** Google Gemini's API restricts requests from unsupported regions; ensure the backend service hosting Gemini calls runs in a supported region (e.g., US) rather than an unsupported region.

---

## 16. GitHub App Integration

AccessAble integrates with GitHub via a dedicated **GitHub App** (`server/src/routes/github.ts` & `server/src/lib/githubApp.ts`) rather than broad personal access tokens:

1. **CSRF-Protected Authorization (`GET /api/v1/integrations/github/authorize`)**: Generates a 32-byte cryptographically random, single-use state token tied to the authenticated Supabase user (`github_oauth_states`, 15-minute TTL) and redirects to GitHub's installation or OAuth flow.
2. **Separated Installation & OAuth Callbacks (`/callback` & `/setup`)**: Validates single-use state, exchanges OAuth codes when provided, verifies installation ownership via GitHub's `/user/installations` endpoint (preventing one user from claiming another account's installation), verifies App ID ownership and required repository permissions (`Contents`, `Pull requests`, `Metadata`), persists account metadata in `github_connections`, caches AES-256-GCM encrypted installation tokens in `github_installation_tokens`, and redirects back to `/app/github`.
3. **Repository & Branch Workflows**: Lists paginated accessible repositories (`GET /repositories`), loads branches with default-branch and protection indicators (`GET /repositories/:owner/:repo/branches`), syncs existing installations (`POST /sync`), and processes installation deletion/suspension/repo-selection webhooks (`POST /webhook`) verified with HMAC-SHA256 (`X-Hub-Signature-256`).
4. **Verification-Gated Pull Requests (`POST /api/v1/repairs/:id/pull-request`)**: Creates a dedicated `accessable/fix-...` branch from the audited base branch's SHA, commits the repaired file, and opens a Pull Request **only** if the proposal has an explicit `APPROVED` decision and its latest verification run achieved `fixed_and_verified`. Direct pushes to protected or base branches are blocked.

---

## 17. Testing and Verification

Run all verification commands from the repository root (`AccesAble/`):

| Suite / Check | Command | What It Verifies |
| --- | --- | --- |
| **Backend Tests** | `npm --prefix server test` | 9 suites in `server/test/` covering Express API & CORS (`api.test.ts`), Playwright + `axe-core` scanning & timeout recovery (`scanner.test.ts`), executable interaction contracts & selector resilience (`contracts.test.ts`), 6-layer isolated verification (`verification.test.ts`), SSRF & IP guards (`ssrf.test.ts`), GitHub App JWT/HMAC/OAuth/PR workflows against a local mock GitHub HTTP server (`githubApp.test.ts`), deletion safety (`deletionService.test.ts`), PDF report rendering (`pdfReportService.test.ts`), and URL canonicalization (`projectIdentity.test.ts`) |
| **Backend Type Check** | `npm --prefix server run lint` | `tsc --noEmit` inside `server/` |
| **Backend Build** | `npm --prefix server run build` | Compiles `server/src` to `server/dist` via `tsc -p tsconfig.json` |
| **Frontend Type Check** | `npm run lint` | `tsc --noEmit` across the React + Vite codebase |
| **Frontend Build** | `npm run build` | Runs `tsc -b && vite build` to emit production assets in `dist/` |

*(Note: Frontend does not currently have a separate unit test runner configured in `package.json`; frontend correctness is checked via strict TypeScript compilation and Vite production builds.)*

---

## 18. Security and Privacy

- **Zero Client-Side Secrets**: Gemini keys, Supabase service-role keys, and GitHub private keys/secrets are isolated strictly in `server/.env`.
- **Supabase JWT + Row Level Security**: Every protected API route requires a valid Supabase bearer token (`requireAuth`), scopes queries to `req.userId`, and enforces PostgreSQL RLS policies (`github_installation_tokens` and deletion RPCs are further restricted to `service_role`).
- **SSRF Guards (`server/src/lib/ssrf.ts`)**: Rejects non-HTTP(S) schemes, embedded credentials, internal hostnames (`localhost`, `.local`, `metadata.google.internal`), and DNS resolutions pointing to loopback, private (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local (`169.254/16`), or private IPv6 ranges.
- **Archive & Build Sandbox (`server/src/lib/archiveSandbox.ts`)**: Enforces file count (`2000`) and size (`150 MB`) limits, blocks zip-slip path traversal (`resolveSafeInside`), strips sensitive files (`.git/`, `.env*`, `.npmrc`, `.yarnrc*`), sanitizes child-process environment variables (`buildSanitizedEnv`), and runs builds with `--ignore-scripts`.
- **Storage-First Permanent Deletion (`server/src/lib/deletionService.ts`)**: Blocks deletion of active `queued`/`running` scans, deletes associated Storage objects before DB deletion (aborting cleanly if Storage fails), and removes child records cleanly without keeping deleted source content.

---

## 19. Known Limitations

- **No Substitute for Real Screen Reader Testing**: Playwright accessibility snapshots inspect browser-computed semantics only. They do **not** capture real audio output or verify behavior across **NVDA**, **JAWS**, or **VoiceOver** combinations.
- **Does Not Certify Full WCAG Compliance**: Automated `axe-core` checks, built-in interaction contracts, and 6-layer verification cannot evaluate unvisited pages/states or subjective WCAG criteria (such as meaningful alt-text quality or cognitive clarity).
- **AI Outputs Are Probabilistic**: Gemini explanations and patch proposals are strictly separated from deterministic scan facts, include confidence scores and caveats, and may be unavailable when Gemini regional/quota limits apply (normal scanning and persistence continue unaffected).
- **Archive Extraction Format**: Upload validation accepts `.zip`, `.tar.gz`, and `.tgz`, while automated extraction, build, and Playwright scanning currently execute on **`.zip`** archives only.
- **Process-Level Sandbox Constraints**: Builds run inside isolated temporary Node.js directories rather than separate VMs/containers; uploaded projects containing `package.json` without pre-built `dist/`/`build/` assets do not run `npm install` on the API server.

---

## 20. Development Roadmap

Planned future improvements derived directly from current architectural boundaries:

- Expand archive processing to support `.tar.gz` and `.tgz` extraction alongside `.zip`.
- Support multi-viewport (`desktop` + `mobile`) dual-pass scans in a single URL assessment job when `viewportPreset: "both"` is selected.
- Capture genuine workspace screenshots into [`docs/screenshots/`](./docs/screenshots/) for visual documentation.
- Add container/VM isolation for untrusted dependency builds and multi-route crawling beyond a single entry page.
- Add dedicated frontend integration/E2E UI tests alongside the existing backend `node:test` suites.

---

## 21. Contributing Guidelines

1. Fork the repository and create a focused branch from `main`.
2. Preserve epistemic honesty (never present AI guesses or unverified assertions as deterministic passes), RLS protections, and secret boundaries.
3. Add or update unit/integration tests in `server/test/` for any backend behavior changes.
4. Run all local verification commands before opening a Pull Request:
   ```powershell
   npm run lint
   npm run build
   npm --prefix server run lint
   npm --prefix server run build
   npm --prefix server test
   ```
5. Report suspected security vulnerabilities privately to the repository maintainers rather than opening public GitHub issues.

---

## 22. License

No `LICENSE` file has been added to this repository yet. Licensing terms have not yet been defined by the project maintainers.

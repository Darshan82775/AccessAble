# AccessAble

**Understand Accessibility. Repair with Confidence.**

AccessAble is an AI-assisted, human-in-the-loop web accessibility evaluation, remediation, and verification platform. Automated accessibility checkers often overwhelm engineering teams with raw rule dumps that lack prioritization, interactive behavioral checks, and safe verification paths—while naive AI "auto-fix" tools risk introducing silent regressions or unverified claims.

AccessAble closes that gap by combining deterministic browser auditing (**Playwright + axe-core**), executable **interaction contract tests**, computed **screen-reader semantic inspection**, **evidence-grounded Gemini AI explanations and patch proposals**, **mandatory developer approval**, **isolated multi-layer post-repair verification**, and **human-readable PDF/JSON/CSV audit reports**.

---

## Table of Contents

- [Features](#features)
- [End-to-End Workflow](#end-to-end-workflow)
- [Technology Stack](#technology-stack)
- [Project Directory Structure](#project-directory-structure)
- [Local Setup (Windows)](#local-setup-windows)
  - [Prerequisites](#prerequisites)
  - [1. Clone & Install Dependencies](#1-clone--install-dependencies)
  - [2. Configure Frontend Environment](#2-configure-frontend-environment)
  - [3. Configure Backend Environment](#3-configure-backend-environment)
  - [4. Configure Supabase Database & Storage](#4-configure-supabase-database--storage)
  - [5. Optional: GitHub App Configuration](#5-optional-github-app-configuration)
  - [6. Run Locally](#6-run-locally)
- [Testing, Linting & Production Builds](#testing-linting--production-builds)
- [Architecture & Security](#architecture--security)
- [Limitations & Epistemic Boundaries](#limitations--epistemic-boundaries)
- [Contributing](#contributing)
- [Security & Responsible Disclosure](#security--responsible-disclosure)
- [License](#license)

---

## Features

- **Website URL, ZIP Archive & GitHub Assessments**: Audit public URLs (with SSRF checks), uploaded `.zip` project archives, or connected GitHub repositories and branches. Repeat assessments against the same target automatically reuse the parent project and preserve chronological run history.
- **Playwright + axe-core Scanning**: Renders pages in headless Chromium and executes deterministic WCAG `2.1-AA`, `2.2-AA`, and `2.2-AAA` rule checks with captured selectors, DOM snippets, and source-file line mapping.
- **WCAG Issue Detection & Prioritisation**: Scores and ranks findings using severity, critical-task impact, and frequency, separating confirmed rule/contract failures from heuristic AI outputs.
- **Evidence-Grounded AI Insights & Repair Proposals**: Uses server-side Google Gemini structured JSON synthesis to explain barriers, affected user needs, and caveats, and to generate unified source code diffs for archive or repository projects.
- **Human-in-the-Loop Developer Approval Gate**: Every repair proposal starts in `PENDING` status and requires explicit developer **Approve**, **Reject** (preserving original source), or **Request Revision** decisions backed by an immutable audit trail (`repair_decisions`).
- **Executable Interaction Contract Testing**: Evaluates dynamic UI behaviors (modal focus containment/Escape dismissal, dropdown keyboard navigation, disclosure expansion, dynamic status live regions, and form validation focus) and marks absent widgets honestly as `inconclusive`.
- **Screen Reader Intelligence & Manual AT Boundary**: Captures Playwright computed accessibility trees, landmarks, heading outlines, keyboard tab-focus order, and ARIA live regions while surfacing an explicit manual assistive-technology checklist.
- **Multi-Layer Repair Verification & Regression Detection**: Applies approved patches inside an isolated temporary workspace and executes 6 verification layers (`project_build`, `axe_core`, `interaction_contracts`, `keyboard_navigation`, `semantic_screen_reader`, `functional_regression`), classifying outcomes into `fixed_and_verified`, `partially_fixed`, `unresolved`, `verification_failed`, `regression_detected`, or `inconclusive`.
- **Assessment History, Permanent Deletion & Audit Reports**: Supports project rename, permanent project/assessment deletion (with Storage cleanup and exact project-name confirmation inside three-dot overflow menus), scan-to-scan comparisons, and exportable **PDF** (10-section structured audit report), **JSON**, and **CSV** reports.
- **GitHub App Integration & Verification-Gated PRs**: Connects via GitHub App installation + OAuth ownership verification, browses paginated repositories and branches, and opens Pull Requests on dedicated repair branches (`accessable/fix-...`) only after explicit approval and a `fixed_and_verified` verification run.

---

## End-to-End Workflow

AccessAble enforces a strict nine-stage engineering pipeline:

```text
DETECT ──▶ UNDERSTAND ──▶ TEST ──▶ PRIORITISE ──▶ PROPOSE ──▶ REVIEW ──▶ REPAIR ──▶ VERIFY ──▶ REPORT
```

1. **DETECT** — Render target URL, extracted archive, or GitHub repository branch in Playwright Chromium and run deterministic `axe-core` WCAG rules.
2. **UNDERSTAND** — Capture computed accessibility-tree semantics (names, roles, states, landmarks, headings, focus order, live regions) and synthesize evidence-grounded Gemini explanations with confidence scores and caveats.
3. **TEST** — Execute behavioral Playwright interaction contracts for dynamic components.
4. **PRIORITISE** — Score findings deterministically by severity, rule criticality, task-blocking impact, and occurrence count.
5. **PROPOSE** — Generate targeted candidate code diffs (`PENDING`) with expected improvement, potential side effects, and a verification plan.
6. **REVIEW** — Developer inspects side-by-side/unified diffs and explicitly clicks **Approve**, **Reject**, or **Request Revision**.
7. **REPAIR** — Apply approved patches strictly inside an isolated working copy or a dedicated GitHub repair branch (never mutating base branches directly).
8. **VERIFY** — Re-run isolated build, `axe-core` re-audit, interaction contract replay, keyboard navigation, semantic checks, and regression detection.
9. **REPORT** — Persist verification outcomes, compare baseline vs. current scans, and export PDF, JSON, or CSV audit reports (or open a verification-gated GitHub Pull Request).

---

## Technology Stack

| Layer | Technologies Used |
| --- | --- |
| **Frontend** | React 18, TypeScript (~5.7), Vite 6, Tailwind CSS 4, React Router 7, Radix UI (`dialog`, `dropdown-menu`, `select`, `slot`, `switch`, `tabs`, `tooltip`), Framer Motion, Lucide Icons, `@supabase/supabase-js` |
| **Backend API** | Node.js (native TypeScript via `--experimental-strip-types`), Express 4, Zod, Helmet, CORS, Multer, `fflate` |
| **Scanning & PDF Rendering** | Playwright (`chromium`), `@axe-core/playwright`, Chromium headless PDF renderer |
| **Database, Auth & Storage** | Supabase PostgreSQL (with Row Level Security), Supabase Auth, Supabase Storage (`project-archives`, `reports` buckets) |
| **AI & GitHub Integration** | Google Gemini REST API (structured JSON via `gemini-3.5-flash` with fallback to `gemini-3-flash-preview`, `gemini-3.5-flash-lite`, and `gemini-flash-lite-latest`), GitHub App (`RS256` JWT, installation tokens, HMAC-SHA256 webhooks via `node:crypto`) |

---

## Project Directory Structure

```text
AccesAble/
├── docs/
│   └── ARCHITECTURE.md                  # System architecture notes
├── public/
│   └── favicon.svg
├── server/
│   ├── src/
│   │   ├── config/env.ts                # Zod-validated server env & helpers
│   │   ├── lib/
│   │   │   ├── archiveSandbox.ts        # Zip-slip checks, sanitized build env, static preview server
│   │   │   ├── deletionService.ts       # Permanent storage + DB cascade/RPC deletion
│   │   │   ├── geminiClient.ts          # Server-side Gemini structured JSON caller
│   │   │   ├── githubApp.ts             # GitHub App JWT, AES-256-GCM token cache, REST & PR client
│   │   │   ├── persistContracts.ts      # Interaction test run persistence
│   │   │   ├── persistInsights.ts       # Batched AI insight persistence
│   │   │   ├── prioritisation.ts        # Deterministic issue priority scoring
│   │   │   ├── projectIdentity.ts       # Canonical URL, archive & GitHub project reuse
│   │   │   ├── ssrf.ts                  # Public URL & private/loopback IP guards
│   │   │   └── supabase.ts              # Service-role Supabase client
│   │   ├── middleware/
│   │   │   ├── auth.ts                  # Supabase JWT bearer verification
│   │   │   └── errorHandler.ts          # Structured HTTP error responses
│   │   ├── routes/
│   │   │   ├── assessments.ts           # URL, archive upload, GitHub & DELETE assessment routes
│   │   │   ├── github.ts                # App install authorize, callback, repos, branches, webhook
│   │   │   ├── health.ts                # Real DB, Auth, Storage, Playwright, Gemini, GitHub probes
│   │   │   ├── issues.ts                # Issues, insights, AI explain, screen-reader & contracts
│   │   │   ├── overview.ts              # Workspace telemetry summary
│   │   │   ├── projects.ts              # Project list/detail, rename (PATCH), delete (DELETE)
│   │   │   ├── repairs.ts               # Proposal request, approve/reject/revision & PR creation
│   │   │   ├── reports.ts               # Scan comparison & PDF / JSON / CSV report exports
│   │   │   └── verification.ts          # Verification run history & execution trigger
│   │   ├── services/
│   │   │   ├── geminiInsightsService.ts # Evidence-grounded Gemini barrier explanation
│   │   │   ├── geminiRepairService.ts   # Gemini patch diff synthesis
│   │   │   └── pdfReportService.ts      # 10-section HTML/Chromium A4 PDF audit generator
│   │   ├── workers/
│   │   │   ├── accessibilityScanner.ts  # Playwright + axe-core + accessibility tree capture
│   │   │   ├── archiveAssessmentRunner.ts
│   │   │   ├── assessmentRunner.ts
│   │   │   ├── githubAssessmentRunner.ts
│   │   │   ├── interactionContractRunner.ts
│   │   │   └── verificationRunner.ts    # Multi-layer isolated post-repair verification
│   │   ├── app.ts                       # Express app factory & middleware wiring
│   │   └── index.ts                     # HTTP listener entrypoint
│   ├── test/                            # Node test runner suites (*.test.ts)
│   ├── .env.example
│   ├── package.json
│   └── tsconfig.json
├── src/
│   ├── components/
│   │   ├── brand/                       # AccessAbleLogo
│   │   ├── landing/                     # Public landing sections
│   │   ├── layout/                      # AppShell, AppSidebar, AppTopbar, AssessmentContextBar
│   │   ├── motion/                      # Reduced-motion-safe primitives
│   │   ├── projects/                    # Three-dot menus & confirmation/rename dialogs
│   │   └── ui/                          # Radix UI & Tailwind primitives
│   ├── config/                          # Frontend env, navigation, WCAG constants
│   ├── hooks/                           # Resource loading, media query, document title, toasts
│   ├── lib/                             # Supabase browser client, validation, formatting
│   ├── pages/
│   │   ├── app/                         # Overview, NewAssessment, Projects, IssueExplorer,
│   │   │                                # AIInsights, ScreenReaderLab, RepairWorkspace,
│   │   │                                # VerificationCentre, ReportsHistory, GitHubConnections, Settings
│   │   ├── LandingPage.tsx
│   │   ├── ResearchMethodologyPage.tsx
│   │   ├── SignInPage.tsx
│   │   └── SignUpPage.tsx
│   ├── services/                        # Typed fetch wrappers for Express API
│   ├── state/                           # AuthContext & AppStateContext
│   ├── types/                           # Shared TypeScript domain & API types
│   ├── App.tsx
│   └── main.tsx
├── supabase/
│   └── migrations/
│       ├── 001_initial_schema.sql
│       ├── 002_storage_buckets.sql
│       ├── 003_project_identity_and_dedup.sql
│       ├── 004_transactional_deletion.sql
│       └── 005_github_app_integration.sql
├── .env.example
├── index.html
├── package.json
└── vite.config.ts
```

---

## Local Setup (Windows)

### Prerequisites

- **Node.js** (v22.13+ or v24+/v26+ supporting `--experimental-strip-types`) and **npm**
- **Google Chrome** or **Microsoft Edge** installed locally (or Playwright Chromium installed via `npx playwright install chromium` / `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`)
- A **Supabase** project (Database, Auth, and Storage)
- A **Google Gemini API key** (server-side AI explanations and repair diffs)
- *(Optional)* A **GitHub App** if enabling GitHub repository scanning and PR creation

### 1. Clone & Install Dependencies

Open PowerShell in the repository root:

```powershell
git clone <your-repository-url>
cd AccesAble
npm install
npm --prefix server install
```

*(If Chrome or Edge is not installed in the default Windows location, install Playwright's Chromium binary inside `server/`: `npm --prefix server exec -- playwright install chromium`.)*

### 2. Configure Frontend Environment

Copy `.env.example` to `.env.local` in the repository root and fill in your public Supabase client values (never put service keys, Gemini keys, or GitHub secrets in `.env.local`):

```powershell
Copy-Item .env.example .env.local
```

Required variable names in `.env.local`:

| Variable | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | Express API base URL (e.g., `http://localhost:4000`) |
| `VITE_SUPABASE_URL` | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Your Supabase public anon / publishable key |

### 3. Configure Backend Environment

Copy `server/.env.example` to `server/.env` and populate server credentials:

```powershell
Copy-Item server\.env.example server\.env
```

Environment variable names supported in `server/.env`:

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | Optional (default `4000`) | Express HTTP server port |
| `CORS_ORIGIN` | Recommended | Comma-separated allowed frontend origins (default `http://localhost:5173,http://localhost:5174,http://localhost:5175,http://localhost:5179`) |
| `SUPABASE_URL` | Yes | Supabase project root URL |
| `SUPABASE_ANON_KEY` | Recommended | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-side Supabase service-role / secret key (never exposed to browser) |
| `GEMINI_API_KEY` | Yes (for AI features) | Server-side Google Gemini API key |
| `GEMINI_MODEL` | Optional | Optional Gemini model override prepended ahead of the candidate fallback chain (`gemini-3.5-flash`, `gemini-3-flash-preview`, `gemini-3.5-flash-lite`, `gemini-flash-lite-latest` on HTTP `404`/`429`/`503` or `12s` timeout) |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` | Optional | Custom path to Chrome/Chromium executable if not auto-detected |
| `GITHUB_APP_ID` | Optional (for GitHub App) | Numeric GitHub App ID |
| `GITHUB_APP_SLUG` | Optional (for GitHub App) | GitHub App URL slug used for installation flow |
| `GITHUB_CLIENT_ID` | Optional (for GitHub App) | GitHub App Client ID |
| `GITHUB_CLIENT_SECRET` | Optional (for GitHub App) | GitHub App Client Secret |
| `GITHUB_PRIVATE_KEY` | Optional (for GitHub App) | GitHub App RSA private key (PEM with `\n` escapes or base64-encoded PEM) |
| `GITHUB_WEBHOOK_SECRET` | Optional (for Webhooks) | HMAC-SHA256 secret for `/api/v1/integrations/github/webhook` |
| `GITHUB_CALLBACK_URL` | Optional | OAuth/install callback URL (defaults to `http://localhost:4000/api/v1/integrations/github/callback`) |
| `FRONTEND_APP_URL` | Optional | Post-callback frontend redirect origin (defaults to `http://localhost:5173`) |

### 4. Configure Supabase Database & Storage

Run the SQL migrations inside the **Supabase SQL Editor** in numerical order:

1. `supabase/migrations/001_initial_schema.sql` — Tables, indexes, `handle_new_user` auth trigger, RLS policies, and built-in interaction contracts
2. `supabase/migrations/002_storage_buckets.sql` — Private `project-archives` and `reports` buckets and storage policies
3. `supabase/migrations/003_project_identity_and_dedup.sql` — Non-destructive URL project deduplication and unique URL index
4. `supabase/migrations/004_transactional_deletion.sql` — `service_role`-only transactional project & assessment deletion RPCs
5. `supabase/migrations/005_github_app_integration.sql` — GitHub installation lifecycle, CSRF state table, encrypted token cache, and PR columns

### 5. Optional: GitHub App Configuration

To enable GitHub authentication, repository selection, and PR creation:

1. In **GitHub -> Settings -> Developer settings -> GitHub Apps -> New GitHub App**:
   - **Homepage URL**: `http://localhost:5173`
   - **Callback URL**: `http://localhost:4000/api/v1/integrations/github/callback`
   - Enable **Request user authorization (OAuth) during installation**
   - **Repository permissions**: `Contents: Read and write`, `Pull requests: Read and write`, `Metadata: Read-only` (leave Organization/Account permissions at `No access`)
2. Generate a Client Secret and Private Key (`.pem`), then populate `server/.env`.

### 6. Run Locally

Start the backend and frontend in **two separate terminals** from `AccesAble/`:

**Terminal 1 — Backend API (`http://localhost:4000`):**
```powershell
npm --prefix server run dev
```

**Terminal 2 — Frontend App (`http://localhost:5173`):**
```powershell
npm run dev
```

Open `http://localhost:5173` in your browser and inspect live integration health at `http://localhost:5173/app/settings` (or `GET http://localhost:4000/health`).

---

## Testing, Linting & Production Builds

All verification commands run from the repository root (`AccesAble/`):

| Task | Command | Notes |
| --- | --- | --- |
| **Backend unit & integration tests** | `npm --prefix server test` | Runs Node test runner (`test/*.test.ts`) covering API auth guards, SSRF checks, archive sandbox helpers, interaction contracts, verification runner, deletion boundaries, PDF generation, URL canonicalization, and GitHub App flows (tested against a local mock GitHub HTTP server) |
| **Backend TypeScript lint** | `npm --prefix server run lint` | Runs `tsc --noEmit` in `server/` |
| **Backend build** | `npm --prefix server run build` | Compiles `server/src` to `server/dist` |
| **Frontend TypeScript lint** | `npm run lint` | Runs `tsc --noEmit` on the React application |
| **Frontend production build** | `npm run build` | Runs `tsc -b && vite build` |

---

## Architecture & Security

- **Server-Side Secret Isolation**: Gemini keys, Supabase service-role credentials, and GitHub App private keys remain exclusively in the Express backend (`server/.env`) and are never bundled into the Vite frontend.
- **Authentication & Data Isolation**: Protected API routes validate Supabase JWTs via `requireAuth`, scope every query by `eq('user_id', req.userId!)`, and enforce PostgreSQL Row Level Security across user-owned tables.
- **SSRF Guards**: Target URLs undergo protocol, hostname, DNS resolution, and private/loopback/link-local IP checks in [server/src/lib/ssrf.ts](server/src/lib/ssrf.ts) before Playwright visits them.
- **Private Storage & Clean Permanent Deletion**: Uploaded archives and generated reports reside in private Supabase Storage buckets. Deleting a project or assessment verifies ownership, blocks active (`queued`/`running`) runs, removes associated Storage files first (aborting if Storage cleanup fails), deletes PostgreSQL records cleanly (via transactional RPC when migration `004` is applied or service-role cascade fallback), and writes a minimal audit entry retaining zero deleted user content.
- **Isolated Archive & Repository Sandbox (Best-Effort Controls)**:
  - Zip extraction validates file counts (`2000` files max), uncompressed size (`150 MB` max), and path traversal (`resolveSafeInside`), while skipping `.git/`, `.npmrc`, `.yarnrc*`, and `.env*` entries.
  - Isolated builds sanitize child-process environment variables (`buildSanitizedEnv`), redirect `HOME`, `USERPROFILE`, and npm config/cache paths into a temporary sandbox directory, and pass `--ignore-scripts`.
- **GitHub Authorization & Token Controls**: Single-use server-side CSRF state tokens (`github_oauth_states`), user-to-installation ownership checks via GitHub's `/user/installations`, AES-256-GCM encrypted token caching (`github_installation_tokens`, restricted to `service_role`), HMAC-SHA256 webhook signature verification (`X-Hub-Signature-256`), and PR creation restricted to dedicated repair branches after approval and passing verification.

---

## Limitations & Epistemic Boundaries

- **No Actual Screen-Reader Recording or Validation**: Computed accessibility snapshots and semantic trees captured via Playwright/Chromium inspect browser semantics only. They are **not** recordings or guarantees of actual **NVDA**, **JAWS**, or **VoiceOver** announcements across browsers or operating systems. Manual testing with real assistive technologies remains required.
- **No Automated WCAG Certification**: Passing automated `axe-core` rules, built-in interaction contracts, or post-repair verification suites does **not** certify full WCAG `2.1`/`2.2` compliance across unvisited routes, complex interactive states, or subjective criteria (such as meaningful alt-text quality or reading order).
- **AI Guidance Is Probabilistic**: Gemini barrier explanations and repair proposals include confidence metadata and caveats, are clearly separated from deterministic findings, and are never guaranteed to work or be free of visual/functional side effects without developer review and verification.
- **Archive Processing Limitation (`.zip` Only)**: Upload validation permits `.zip`, `.tar.gz`, and `.tgz` extensions, but archive extraction and automated scan execution are currently implemented for **`.zip`** files only (uploaded `.tar.gz` / `.tgz` files remain queued without extraction).
- **Process-Level Sandbox & Container Boundaries**: Archive and repository builds execute inside isolated temporary Node.js working directories rather than OS containers or VMs. Untrusted repositories or ZIP archives that contain `package.json` without pre-built `dist/`/`build/` output or pre-bundled dependencies do not run `npm install` on the API host, and formal external penetration testing has not been performed.
- **GitHub App Live Validation Pending Production Setup**: GitHub App JWT signing, OAuth state/installation checks, repo/branch browsing, zipball retrieval, dedicated branch creation, and PR creation have been verified in automated tests against a local mock GitHub HTTP server; end-to-end live integration against GitHub.com with real GitHub App credentials, installation, and PR creation remains to be configured and validated in a target environment.

---

## Contributing

1. Fork or branch from the main development branch and keep changes focused and minimal.
2. Preserve existing RLS protections, secret boundaries, and epistemic separation between deterministic findings and AI suggestions.
3. Add or update unit/integration tests in `server/test/` for any backend behavior changes.
4. Before opening a pull request, ensure all checks pass locally:
   - `npm run lint`
   - `npm run build`
   - `npm --prefix server run lint`
   - `npm --prefix server run build`
   - `npm --prefix server test`

---

## Security & Responsible Disclosure

Please do **not** open public GitHub issues for suspected security vulnerabilities (such as SSRF bypasses, sandbox escapes, RLS/auth flaws, or credential exposure).

Report security findings privately to the repository maintainers with reproduction details and affected file paths, and avoid accessing or modifying other users' data during testing.

---

## License

No open-source license (`LICENSE` file) has been added to this repository yet. Licensing terms have not yet been defined.

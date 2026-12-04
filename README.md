<div align="center">
  <img src="./public/favicon.svg" alt="AccessAble Logo" width="84" height="84" />
  <h1>AccessAble</h1>
  <p><strong>Understand Accessibility. Repair with Confidence.</strong></p>
  <p>
    An AI-assisted, human-in-the-loop web accessibility evaluation, remediation, and verification platform powered by
    <strong>Playwright</strong>, <strong>axe-core</strong>, <strong>Google Gemini</strong>, <strong>Supabase</strong>, and <strong>GitHub Apps</strong>.
  </p>

  <p>
    <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=000000" alt="React 18" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=FFFFFF" alt="TypeScript 5.7" />
    <img src="https://img.shields.io/badge/Express-4-000000?style=flat-square&logo=express&logoColor=FFFFFF" alt="Express 4" />
    <img src="https://img.shields.io/badge/Playwright-Chromium-2EAD33?style=flat-square&logo=playwright&logoColor=FFFFFF" alt="Playwright Chromium" />
    <img src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-3FCF8E?style=flat-square&logo=supabase&logoColor=000000" alt="Supabase" />
    <img src="https://img.shields.io/badge/Gemini-Structured%20AI-8E75B2?style=flat-square&logo=googlegemini&logoColor=FFFFFF" alt="Google Gemini" />
  </p>
</div>

---

## Why AccessAble?

Traditional accessibility scanners dump long lists of raw rule violations without prioritizing user impact, testing dynamic interactions, or verifying whether a fix actually works. On the other hand, blind AI "auto-fix" tools risk breaking builds or introducing silent regressions.

AccessAble solves this with an **evidence-first, verification-gated pipeline**:

| Challenge | Traditional Checkers | AccessAble |
| --- | --- | --- |
| **Raw rule dumps** | Unranked list of violations | Deterministic priority scoring by severity, critical-task impact, and frequency |
| **Dynamic UI widgets** | Static DOM rules only | Live Playwright **interaction contracts** (dialogs, menus, disclosures, live regions, forms) |
| **AI hallucinations** | Unverified one-click patches | Evidence-grounded Gemini diffs marked `PENDING` until explicit human **Approve / Reject / Revision** |
| **Broken fixes** | No post-fix validation | Isolated workspace build + 6-layer **Verification Centre** before opening any GitHub Pull Request |
| **Screen reader blind spots** | Missing semantic context | Computed accessibility tree, landmarks, headings, tab order, live regions, plus manual AT guidance |

---

## Table of Contents

- [Core Features](#core-features)
- [9-Stage Pipeline & System Architecture](#9-stage-pipeline--system-architecture)
- [Technology Stack](#technology-stack)
- [Directory Structure](#directory-structure)
- [Local Setup](#local-setup)
- [Cloud Deployment](#cloud-deployment)
- [Testing & Verification Commands](#testing--verification-commands)
- [Security & Epistemic Boundaries](#security--epistemic-boundaries)
- [Contributing & Disclosure](#contributing--disclosure)

---

## Core Features

- **Three Assessment Sources**: Scan public **Website URLs** (guarded by SSRF/IP checks), uploaded **`.zip` project archives**, or connected **GitHub repositories and branches**. Repeat runs automatically group under the same parent project for longitudinal history.
- **Deterministic Browser Auditing (`Playwright + axe-core`)**: Renders pages in headless Chromium (`domcontentloaded` + bounded hydration readiness) across WCAG `2.1-AA`, `2.2-AA`, and `2.2-AAA`, capturing selectors, DOM snippets, and source-file line mappings.
- **Executable Interaction Contracts**: Automatically exercises dynamic UI controls in headless Chromium—checking modal focus traps & `Escape` dismissal, dropdown `ArrowDown`/`Escape` navigation, disclosure `aria-expanded` synchronization, live-region status updates, and form error associations (`aria-invalid` / `aria-describedby`). Absent widgets are reported honestly as `inconclusive`.
- **Screen Reader Intelligence Lab**: Inspects Playwright's computed landmarks, heading outlines, focus tab order, live regions, and accessibility tree snapshots—alongside an explicit checklist for manual NVDA, JAWS, and VoiceOver testing.
- **Evidence-Grounded Gemini Insights & Repair Diffs**: Synthesizes plain-language barrier explanations, affected user groups, caveats, and targeted unified diffs strictly from captured evidence via server-side Gemini REST calls.
- **Human-in-the-Loop Approval Gate**: Every AI repair proposal starts as `PENDING` and requires explicit developer review (**Approve**, **Reject**, or **Request Revision**), backed by an immutable `repair_decisions` audit trail.
- **6-Layer Isolated Verification Centre**: Applies approved patches only inside an isolated temporary workspace (never touching your repo's base branch directly) and runs:
  1. `project_build` — isolated build check
  2. `axe_core` — deterministic rule re-audit
  3. `interaction_contracts` — dynamic keyboard/ARIA contract replay
  4. `keyboard_navigation` — tab-focus reachability checks
  5. `semantic_screen_reader` — computed tree & landmark checks
  6. `functional_regression` — regression comparison against baseline issues
- **Verification-Gated GitHub Pull Requests**: Connects via GitHub App installation + OAuth verification, browses accessible repositories and branches, and opens PRs on dedicated `accessable/fix-...` branches **only** after approval and a `fixed_and_verified` verification outcome.
- **Audit Reports & Clean Lifecycle Management**: Export 10-section A4 **PDF**, **JSON**, or **CSV** reports, compare historical runs, rename projects, and permanently delete projects/assessments with Storage cleanup and confirmation prompts.

---

## 9-Stage Pipeline & System Architecture

```text
DETECT ──▶ UNDERSTAND ──▶ TEST ──▶ PRIORITISE ──▶ PROPOSE ──▶ REVIEW ──▶ REPAIR ──▶ VERIFY ──▶ REPORT
```

```mermaid
flowchart LR
  UI["React + Vite Frontend\n(Vercel SPA)"] -->|"Bearer JWT + REST"| API["Express API Gateway\n(Node 22 + Docker / Render)"]
  API -->|"SSRF Check + Scan"| PW["Playwright Chromium Worker\n(axe-core + Contracts + PDF)"]
  API -->|"Structured JSON"| AI["Google Gemini API\n(Server-Side Only)"]
  API -->|"Service Role + RLS"| SB["Supabase\n(Postgres + Auth + Storage)"]
  API -->|"RS256 JWT + OAuth + Webhooks"| GH["GitHub App\n(Repo Zipballs + Gated PRs)"]
```

1. **DETECT** — Render target URL, extracted archive, or GitHub branch in headless Chromium with `axe-core`.
2. **UNDERSTAND** — Capture computed accessibility semantics and generate evidence-grounded Gemini explanations.
3. **TEST** — Execute live Playwright keyboard, focus, and live-region interaction contracts.
4. **PRIORITISE** — Rank findings deterministically by severity, rule criticality, task impact, and count.
5. **PROPOSE** — Synthesize candidate unified source diffs (`PENDING`) with expected impact and caveats.
6. **REVIEW** — Developer approves, rejects, or requests revision on the proposed diff.
7. **REPAIR** — Apply approved patches strictly in an isolated sandbox or dedicated repair branch.
8. **VERIFY** — Run the 6-layer verification pipeline to confirm resolution and catch regressions.
9. **REPORT** — Export PDF/JSON/CSV reports, track baseline-to-current improvements, or open a gated PR.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 18, TypeScript (~5.7), Vite 6, Tailwind CSS 4, React Router 7, Radix UI, Framer Motion, Lucide Icons, `@supabase/supabase-js` |
| **Backend API** | Node.js 22+ (`--experimental-strip-types`), Express 4, Zod, Helmet, CORS, Multer, `fflate` |
| **Browser & Audit Engine** | Playwright (`chromium`), `@axe-core/playwright`, Headless Chromium PDF renderer |
| **Data, Auth & Storage** | Supabase PostgreSQL (with Row Level Security), Supabase Auth, Private Supabase Storage (`project-archives`, `reports`) |
| **AI & Source Control** | Google Gemini REST API (`gemini-3.5-flash` primary + fallback chain), GitHub App (`RS256` JWT, AES-256-GCM token cache, HMAC-SHA256 webhooks) |

---

## Directory Structure

```text
AccesAble/
├── docs/
│   └── ARCHITECTURE.md                  # System architecture reference
├── public/
│   ├── apple-touch-icon.png             # 180x180 touch icon
│   ├── favicon.ico                      # Multi-size ICO (16/32/48)
│   ├── favicon.svg                      # Standalone orbital A vector mark
│   └── favicon-{16x16,32x32,48x48}.png  # Raster favicon variants
├── server/
│   ├── Dockerfile                       # Node 22 Slim + Playwright Chromium runtime
│   ├── scripts/install-playwright.mjs   # Local Chromium installer helper
│   ├── src/
│   │   ├── config/env.ts                # Zod-validated server env & timeout defaults
│   │   ├── lib/                         # SSRF guard, Gemini client, GitHub App client, sandbox, deletion, prioritisation
│   │   ├── middleware/                  # Supabase JWT auth & structured error handler
│   │   ├── routes/                      # assessments, github, health, issues, overview, projects, repairs, reports, verification
│   │   ├── services/                    # geminiInsightsService, geminiRepairService, pdfReportService
│   │   ├── workers/                     # accessibilityScanner, interactionContractRunner, assessment/archive/github/verification runners
│   │   ├── app.ts                       # Express app factory & CORS/Helmet middleware
│   │   └── index.ts                     # HTTP server entrypoint
│   ├── test/                            # Node test runner suites (*.test.ts)
│   └── .env.example
├── src/
│   ├── components/                      # Brand logo, landing sections, AppShell layout, project menus, UI primitives
│   ├── config/                          # Frontend env, navigation, WCAG metadata
│   ├── hooks/                           # Resource fetching, media queries, toasts, document title
│   ├── lib/                             # Supabase browser client, validation, formatting
│   ├── pages/                           # Landing, Auth, Research Methodology, and 11 authenticated app workspace pages
│   ├── services/                        # Typed Express API client wrappers
│   ├── state/                           # AuthContext & AppStateContext
│   └── types/                           # Shared TypeScript interfaces
├── supabase/migrations/
│   ├── 001_initial_schema.sql
│   ├── 002_storage_buckets.sql
│   ├── 003_project_identity_and_dedup.sql
│   ├── 004_transactional_deletion.sql
│   └── 005_github_app_integration.sql
├── .env.example
├── vercel.json                          # SPA client-route rewrite configuration
├── package.json
└── vite.config.ts
```

---

## Local Setup

### Prerequisites

- **Node.js** `v22.13+` (with `--experimental-strip-types` support) and **npm**
- **Chromium / Chrome / Edge** (Playwright automatically installs Chromium into `server/.playwright-browsers` on `npm --prefix server install`)
- A **Supabase** project (Database, Auth, and Storage)
- A **Google Gemini API key** *(required for AI barrier insights & patch proposals)*
- *(Optional)* A **GitHub App** *(for GitHub repository scans and PR workflows)*

### 1. Install Dependencies

```powershell
git clone <your-repository-url>
cd AccesAble
npm install
npm --prefix server install
```

> **Note:** If Chromium is missing locally, run `npm --prefix server run playwright:install` (or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` in `server/.env`).

### 2. Configure Frontend Environment (`.env.local`)

```powershell
Copy-Item .env.example .env.local
```

| Variable | Description |
| --- | --- |
| `VITE_API_BASE_URL` | Express API base URL (e.g. `http://localhost:4000`) |
| `VITE_SUPABASE_URL` | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Your Supabase public anon / publishable key |

Never place server secrets (`GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or GitHub App secrets) in `.env.local`.

### 3. Configure Backend Environment (`server/.env`)

```powershell
Copy-Item server\.env.example server\.env
```

<details>
<summary><strong>View all supported backend environment variables</strong></summary>

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | Optional (`4000`) | Express HTTP listen port |
| `CORS_ORIGIN` / `CORS_ORIGINS` | Recommended | Comma-separated allowed browser origins (`http://localhost:5173`, production Vercel URL, etc.) |
| `SUPABASE_URL` | Yes | Supabase project root URL |
| `SUPABASE_ANON_KEY` | Recommended | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-side Supabase service-role key |
| `GEMINI_API_KEY` | For AI features | Server-side Google Gemini API key |
| `GEMINI_MODEL` | Optional | Model override prepended ahead of the default fallback chain |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` | Optional | Explicit path to Chrome/Chromium executable |
| `PLAYWRIGHT_LAUNCH_TIMEOUT_MS` | Optional (`25000`) | Chromium launch timeout (ms) |
| `PLAYWRIGHT_NAVIGATION_TIMEOUT_MS` | Optional (`25000`) | `page.goto()` navigation timeout (ms) |
| `PLAYWRIGHT_SCAN_TIMEOUT_MS` | Optional (`60000`) | Overall bounded worker scan timeout (ms) |
| `GITHUB_APP_ID` | For GitHub App | Numeric GitHub App ID |
| `GITHUB_APP_SLUG` | For GitHub App | GitHub App slug used in installation URLs |
| `GITHUB_CLIENT_ID` | For GitHub App | GitHub App OAuth Client ID |
| `GITHUB_CLIENT_SECRET` | For GitHub App | GitHub App OAuth Client Secret |
| `GITHUB_PRIVATE_KEY` | For GitHub App | RSA private key (PEM with `\n` escapes or base64-encoded PEM) |
| `GITHUB_WEBHOOK_SECRET` | For Webhooks | HMAC-SHA256 secret for `/api/v1/integrations/github/webhook` |
| `GITHUB_CALLBACK_URL` | Optional | OAuth callback URL (defaults to `http://localhost:4000/api/v1/integrations/github/callback`) |
| `FRONTEND_APP_URL` | Optional | Post-callback frontend origin (defaults to `http://localhost:5173`) |

</details>

### 4. Apply Supabase Migrations

Run the SQL files in `supabase/migrations/` in numerical order (`001` through `005`) inside the **Supabase SQL Editor**:

1. `001_initial_schema.sql` — Core tables, auth user trigger, RLS policies, and built-in interaction contracts
2. `002_storage_buckets.sql` — Private `project-archives` and `reports` storage buckets & policies
3. `003_project_identity_and_dedup.sql` — Canonical URL deduplication and project reuse
4. `004_transactional_deletion.sql` — Transactional deletion RPCs (`service_role`)
5. `005_github_app_integration.sql` — GitHub installation lifecycle, OAuth CSRF states, encrypted token cache, and PR fields

### 5. Run Locally

Open two terminals in the repository root:

```powershell
# Terminal 1 — Backend API (http://localhost:4000)
npm --prefix server run dev
```

```powershell
# Terminal 2 — Frontend App (http://localhost:5173)
npm run dev
```

Visit `http://localhost:5173` and verify integration health under **Settings** (`http://localhost:5173/app/settings`) or `GET http://localhost:4000/health`.

---

## Cloud Deployment

- **Frontend (Vercel)**: Deploys the Vite SPA using [vercel.json](vercel.json) client-route rewrites (`VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
- **Backend (Docker / Render)**: Built from [server/Dockerfile](server/Dockerfile) (`node:22-bookworm-slim` + `npx playwright install --with-deps chromium`, storing browsers at `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`). Configure `CORS_ORIGINS` and `FRONTEND_APP_URL` to match your deployed frontend origin.
- **GitHub App Production Setup**: Set **Callback URL** to `<API_ORIGIN>/api/v1/integrations/github/callback`, **Setup URL** to `<API_ORIGIN>/api/v1/integrations/github/setup`, enable **Request user authorization (OAuth) during installation**, and grant repository permissions `Contents: Read & write`, `Pull requests: Read & write`, and `Metadata: Read-only`.

---

## Testing & Verification Commands

Run all checks from the repository root (`AccesAble/`):

| Check | Command | Coverage |
| --- | --- | --- |
| **Backend Tests** | `npm --prefix server test` | Auth guards, SSRF rules, Playwright + axe-core scanning, interaction contracts, verification runner, archive sandbox, deletion service, PDF export, GitHub App flows (`server/test/*.test.ts`) |
| **Backend Lint** | `npm --prefix server run lint` | `tsc --noEmit` inside `server/` |
| **Backend Build** | `npm --prefix server run build` | Compiles `server/src` to `server/dist` |
| **Frontend Lint** | `npm run lint` | `tsc --noEmit` across `src/` |
| **Frontend Build** | `npm run build` | `tsc -b && vite build` |

---

## Security & Epistemic Boundaries

<details>
<summary><strong>Security Controls</strong></summary>

- **Secret Isolation**: Gemini keys, Supabase service-role keys, and GitHub private keys stay strictly on the Express backend (`server/.env`) and are never sent to the browser.
- **JWT & RLS Enforcement**: Protected endpoints verify Supabase bearer tokens (`requireAuth`), scope queries by `user_id`, and rely on PostgreSQL Row Level Security.
- **SSRF Validation**: Target URLs undergo scheme, reserved hostname, DNS lookup, and private/loopback/link-local IP filtering in [server/src/lib/ssrf.ts](server/src/lib/ssrf.ts) before Chromium navigates.
- **Archive & Repo Sandbox**: ZIP extraction rejects zip-slip traversals and strips `.git/`, `.env*`, `.npmrc`, and `.yarnrc*`; isolated builds sanitize child environment variables and run with `--ignore-scripts`.
- **GitHub Token & PR Safety**: Single-use expiring CSRF state rows, `/user/installations` ownership checks, AES-256-GCM encrypted token caching, `X-Hub-Signature-256` HMAC verification, and PRs restricted to dedicated repair branches after verification passes.

</details>

<details>
<summary><strong>Epistemic & Functional Boundaries</strong></summary>

- **Not a Replacement for Real Screen Readers**: Playwright accessibility tree snapshots inspect computed browser semantics only—they are **not** audio recordings or validations of NVDA, JAWS, or VoiceOver output.
- **No Automated WCAG Certification**: Passing `axe-core`, built-in contracts, or 6-layer verification does **not** certify full WCAG `2.1`/`2.2` compliance across unvisited routes or subjective criteria.
- **Probabilistic AI Outputs**: Gemini explanations and repair patches include confidence scores and caveats and always require developer review and verification.
- **Archive Formats**: Upload validation accepts `.zip`, `.tar.gz`, and `.tgz`, while automated extraction and scanning currently execute on **`.zip`** archives only.

</details>

---

## Contributing & Disclosure

1. Keep changes focused and preserve RLS policies, secret isolation, and deterministic-vs-AI separation.
2. Add or update unit/integration tests in `server/test/` for any backend behavior changes.
3. Verify `npm run lint`, `npm run build`, `npm --prefix server run lint`, `npm --prefix server run build`, and `npm --prefix server test` before opening a PR.
4. Report suspected security vulnerabilities privately to the repository maintainers rather than opening public issues.

> **License**: No `LICENSE` file has been added to this repository yet; licensing terms are currently unspecified.

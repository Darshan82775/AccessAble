# AccessAble — Frontend Architecture & Design System Specification

> **AccessAble — Understand Accessibility. Repair with Confidence.**
> Tagline: *Make every interaction accessible.*

## 1. Workspace Assessment (Milestone 1 Baseline)

- **Initial State**: Empty workspace directory (`c:\Users\Darshan R\Desktop\projects\AccesAble`), Node `v26.13.0`, npm `11.20.0`.
- **Target Stack**: React 18, TypeScript 5.7, Vite 6, Tailwind CSS v4, Radix UI primitives (shadcn/ui conventions), Framer Motion 12, Lucide React, React Router v7.
- **Font Strategy**: Bundled `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` for deterministic rendering without external CDN failures.

## 2. Project Structure

```text
AccesAble/
├── index.html
├── package.json
├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
├── vite.config.ts
├── components.json
├── docs/
│   └── ARCHITECTURE.md
├── public/
│   └── favicon.svg
└── src/
    ├── main.tsx
    ├── App.tsx
    ├── index.css
    ├── types/               # Domain models, API envelopes, UI state types
    ├── config/              # Navigation registry, env config, WCAG 2.2 static taxonomy
    ├── services/            # Typed backend API service modules (no secrets in frontend)
    ├── state/               # AppStateContext & AuthContext (Supabase-ready boundaries)
    ├── hooks/               # Reusable hooks (title/announcer, reduced motion, media query, async resource, toasts)
    ├── lib/                 # Class utilities and client-side validation (URL, archive upload, repo slug)
    ├── components/
    │   ├── brand/           # AccessAble geometric mark & wordmark
    │   ├── ui/              # Accessible primitives (Button, Card, Dialog, Tabs, Select, Switch, Tooltip, DiffViewer, EmptyState, BackendNotice, Toasts)
    │   ├── motion/          # Reduced-motion-safe animation primitives & accessible Marquee
    │   ├── landing/         # Public landing page sections
    │   └── layout/          # Persistent AppShell, AppSidebar, AppTopbar, PageHeader, RouteAnnouncer
    └── pages/
        ├── LandingPage.tsx
        └── app/             # 11 dedicated authenticated workspace pages + NotFoundPage
```

## 3. Design System

### Color Architecture (Midnight / Navy + Violet / Indigo / Electric Blue)
- **Canvas**: `#060913` (Deep Midnight)
- **Elevated Surface 1**: `#0B1020` (Sidebar, topbar, structural panels)
- **Elevated Surface 2**: `#11182D` (Cards, modals, interactive containers)
- **Elevated Surface 3**: `#17203A` (Hover / active surfaces)
- **Hairline Borders**: `rgba(148, 163, 184, 0.14)` resting, `rgba(129, 140, 248, 0.45)` active/focus
- **Text Hierarchy**: `#F1F5F9` primary (>14:1 contrast), `#94A3B8` secondary (>6.5:1 contrast), `#CBD5E1` body
- **Accents**: Indigo (`#6366F1`), Violet (`#8B5CF6`), Electric Blue (`#38BDF8`)
- **Semantic Status**:
  - Verified Pass: Emerald (`#34D399`) — *only displayed when backed by a real passing verification run*
  - Warning / Needs Revision: Amber (`#FBBF24`)
  - Critical / Failed: Rose (`#F87171`)
  - AI Suggestion / Unverified: Violet (`#A78BFA`) — *visually distinct from verified deterministic findings*

### Accessibility & Motion Standards
- Skip-to-content link, semantic `<header>`, `<nav>`, `<aside>`, `<main>`, `<footer>` landmarks.
- Live route announcer (`aria-live="polite"`) for SPA route transitions.
- Visible `2px` `:focus-visible` focus rings across all interactive elements.
- `prefers-reduced-motion: reduce` honored globally in CSS and via Framer Motion `<MotionConfig reducedMotion="user">`.

## 4. Routing & Component Architecture

- `/` — Public Landing Page (`LandingPage`)
- `/app` — Redirects to `/app/overview`
- `/app/overview` — `OverviewPage` (Telemetry summary, pending approvals, activity, quick actions)
- `/app/assessments/new` — `NewAssessmentPage` (URL, Source Archive upload, GitHub repository selector + configuration)
- `/app/projects` — `ProjectsPage` (Saved projects, latest assessment status, project history)
- `/app/issues` — `IssueExplorerPage` (Severity/WCAG/category filters, search, sort, evidence drawer)
- `/app/ai-insights` — `AIInsightsPage` (AI explanations vs verified findings, confidence metadata)
- `/app/screen-reader-lab` — `ScreenReaderLabPage` (Semantic tree, roles, headings, landmarks, live regions, explicit NVDA/JAWS/VoiceOver disclaimer)
- `/app/repairs` — `RepairWorkspacePage` (Side-by-side diff, explanation, side effects, verification plan, Approve/Reject/Request Revision lifecycle)
- `/app/verification` — `VerificationCentrePage` (Playwright, axe-core, keyboard, semantic, and functional regression gates)
- `/app/reports` — `ReportsHistoryPage` (Scan comparisons, resolved/persistent/new deltas, exportable reports)
- `/app/github` — `GitHubConnectionsPage` (GitHub App / OAuth connection state, repos, branches, PR workflow)
- `/app/settings` — `SettingsPage` (Account, preferences, integrations, security)

## 5. Dependencies

- **Runtime**: `react`, `react-dom`, `react-router-dom`, `framer-motion`, `lucide-react`, `clsx`, `tailwind-merge`, `class-variance-authority`, `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-select`, `@radix-ui/react-slot`, `@radix-ui/react-switch`, `@radix-ui/react-tabs`, `@radix-ui/react-tooltip`, `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`
- **Build/Dev**: `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `typescript`, `@types/react`, `@types/react-dom`

## 6. Backend Integration Boundaries (Milestone 2+ Targets)

All frontend services communicate exclusively through `src/services/apiClient.ts` (`VITE_API_BASE_URL`). No API keys or secrets exist in frontend code.

1. **Node.js + Express API Gateway**: Orchestrates scan jobs, repair lifecycle mutations, verification triggers, and report generation.
2. **Supabase PostgreSQL + Auth + Storage**: Persistent user accounts, JWT session verification, projects, assessments, issues, repair decisions, verification logs, and uploaded project archive storage.
3. **Playwright + axe-core Worker**: Executes headless browser accessibility audits, DOM/accessibility-tree extraction for Screen Reader Lab, keyboard focus traversal, and before/after verification suites.
4. **Gemini API (Server-Side Only)**: Generates human-impact explanations, confidence-scored remediation hypotheses, and candidate source patches with side-effect analysis and verification plans.
5. **GitHub API / GitHub App**: OAuth installation flow, branch listing, file tree retrieval, and pull-request creation upon developer repair approval.

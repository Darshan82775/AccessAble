-- AccessAble Initial Relational Schema & Row Level Security
-- Milestone 2: Persistent Supabase PostgreSQL foundation

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. User Profiles (1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'developer',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Projects
CREATE TABLE IF NOT EXISTS public.projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('url', 'archive', 'github')),
  target_url TEXT,
  repository_slug TEXT,
  default_branch TEXT,
  framework TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. GitHub Connections (Priority 3 integration record)
CREATE TABLE IF NOT EXISTS public.github_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  installation_id TEXT NOT NULL,
  account_login TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Assessments
CREATE TABLE IF NOT EXISTS public.assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('url', 'archive', 'github')),
  target_label TEXT NOT NULL,
  wcag_level TEXT NOT NULL CHECK (wcag_level IN ('2.1-AA', '2.2-AA', '2.2-AAA')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'inconclusive')),
  framework_detected TEXT,
  archive_storage_path TEXT,
  axe_version TEXT,
  playwright_version TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

-- 5. Issues (Confirmed findings with prioritisation & evidence)
CREATE TABLE IF NOT EXISTS public.issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL,
  title TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'serious', 'moderate', 'minor')),
  priority_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  priority_rationale JSONB NOT NULL DEFAULT '[]'::jsonb,
  blocks_critical_task BOOLEAN NOT NULL DEFAULT FALSE,
  frequency_count INTEGER NOT NULL DEFAULT 1,
  finding_confidence NUMERIC(4,3) NOT NULL DEFAULT 1.0,
  category TEXT NOT NULL CHECK (category IN ('semantics', 'keyboard', 'contrast', 'forms', 'aria', 'media', 'structure')),
  wcag_criterion TEXT NOT NULL,
  wcag_level TEXT NOT NULL CHECK (wcag_level IN ('A', 'AA', 'AAA')),
  origin TEXT NOT NULL CHECK (origin IN ('deterministic_axe', 'deterministic_playwright', 'interaction_contract')),
  resolution_status TEXT NOT NULL DEFAULT 'open' CHECK (resolution_status IN ('open', 'repair_proposed', 'repair_approved', 'repair_rejected', 'verified_resolved')),
  selector TEXT NOT NULL,
  dom_snippet TEXT NOT NULL,
  page_url TEXT,
  file_path TEXT,
  line_number INTEGER,
  human_impact_summary TEXT NOT NULL DEFAULT '',
  affected_user_groups JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. AI Insights (Strictly separated Gemini interpretations)
CREATE TABLE IF NOT EXISTS public.ai_insights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  assessment_id UUID NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  model_name TEXT NOT NULL,
  confidence_score NUMERIC(4,3) NOT NULL CHECK (confidence_score >= 0 AND confidence_score <= 1),
  barrier_explanation TEXT NOT NULL,
  affected_user_needs JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommended_approach TEXT NOT NULL,
  caveats JSONB NOT NULL DEFAULT '[]'::jsonb,
  supporting_evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Interaction Contracts (Reusable + project-specific definitions)
CREATE TABLE IF NOT EXISTS public.interaction_contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  component_type TEXT NOT NULL CHECK (component_type IN ('modal_dialog', 'dropdown_menu', 'dynamic_form', 'expandable_section', 'interactive_button', 'navigation_menu', 'dynamic_status_message')),
  name TEXT NOT NULL,
  initial_state TEXT NOT NULL,
  user_action TEXT NOT NULL,
  expected_transition TEXT NOT NULL,
  expected_focus TEXT NOT NULL,
  expected_feedback TEXT NOT NULL,
  is_builtin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Interaction Test Runs (Execution evidence)
CREATE TABLE IF NOT EXISTS public.interaction_test_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  contract_id UUID NOT NULL REFERENCES public.interaction_contracts(id) ON DELETE CASCADE,
  issue_id UUID REFERENCES public.issues(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pass', 'fail', 'inconclusive')),
  observed_behavior TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Screen Reader Results (Accessibility tree & semantic snapshot)
CREATE TABLE IF NOT EXISTS public.screen_reader_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  page_url TEXT NOT NULL,
  tree_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  landmarks JSONB NOT NULL DEFAULT '[]'::jsonb,
  headings JSONB NOT NULL DEFAULT '[]'::jsonb,
  focus_order JSONB NOT NULL DEFAULT '[]'::jsonb,
  live_regions JSONB NOT NULL DEFAULT '[]'::jsonb,
  form_errors JSONB NOT NULL DEFAULT '[]'::jsonb,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Repair Proposals (Append-only history; parent_proposal_id links revisions/alternatives)
CREATE TABLE IF NOT EXISTS public.repair_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  assessment_id UUID NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  parent_proposal_id UUID REFERENCES public.repair_proposals(id) ON DELETE SET NULL,
  file_path TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'tsx',
  lifecycle_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    lifecycle_status IN (
      'PENDING',
      'APPROVED',
      'REJECTED',
      'REVISION_REQUESTED',
      'APPLIED',
      'VERIFICATION_PASSED',
      'VERIFICATION_FAILED'
    )
  ),
  original_source TEXT NOT NULL,
  proposed_source TEXT NOT NULL,
  diff_patch TEXT NOT NULL,
  ai_explanation TEXT NOT NULL,
  expected_improvement TEXT NOT NULL,
  potential_side_effects JSONB NOT NULL DEFAULT '[]'::jsonb,
  verification_plan JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_confidence NUMERIC(4,3) NOT NULL DEFAULT 0.5 CHECK (ai_confidence >= 0 AND ai_confidence <= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Repair Decisions (Immutable decision audit log)
CREATE TABLE IF NOT EXISTS public.repair_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id UUID NOT NULL REFERENCES public.repair_proposals(id) ON DELETE CASCADE,
  issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  decided_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED', 'REVISION_REQUESTED')),
  reason_or_guidance TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Verification Runs
CREATE TABLE IF NOT EXISTS public.verification_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  proposal_id UUID REFERENCES public.repair_proposals(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  build_status TEXT NOT NULL DEFAULT 'not_run' CHECK (build_status IN ('not_run', 'running', 'passed', 'failed')),
  outcome TEXT NOT NULL DEFAULT 'inconclusive' CHECK (
    outcome IN (
      'fixed_and_verified',
      'partially_fixed',
      'unresolved',
      'verification_failed',
      'regression_detected',
      'inconclusive'
    )
  ),
  checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  before_after_comparison JSONB NOT NULL DEFAULT '{}'::jsonb,
  failure_details TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

-- 13. Reports
CREATE TABLE IF NOT EXISTS public.reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  baseline_assessment_id UUID REFERENCES public.assessments(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  storage_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. Activity Events
CREATE TABLE IF NOT EXISTS public.activity_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('assessment', 'repair_decision', 'verification', 'github', 'auth')),
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for common query paths
CREATE INDEX IF NOT EXISTS idx_projects_user ON public.projects(user_id);
CREATE INDEX IF NOT EXISTS idx_assessments_project ON public.assessments(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_assessment ON public.issues(assessment_id, priority_score DESC);
CREATE INDEX IF NOT EXISTS idx_repair_proposals_issue ON public.repair_proposals(issue_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_repair_decisions_proposal ON public.repair_decisions(proposal_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_verification_runs_assessment ON public.verification_runs(assessment_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_events_user ON public.activity_events(user_id, created_at DESC);

-- Automatic profile provisioning on Supabase Auth signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, email, display_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(COALESCE(NEW.email, ''), '@', 1))
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Row Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.github_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_insights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interaction_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interaction_test_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.screen_reader_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_events ENABLE ROW LEVEL SECURITY;

-- Policies
CREATE POLICY "profiles_self_access" ON public.profiles
  FOR ALL USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

CREATE POLICY "projects_owner_access" ON public.projects
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "github_connections_owner_access" ON public.github_connections
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "assessments_owner_access" ON public.assessments
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "issues_owner_access" ON public.issues
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "ai_insights_owner_access" ON public.ai_insights
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "interaction_contracts_read_builtin_or_owner" ON public.interaction_contracts
  FOR SELECT USING (is_builtin = TRUE OR auth.uid() = user_id);

CREATE POLICY "interaction_contracts_owner_write" ON public.interaction_contracts
  FOR ALL USING (auth.uid() = user_id AND is_builtin = FALSE)
  WITH CHECK (auth.uid() = user_id AND is_builtin = FALSE);

CREATE POLICY "interaction_test_runs_owner_access" ON public.interaction_test_runs
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "screen_reader_results_owner_access" ON public.screen_reader_results
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "repair_proposals_owner_access" ON public.repair_proposals
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "repair_decisions_owner_access" ON public.repair_decisions
  FOR ALL USING (auth.uid() = decided_by) WITH CHECK (auth.uid() = decided_by);

CREATE POLICY "verification_runs_owner_access" ON public.verification_runs
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "reports_owner_access" ON public.reports
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "activity_events_owner_access" ON public.activity_events
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Built-in Interaction Contract Definitions (Reference test specifications, NOT scan results)
INSERT INTO public.interaction_contracts (
  component_type, name, initial_state, user_action, expected_transition, expected_focus, expected_feedback, is_builtin
) VALUES
  (
    'modal_dialog',
    'Modal Dialog Focus & Escape Contract',
    'Dialog closed; trigger button focused',
    'Activate trigger, Tab within dialog, press Escape',
    'Dialog becomes visible on trigger and closes on Escape',
    'Focus moves into dialog on open and returns to trigger on Escape',
    'Dialog exposes role="dialog", aria-modal="true", and accessible name',
    TRUE
  ),
  (
    'dropdown_menu',
    'Dropdown Menu Keyboard Contract',
    'Menu collapsed; menu button focused',
    'Activate button, navigate items with ArrowDown/ArrowUp, press Escape',
    'Menu expands on activation and collapses on Escape or selection',
    'Focus enters menu items cleanly and returns to trigger on Escape',
    'Trigger exposes aria-expanded true/false and aria-controls',
    TRUE
  ),
  (
    'dynamic_status_message',
    'Dynamic Status Announcement Contract',
    'Live region idle prior to user action',
    'Activate state-changing button (e.g., Add to Cart / Save)',
    'Visual state updates reflect action completion',
    'Focus remains predictable without unexpected jump',
    'An aria-live="polite" or role="status" node updates with meaningful confirmation text',
    TRUE
  ),
  (
    'expandable_section',
    'Disclosure / Accordion Expansion Contract',
    'Section collapsed',
    'Activate disclosure button via Enter or Space',
    'Controlled panel becomes visible/hidden consistently',
    'Focus stays on disclosure trigger or moves intentionally',
    'Trigger updates aria-expanded state matching panel visibility',
    TRUE
  ),
  (
    'dynamic_form',
    'Form Error Identification & Focus Contract',
    'Form empty or containing invalid input',
    'Submit form via keyboard',
    'Validation prevents invalid submission and surfaces error summary/inline errors',
    'Focus moves to error summary or first invalid control',
    'Invalid fields expose aria-invalid="true" and aria-describedby linked to error text',
    TRUE
  )
ON CONFLICT DO NOTHING;

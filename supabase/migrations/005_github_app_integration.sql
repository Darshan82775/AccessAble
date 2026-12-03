-- AccessAble GitHub App Integration Migration
-- Supports GitHub App installations, CSRF OAuth state binding,
-- encrypted server-only installation token caching, branch-scoped assessments, and PR tracking.

-- 1. Extend github_connections with App installation lifecycle & permissions metadata
ALTER TABLE public.github_connections
  ADD COLUMN IF NOT EXISTS app_id TEXT,
  ADD COLUMN IF NOT EXISTS account_type TEXT NOT NULL DEFAULT 'User',
  ADD COLUMN IF NOT EXISTS repository_selection TEXT NOT NULL DEFAULT 'selected' CHECK (repository_selection IN ('all', 'selected')),
  ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked', 'disconnected')),
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_github_connections_user_installation
  ON public.github_connections (user_id, installation_id);

CREATE INDEX IF NOT EXISTS idx_github_connections_installation_id
  ON public.github_connections (installation_id);

-- 2. Server-only CSRF OAuth state store (NO anon/authenticated policies)
CREATE TABLE IF NOT EXISTS public.github_oauth_states (
  state TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  redirect_after TEXT NOT NULL DEFAULT '/app/github',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE public.github_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.github_oauth_states FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.github_oauth_states TO service_role;

-- 3. Server-only encrypted GitHub App installation token cache (NO anon/authenticated policies)
CREATE TABLE IF NOT EXISTS public.github_installation_tokens (
  installation_id TEXT PRIMARY KEY,
  access_token_encrypted TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.github_installation_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.github_installation_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.github_installation_tokens TO service_role;

-- 4. Track GitHub repo/branch/commit/PR metadata across projects, assessments, and repair proposals
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS github_installation_id TEXT;

ALTER TABLE public.assessments
  ADD COLUMN IF NOT EXISTS repository_slug TEXT,
  ADD COLUMN IF NOT EXISTS branch TEXT,
  ADD COLUMN IF NOT EXISTS commit_sha TEXT;

ALTER TABLE public.repair_proposals
  ADD COLUMN IF NOT EXISTS branch_name TEXT,
  ADD COLUMN IF NOT EXISTS pr_number INTEGER,
  ADD COLUMN IF NOT EXISTS pr_url TEXT,
  ADD COLUMN IF NOT EXISTS pr_status TEXT NOT NULL DEFAULT 'none' CHECK (pr_status IN ('none', 'draft', 'open', 'merged', 'closed'));

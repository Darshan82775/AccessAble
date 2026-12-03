-- AccessAble Non-Destructive Project Deduplication & Identity Hardening
-- Safely merges duplicate URL project rows created before project identity lookup
-- WITHOUT deleting any assessments, issues, insights, snapshots, or activity history.

-- 1. Re-parent assessments, issues, and activity_events from duplicate URL projects to the earliest project per (user_id, target_url)
WITH canonical_projects AS (
  SELECT DISTINCT ON (user_id, lower(regexp_replace(coalesce(target_url, ''), '/+$', '')))
    id AS primary_id,
    user_id,
    lower(regexp_replace(coalesce(target_url, ''), '/+$', '')) AS norm_url
  FROM public.projects
  WHERE source_type = 'url' AND target_url IS NOT NULL
  ORDER BY user_id, lower(regexp_replace(coalesce(target_url, ''), '/+$', '')), created_at ASC
),
duplicates AS (
  SELECT p.id AS dup_id, c.primary_id
  FROM public.projects p
  JOIN canonical_projects c
    ON p.user_id = c.user_id
   AND lower(regexp_replace(coalesce(p.target_url, ''), '/+$', '')) = c.norm_url
  WHERE p.source_type = 'url' AND p.id <> c.primary_id
)
UPDATE public.assessments a
SET project_id = d.primary_id
FROM duplicates d
WHERE a.project_id = d.dup_id;

WITH canonical_projects AS (
  SELECT DISTINCT ON (user_id, lower(regexp_replace(coalesce(target_url, ''), '/+$', '')))
    id AS primary_id,
    user_id,
    lower(regexp_replace(coalesce(target_url, ''), '/+$', '')) AS norm_url
  FROM public.projects
  WHERE source_type = 'url' AND target_url IS NOT NULL
  ORDER BY user_id, lower(regexp_replace(coalesce(target_url, ''), '/+$', '')), created_at ASC
),
duplicates AS (
  SELECT p.id AS dup_id, c.primary_id
  FROM public.projects p
  JOIN canonical_projects c
    ON p.user_id = c.user_id
   AND lower(regexp_replace(coalesce(p.target_url, ''), '/+$', '')) = c.norm_url
  WHERE p.source_type = 'url' AND p.id <> c.primary_id
)
UPDATE public.issues i
SET project_id = d.primary_id
FROM duplicates d
WHERE i.project_id = d.dup_id;

WITH canonical_projects AS (
  SELECT DISTINCT ON (user_id, lower(regexp_replace(coalesce(target_url, ''), '/+$', '')))
    id AS primary_id,
    user_id,
    lower(regexp_replace(coalesce(target_url, ''), '/+$', '')) AS norm_url
  FROM public.projects
  WHERE source_type = 'url' AND target_url IS NOT NULL
  ORDER BY user_id, lower(regexp_replace(coalesce(target_url, ''), '/+$', '')), created_at ASC
),
duplicates AS (
  SELECT p.id AS dup_id, c.primary_id
  FROM public.projects p
  JOIN canonical_projects c
    ON p.user_id = c.user_id
   AND lower(regexp_replace(coalesce(p.target_url, ''), '/+$', '')) = c.norm_url
  WHERE p.source_type = 'url' AND p.id <> c.primary_id
)
UPDATE public.activity_events ev
SET project_id = d.primary_id
FROM duplicates d
WHERE ev.project_id = d.dup_id;

-- 2. Remove now-empty duplicate project rows (assessments/issues/events remain preserved on primary_id)
DELETE FROM public.projects p
WHERE p.source_type = 'url'
  AND p.target_url IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.assessments a WHERE a.project_id = p.id)
  AND EXISTS (
    SELECT 1 FROM public.projects p2
    WHERE p2.user_id = p.user_id
      AND p2.source_type = 'url'
      AND lower(regexp_replace(coalesce(p2.target_url, ''), '/+$', '')) = lower(regexp_replace(coalesce(p.target_url, ''), '/+$', ''))
      AND p2.id <> p.id
      AND p2.created_at <= p.created_at
  );

-- 3. Enforce unique URL project identity per user (preserving distinct paths/query strings)
CREATE UNIQUE INDEX IF NOT EXISTS uniq_projects_user_url
  ON public.projects (user_id, (regexp_replace(target_url, '/+$', '')))
  WHERE source_type = 'url' AND target_url IS NOT NULL;

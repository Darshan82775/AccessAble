-- AccessAble Transactional Deletion Procedures (Service-Role Only)
-- Ensures atomic permanent deletion of projects or individual assessments
-- with active-run protection and minimal non-identifying security audit events.

CREATE OR REPLACE FUNCTION public.delete_project_transactional(
  p_user_id UUID,
  p_project_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_project_id UUID;
  v_active_count INTEGER;
  v_assessments_count INTEGER;
BEGIN
  SELECT id INTO v_project_id
  FROM public.projects
  WHERE id = p_project_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT COUNT(*) INTO v_active_count
  FROM public.assessments
  WHERE project_id = p_project_id
    AND user_id = p_user_id
    AND status IN ('queued', 'running');

  IF v_active_count > 0 THEN
    RAISE EXCEPTION 'ASSESSMENT_IN_PROGRESS' USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*) INTO v_assessments_count
  FROM public.assessments
  WHERE project_id = p_project_id AND user_id = p_user_id;

  DELETE FROM public.activity_events
  WHERE user_id = p_user_id AND project_id = p_project_id;

  DELETE FROM public.projects
  WHERE id = p_project_id AND user_id = p_user_id;

  -- Minimal security audit entry without retaining deleted project name, URL, or content
  INSERT INTO public.activity_events (user_id, project_id, event_type, summary, metadata)
  VALUES (
    p_user_id,
    NULL,
    'auth',
    'Security audit: permanent project deletion completed.',
    jsonb_build_object('action', 'project_deleted', 'assessmentsRemoved', v_assessments_count)
  );

  RETURN jsonb_build_object(
    'deletedProjectId', p_project_id,
    'deletedAssessmentsCount', v_assessments_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_assessment_transactional(
  p_user_id UUID,
  p_assessment_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_project_id UUID;
  v_status TEXT;
  v_remaining_latest UUID;
BEGIN
  SELECT project_id, status INTO v_project_id, v_status
  FROM public.assessments
  WHERE id = p_assessment_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_status IN ('queued', 'running') THEN
    RAISE EXCEPTION 'ASSESSMENT_IN_PROGRESS' USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.activity_events
  WHERE user_id = p_user_id
    AND metadata->>'assessmentId' = p_assessment_id::text;

  DELETE FROM public.assessments
  WHERE id = p_assessment_id AND user_id = p_user_id;

  SELECT id INTO v_remaining_latest
  FROM public.assessments
  WHERE project_id = v_project_id AND user_id = p_user_id
  ORDER BY created_at DESC
  LIMIT 1;

  UPDATE public.projects
  SET updated_at = NOW()
  WHERE id = v_project_id AND user_id = p_user_id;

  -- Minimal security audit entry without retaining deleted target URL or findings
  INSERT INTO public.activity_events (user_id, project_id, event_type, summary, metadata)
  VALUES (
    p_user_id,
    NULL,
    'auth',
    'Security audit: permanent assessment deletion completed.',
    jsonb_build_object('action', 'assessment_deleted')
  );

  RETURN jsonb_build_object(
    'deletedAssessmentId', p_assessment_id,
    'projectId', v_project_id,
    'remainingLatestAssessmentId', v_remaining_latest
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_project_transactional(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_assessment_transactional(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_project_transactional(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_assessment_transactional(UUID, UUID) TO service_role;

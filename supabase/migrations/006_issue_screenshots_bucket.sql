-- AccessAble Dedicated Issue & Verification Screenshots Storage Bucket (Migration 006)
-- Required so Supabase Storage accepts compressed JPEG evidence payloads without
-- altering MIME restrictions on project-archives or reports.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'issue-screenshots',
  'issue-screenshots',
  FALSE,
  524288,
  ARRAY['image/jpeg']
)
ON CONFLICT (id) DO UPDATE
SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "users_own_issue_screenshots" ON storage.objects;
CREATE POLICY "users_own_issue_screenshots" ON storage.objects
  FOR ALL
  USING (
    bucket_id = 'issue-screenshots'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'issue-screenshots'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- AccessAble Supabase Storage Buckets & Access Policies

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'project-archives',
    'project-archives',
    FALSE,
    52428800,
    ARRAY['application/zip', 'application/x-zip-compressed', 'application/gzip', 'application/x-tar']
  ),
  (
    'reports',
    'reports',
    FALSE,
    20971520,
    ARRAY['application/json', 'text/csv', 'application/pdf']
  )
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "users_own_archives" ON storage.objects
  FOR ALL
  USING (
    bucket_id = 'project-archives'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'project-archives'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "users_own_reports" ON storage.objects
  FOR ALL
  USING (
    bucket_id = 'reports'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'reports'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

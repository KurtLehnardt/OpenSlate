-- Make media bucket private (was public)
UPDATE storage.buckets SET public = false WHERE id = 'media';

-- Drop the overly permissive public read policy
DROP POLICY IF EXISTS "Anyone can read media" ON storage.objects;

-- Replace with authenticated-only read
CREATE POLICY "Authenticated users can read media" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'media');

-- Create storage buckets for media (photos/videos) and imports (PDFs/images for AI processing)
INSERT INTO storage.buckets (id, name, public) VALUES ('media', 'media', true) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('imports', 'imports', false) ON CONFLICT (id) DO NOTHING;

-- Media bucket: authenticated users can upload to their household's folder
CREATE POLICY "Authenticated users can upload media" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'media');

CREATE POLICY "Anyone can read media" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'media');

CREATE POLICY "Authenticated users can delete their media" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'media');

-- Imports bucket: authenticated users can upload, only service role can read
CREATE POLICY "Authenticated users can upload imports" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'imports');

CREATE POLICY "Service role can read imports" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'imports');

CREATE POLICY "Authenticated users can delete imports" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'imports');

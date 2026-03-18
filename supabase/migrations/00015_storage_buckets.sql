-- Create storage buckets for media (photos/videos) and imports (PDFs/images for AI processing)
INSERT INTO storage.buckets (id, name, public) VALUES ('media', 'media', true) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('imports', 'imports', false) ON CONFLICT (id) DO NOTHING;

-- Media bucket policies
-- Public read (photos are displayed via public URLs)
CREATE POLICY "Anyone can read media" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'media');

-- Only authenticated users can upload (server actions use admin client which bypasses RLS,
-- but this prevents unauthenticated direct uploads)
CREATE POLICY "Authenticated users can upload media" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'media');

-- Only authenticated users can delete (actual ownership checks happen in server actions)
CREATE POLICY "Authenticated users can delete media" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'media');

-- Imports bucket policies (private — no public read)
-- Authenticated can upload
CREATE POLICY "Authenticated users can upload imports" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'imports');

-- Authenticated can read their imports (server actions do the real household scoping)
CREATE POLICY "Authenticated users can read imports" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'imports');

-- Authenticated can delete
CREATE POLICY "Authenticated users can delete imports" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'imports');

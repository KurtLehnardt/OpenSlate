import type { NextConfig } from "next";

const isVercel = process.env.VERCEL === '1'

/**
 * Supabase Storage host, derived from the public project URL so that preview /
 * staging / production each authorise their own bucket host without a code change.
 *
 * `next/image` rejects any remote URL whose host is not listed here, so this block
 * is a prerequisite for serving Supabase signed URLs (which carry a `?token=`
 * query string) through the image optimizer.
 */
function supabaseRemotePattern() {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!raw) return []
  try {
    const { hostname } = new URL(raw)
    return [
      {
        protocol: 'https' as const,
        hostname,
        pathname: '/storage/v1/**',
      },
    ]
  } catch {
    return []
  }
}

const nextConfig: NextConfig = {
  // On Vercel, output to repo root so the platform can find .next/
  // Locally, use default (apps/web/.next/) so CSS hot reload works
  ...(isVercel ? { distDir: '../../.next' } : {}),
  images: {
    remotePatterns: [
      ...supabaseRemotePattern(),
      // Google Photos / Google user content (photo picker + screensaver sources)
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      { protocol: 'https', hostname: '*.googleusercontent.com' },
    ],
    // The wall display is the largest target; no point generating anything wider.
    deviceSizes: [640, 828, 1080, 1200, 1920],
    imageSizes: [64, 128, 256, 384],
    minimumCacheTTL: 60 * 60 * 24 * 30,
  },
  async headers() {
    return [
      {
        // Self-hosted OCR engine, worker and English data (see scripts/copy-ocr-assets.mjs).
        // Same-origin, large and rarely changing: let the browser keep them.
        source: '/ocr/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=86400' }],
      },
    ]
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
};

export default nextConfig;

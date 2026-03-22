import type { NextConfig } from "next";

const isVercel = process.env.VERCEL === '1'

const nextConfig: NextConfig = {
  // On Vercel, output to repo root so the platform can find .next/
  // Locally, use default (apps/web/.next/) so CSS hot reload works
  ...(isVercel ? { distDir: '../../.next' } : {}),
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
};

export default nextConfig;

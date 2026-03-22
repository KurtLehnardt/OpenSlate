import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: '../../.next', // Output to repo root so Vercel can find it
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
};

export default nextConfig;

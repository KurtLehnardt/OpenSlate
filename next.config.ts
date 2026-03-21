import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
  // Next 16 defaults to Turbopack which has a known issue with server action
  // imports in client components losing their module factory during HMR.
  turbopack: false,
};

export default nextConfig;

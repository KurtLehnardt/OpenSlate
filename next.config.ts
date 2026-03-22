import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
    turbo: {
      unstablePersistentCaching: false,
    },
  },
};

export default nextConfig;

import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['mongoose', 'bcryptjs'],
  typescript: { ignoreBuildErrors: false },
};

export default nextConfig;

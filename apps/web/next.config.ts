import type { NextConfig } from 'next';
import { getWebEnvironment, loadWorkspaceEnv } from '@saithoon/config';

loadWorkspaceEnv();
const env = getWebEnvironment();

const config: NextConfig = {
  poweredByHeader: false,
  // Resolve metadata/access decisions before sending headers for catalog SEO.
  // No root loading boundary: missing products and slug redirects retain 404/308.
  htmlLimitedBots: /.*/,
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${env.API_INTERNAL_URL}/api/:path*`,
      },
    ];
  },
  // Limit build workers for the 8 GB development target.
  experimental: { cpus: 2 },
};

export default config;

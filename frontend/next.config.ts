import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: { remotePatterns: [{ protocol: 'https', hostname: '**' }] },
  // Rainy Day, the money game: one self-contained file in public/. Unlisted for
  // now (noindex in the file, no links to it).
  async rewrites() {
    return [{ source: '/play', destination: '/rainy-day.html' }]
  },
};

export default nextConfig;

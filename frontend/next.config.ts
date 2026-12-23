import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: { remotePatterns: [{ protocol: 'https', hostname: '**' }] },
  // Rainy Day, the money game: one self-contained file in public/, open to
  // everyone. Link to it with <a>, not <Link>: it isn't a Next page.
  async rewrites() {
    return [{ source: '/play', destination: '/rainy-day.html' }]
  },
};

export default nextConfig;

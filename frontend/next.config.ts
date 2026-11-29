import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// Edge (Docker Compose): Caddy routes /api and /health to FastAPI, so no rewrites are needed.
// Dev (`pnpm dev`) and cloud demo (Vercel): set API_ORIGIN so the browser stays same-origin
// (cookies stay first-party and no CORS is needed). PLAN.md §3.2.
const apiOrigin = process.env.API_ORIGIN?.replace(/\/$/, "");
const localApi = /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(apiOrigin ?? "");

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  env: {NEXT_PUBLIC_ROLL_VIDEO_UPLOADS: process.env.VERCEL === "1" ? "false" : "true"},
  // The local proxy has to pass a full MP4 through and wait for the shared DB write.
  ...(localApi && {experimental: {proxyClientMaxBodySize: "100mb", proxyTimeout: 15 * 60 * 1000}}),
  async rewrites() {
    if (!apiOrigin) return [];
    return [
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
      { source: "/health", destination: `${apiOrigin}/health` },
    ];
  },
};

export default createNextIntlPlugin("./src/i18n/request.ts")(nextConfig);

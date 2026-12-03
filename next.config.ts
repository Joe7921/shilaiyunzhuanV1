import type { NextConfig } from "next";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const nextConfig: NextConfig = {
  outputFileTracingRoot: dirname(fileURLToPath(import.meta.url)),
  // Keep the existing global stylesheet import order during the hosting move.
  experimental: { cssChunking: "strict" },
};

export default nextConfig;

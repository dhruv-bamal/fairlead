import { join } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page is private and rendered per request, so page caching stays off.
  transpilePackages: ["@fairlead/core"],
  poweredByHeader: false,
  turbopack: {
    root: join(import.meta.dirname, "../.."),
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
      ],
    },
  ],
};

export default nextConfig;

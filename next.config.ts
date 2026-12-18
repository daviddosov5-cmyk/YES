import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// The build id comes from public/version.json written right before `next build`.
// It is embedded into the client bundle so the app can compare itself with the deployed site.
let appBuildId = "";
if (process.env.NODE_ENV === "production") {
  try {
    const versionFile = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "public", "version.json"), "utf8"),
    ) as { buildId?: unknown };
    if (typeof versionFile.buildId === "string") appBuildId = versionFile.buildId;
  } catch {
    // Without version.json the update check stays disabled instead of blocking the app.
  }
}

const nextConfig: NextConfig = {
  output: "export",
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
  env: {
    NEXT_PUBLIC_APP_BUILD_ID: appBuildId,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

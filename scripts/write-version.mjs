// Writes the build identifier used by the mandatory update check.
// The same id is embedded into the client bundle through next.config.ts.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let buildId = (process.env.NEXT_PUBLIC_BUILD_ID ?? "").trim();

if (!buildId) {
  try {
    buildId = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // Not a git checkout — fall back to a unique local id below.
  }
}

if (!buildId) buildId = `local-${Date.now().toString(36)}`;

const version = { buildId, builtAt: new Date().toISOString() };
mkdirSync(path.join(root, "public"), { recursive: true });
writeFileSync(path.join(root, "public", "version.json"), `${JSON.stringify(version, null, 2)}\n`, "utf8");
console.log(`version.json ready: ${buildId}`);

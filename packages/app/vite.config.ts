import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const HERE = path.dirname(fileURLToPath(import.meta.url))

// The commit of the build, for Setting, About. "with changes" when the
// working tree has changes that are not committed.
function buildCommit(): string {
  try {
    const git = (...args: string[]): string => execFileSync("git", args, { cwd: HERE, encoding: "utf8" }).trim()
    const head = git("rev-parse", "--short", "HEAD")
    return git("status", "--porcelain") === "" ? head : `${head} with changes`
  } catch {
    return "unknown"
  }
}

const PACKAGE = JSON.parse(readFileSync(path.join(HERE, "package.json"), "utf8")) as { version: string }

export default defineConfig({
  define: {
    __X_HABIT_VERSION__: JSON.stringify(PACKAGE.version),
    __X_HABIT_COMMIT__: JSON.stringify(buildCommit()),
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
})

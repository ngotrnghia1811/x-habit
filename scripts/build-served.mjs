// Rebuilds packages/app/dist from this checkout. The hub serves that folder (Q-A 40.8).
// Run it after each checked commit: scripts/dev/cleanenv.sh pnpm -s run build:served
//
// - The build goes into a side folder first. A rename then swaps it in, so the hub never serves a half-empty folder.
//   WHY: a phone that asks for the service worker file during a gap would get a 404 and could drop its worker.
// - The hub reads the files at each request. It needs no restart. A phone shows its update button at its next check.
// - The commit of HEAD is in the build, so each commit gives a new build id. The id is the hash in service-worker.js.
// - The side folder is named ".served-build/dist" because .gitignore ignores every folder named dist.
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const APP = path.join(ROOT, "packages", "app")
const DIST = path.join(APP, "dist")
const SIDE = path.join(APP, ".served-build")
const NEXT = path.join(SIDE, "dist")
const OLD = path.join(SIDE, "old", "dist")

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim()

try {
  const head = git("rev-parse", "--short", "HEAD")
  const dirty = git("status", "--porcelain") !== ""
  rmSync(SIDE, { recursive: true, force: true })
  execFileSync("pnpm", ["--filter", "@x-habit/app", "exec", "vite", "build", "--outDir", ".served-build/dist"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] })
  const worker = path.join(NEXT, "service-worker.js")
  if (!existsSync(path.join(NEXT, "index.html")) || !existsSync(worker)) throw new Error("The build has no index.html or no service-worker.js.")
  const id = /Build ([0-9a-f]+)\./.exec(readFileSync(worker, "utf8"))?.[1] ?? "unknown"
  mkdirSync(path.dirname(OLD), { recursive: true })
  try {
    if (existsSync(DIST)) renameSync(DIST, OLD)
    renameSync(NEXT, DIST)
  } catch (error) {
    // Put the old build back, so the hub still serves a whole build.
    if (!existsSync(DIST) && existsSync(OLD)) renameSync(OLD, DIST)
    throw error
  }
  rmSync(SIDE, { recursive: true, force: true })
  console.log(`Served build ${id} from commit ${head}${dirty ? " with changes" : ""}.`)
  if (dirty) console.log("The working tree has changes. Settings, About says \"with changes\". Commit first for a clean build.")
  console.log("packages/app/dist is replaced. The hub serves it from its next request. It needs no restart.")
} catch (error) {
  // The side folder is not in .gitignore. Remove it, but only when a whole build is in place, so the old build is never lost.
  if (existsSync(DIST)) rmSync(SIDE, { recursive: true, force: true })
  const detail = error && typeof error === "object" && "stderr" in error && error.stderr ? String(error.stderr).trim().split("\n").slice(-6).join("\n") : ""
  console.error(`build:served failed: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}${detail ? `\n${detail}` : ""}`)
  process.exitCode = 1
}

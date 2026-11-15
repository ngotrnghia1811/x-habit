#!/usr/bin/env node
// Adapted from x-pdf scripts/install-macs.mjs for this Mac only (Q-A 6.4).
// WHY a bundle: only HEAD goes into the build, never uncommitted files or .tls.
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const APP = "x-habit.app"

export function parseArgs(argv) {
  const options = { dest: "/Applications", restart: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--help") options.help = true
    else if (arg === "--restart") options.restart = true
    else if (arg === "--dest" && argv[i + 1] && !argv[i + 1].startsWith("--")) options.dest = path.resolve(argv[++i])
    else throw new Error(`Unknown or incomplete option: ${arg}. Use install-mac --help.`)
  }
  return options
}

// Stage on the destination filesystem. A failed final move restores the old app.
export function installBundle(built, folder) {
  const target = path.join(folder, APP)
  const backup = `${target}.previous`
  const staging = `${target}.installing`
  mkdirSync(folder, { recursive: true })
  rmSync(staging, { recursive: true, force: true })
  let movedOld = false
  try {
    execFileSync("ditto", [built, staging])
    if (existsSync(target)) {
      rmSync(backup, { recursive: true, force: true })
      renameSync(target, backup)
      movedOld = true
    }
    try {
      renameSync(staging, target)
    } catch (error) {
      if (movedOld && !existsSync(target)) renameSync(backup, target)
      throw error
    }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  return { target, backup: movedOld ? backup : "none" }
}

function run(command, args, cwd = ROOT) {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "true" }, timeout: 1_200_000 }).trim()
}

function isRunning(executable) {
  const pattern = `^${executable.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`
  try {
    return run("pgrep", ["-f", pattern]).length > 0
  } catch (error) {
    if (error.status === 1) return false
    throw error
  }
}

export async function main(argv) {
  let temp
  let phase = "options"
  let failed = false
  const row = (status, name, detail) => console.log(`${status} ${name} - ${detail}`)
  try {
    const options = parseArgs(argv)
    if (options.help) {
      console.log("Usage: pnpm install-mac [--dest <folder>] [--restart] [--help]\nBuild HEAD and install x-habit.app on this Mac.\n--dest <folder>  Replace /Applications with this folder.\n--restart        Quit the target app, then start it with open -g.\n--help           Print this help.\nKeep one backup, x-habit.app.previous. App data and hub data stay unchanged.")
      return 0
    }
    phase = "preflight"
    if (process.platform !== "darwin" || process.arch !== "arm64") throw new Error("The installer needs an arm64 Mac.")
    const versions = `${run("node", ["--version"])}, pnpm ${run("pnpm", ["--version"])}`
    temp = mkdtempSync(path.join(process.env.X_HABIT_TMP_DIR || os.tmpdir(), "x-habit-install-"))
    row("PASS", phase, versions)

    phase = "source"
    const head = run("git", ["rev-parse", "HEAD"])
    const bundle = path.join(temp, "source.bundle")
    const source = path.join(temp, "src")
    run("git", ["bundle", "create", bundle, "HEAD"])
    run("git", ["clone", "-q", bundle, source])
    run("git", ["checkout", "-q", head], source)
    if (run("git", ["rev-parse", "HEAD"], source) !== head) throw new Error("The clone does not match HEAD.")
    row("PASS", phase, `commit ${head}. Uncommitted files are not in this build.`)

    phase = "build"
    run("pnpm", ["install", "--frozen-lockfile"], source)
    run("pnpm", ["--filter", "@x-habit/app", "build"], source)
    run("pnpm", ["--filter", "@x-habit/desktop", "build"], source)
    const desktop = path.join(source, "packages", "desktop")
    run("pnpm", ["exec", "electron-builder", "--mac", "--dir", "--arm64", "--publish", "never"], desktop)
    const built = path.join(desktop, "release", "mac-arm64", APP)
    const plist = path.join(built, "Contents", "Info.plist")
    if (run("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", plist]) !== "com.x-habit.app") throw new Error("The built app has the wrong identifier.")
    row("PASS", phase, "unsigned arm64 app with its own web build")

    phase = "running"
    const executable = path.join(options.dest, APP, "Contents", "MacOS", "x-habit")
    if (isRunning(executable)) {
      if (!options.restart) {
        row("SKIP", phase, "The target app runs. Quit it, or use --restart.")
        failed = true
        return 1
      }
      const pids = run("pgrep", ["-f", `^${executable.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`]).split("\n")
      for (const pid of pids) process.kill(Number(pid), "SIGTERM")
      const deadline = Date.now() + 15_000
      while (isRunning(executable) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 250))
      if (isRunning(executable)) throw new Error("The running app did not quit.")
      row("PASS", phase, "The target app quit.")
    } else row("PASS", phase, "The target app is not running.")

    phase = "install"
    const installed = installBundle(built, options.dest)
    row("PASS", phase, `${installed.target}, backup ${installed.backup}`)
    phase = "start"
    if (options.restart) {
      // WHY both switches: open -g alone does not stop the window from taking focus.
      run("open", ["-g", installed.target, "--args", "--no-focus"])
      row("PASS", phase, "Started without focus.")
    } else row("SKIP", phase, "No --restart. Nothing opens.")
  } catch (error) {
    failed = true
    const detail = error.stderr?.toString().trim().split("\n").slice(-8).join(" | ") || error.message
    row("FAIL", phase, detail)
  } finally {
    if (temp) {
      try {
        rmSync(temp, { recursive: true, force: true })
        row("PASS", "cleanup", "Removed the temporary build.")
      } catch (error) {
        failed = true
        row("FAIL", "cleanup", error.message)
      }
    }
    if (failed || phase !== "options") console.log(failed ? "FAIL" : "PASS")
  }
  return failed ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2))

import { afterEach, describe, expect, it, vi } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

vi.mock("node:fs", async (original) => {
  const actual = await original()
  return { ...actual, renameSync: vi.fn(actual.renameSync) }
})
import { renameSync } from "node:fs"
import { installBundle, parseArgs } from "../../../scripts/install-mac.mjs"

const folders = []
afterEach(() => {
  vi.mocked(renameSync).mockClear()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

function fixture() {
  const root = mkdtempSync(path.join(process.env.X_HABIT_TMP_DIR || os.tmpdir(), "desktop-install-"))
  folders.push(root)
  const built = path.join(root, "built.app")
  const dest = path.join(root, "Applications")
  mkdirSync(built)
  mkdirSync(dest)
  writeFileSync(path.join(built, "version"), "new")
  return { built, dest, target: path.join(dest, "x-habit.app") }
}

describe("Mac installer", () => {
  it("accepts only the three documented options", () => {
    expect(parseArgs([])).toEqual({ dest: "/Applications", restart: false, help: false })
    expect(parseArgs(["--help", "--restart", "--dest", "/tmp/dest"])).toEqual({ dest: "/tmp/dest", restart: true, help: true })
    for (const args of [["--dest"], ["--dest", "--restart"], ["--host", "my-mini"]]) expect(() => parseArgs(args)).toThrow()
  })
  it("installs into a temp destination and keeps one backup", () => {
    const { built, dest, target } = fixture()
    installBundle(built, dest)
    expect(readFileSync(path.join(target, "version"), "utf8")).toBe("new")
    writeFileSync(path.join(built, "version"), "newer")
    installBundle(built, dest)
    expect(readFileSync(path.join(`${target}.previous`, "version"), "utf8")).toBe("new")
    installBundle(built, dest)
    expect(readFileSync(path.join(`${target}.previous`, "version"), "utf8")).toBe("newer")
    expect(existsSync(`${target}.installing`)).toBe(false)
  })
  it("restores the old app when the final move fails", () => {
    const { built, dest, target } = fixture()
    mkdirSync(target)
    writeFileSync(path.join(target, "version"), "old")
    const realRename = vi.mocked(renameSync).getMockImplementation()
    vi.mocked(renameSync).mockImplementationOnce(realRename).mockImplementationOnce(() => { throw new Error("move failed") })
    expect(() => installBundle(built, dest)).toThrow("move failed")
    expect(readFileSync(path.join(target, "version"), "utf8")).toBe("old")
    expect(existsSync(`${target}.installing`)).toBe(false)
  })
})

import { beforeEach, describe, expect, it, vi } from "vitest"
import { mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"

vi.mock("electron", () => ({ protocol: {} }))
import { appFile, contentSecurityPolicy, isAppPage } from "../src/main/app-protocol"
import { hubHost, hubPort } from "../src/main/hub-address"
import { DEFAULT_WINDOW_COLOR, isWindowColor, loadWindowColor, parseWindowColor, saveWindowColor } from "../src/main/window-color"

describe("desktop shell", () => {
  beforeEach(() => { vi.unstubAllEnvs() })
  it("uses loopback, with a checked port for isolated checks", () => {
    vi.stubEnv("X_HABIT_HTTP_PORT", "")
    expect(hubHost(hubPort())).toBe("127.0.0.1:17037")
    expect(hubHost(hubPort("17097"))).toBe("127.0.0.1:17097")
    for (const value of ["0", "65536", "-1", "1.5", "NaN", "17097/evil"]) expect(() => hubPort(value)).toThrow()
  })
  it("serves only files within the app origin and build folder", () => {
    expect(appFile("/build", "x-habit://app/")).toBe("/build/index.html")
    expect(appFile("/build", "x-habit://app/assets/a.js")).toBe("/build/assets/a.js")
    for (const url of ["x-habit://other/", "https://app/", "x-habit://app.evil/", "x-habit://user@app/", "x-habit://app/%2e%2e%2fsecret", "x-habit://app/%zz"]) {
      expect(appFile("/build", url)).toBeNull()
    }
    expect(isAppPage("not a URL")).toBe(false)
  })
  it("limits connections to the local hub", () => {
    expect(contentSecurityPolicy("127.0.0.1:17097")).toContain("connect-src 'self' http://127.0.0.1:17097 ws://127.0.0.1:17097 https://api.open-meteo.com https://geocoding-api.open-meteo.com;")
    expect(contentSecurityPolicy("127.0.0.1:17097")).toContain("object-src 'none'")
  })
  it("opens only the two weather hosts besides the hub", () => {
    const hosts = /connect-src ([^;]*)/.exec(contentSecurityPolicy("127.0.0.1:17097"))![1]!.split(" ")
    expect(hosts).toEqual(["'self'", "http://127.0.0.1:17097", "ws://127.0.0.1:17097", "https://api.open-meteo.com", "https://geocoding-api.open-meteo.com"])
  })
  it("keeps the window color and handles broken files", () => {
    expect(parseWindowColor(null)).toBe(DEFAULT_WINDOW_COLOR)
    for (const text of ["{", "null", "{}", '{"color":"red"}']) expect(parseWindowColor(text)).toBe(DEFAULT_WINDOW_COLOR)
    expect(isWindowColor("#09090b")).toBe(true)
    expect(isWindowColor("url(file:///x)")).toBe(false)
    const dir = mkdtempSync(path.join(process.env["X_HABIT_TMP_DIR"] || os.tmpdir(), "desktop-color-"))
    try {
      const file = path.join(dir, "window-color.json")
      expect(loadWindowColor(file)).toBe(DEFAULT_WINDOW_COLOR)
      saveWindowColor(file, "#09090b")
      expect(loadWindowColor(file)).toBe("#09090b")
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

import { describe, expect, it } from "vitest"
import { matchesSetting, syncRow } from "./settings-window"
import type { SyncView } from "../sync/room-link"

describe("Settings rows", () => {
  it("matches case-insensitive labels, synonyms, and all query words", () => {
    expect(matchesSetting("  SIZE  font ", "Display Text size font reading")).toBe(true)
    expect(matchesSetting("zoom", "Goal Bar zoom scale progress")).toBe(true)
    expect(matchesSetting("hub", "Sync address hub connection")).toBe(true)
    expect(matchesSetting("", "Theme")).toBe(true)
    expect(matchesSetting("size missing", "Text size font")).toBe(false)
    expect(matchesSetting('<script>"', "Theme appearance")).toBe(false)
  })

  it("keeps Sync test ids and escapes the hub address", () => {
    const sync = { state: "offline", address: '<img src=x onerror="bad">' } as SyncView
    const html = syncRow(sync)
    expect(html).toContain('data-testid="sync-row"')
    expect(html).toContain('data-testid="sync-state" data-state="offline"')
    expect(html).toContain("Offline")
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
  })
})

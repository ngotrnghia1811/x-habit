import { describe, expect, it } from "vitest"
import { hubUrl, syncLine, syncState } from "./hub-url"

const at = (url: string): { protocol: string; host: string; search: string } => {
  const u = new URL(url)
  return { protocol: u.protocol, host: u.host, search: u.search }
}

describe("hub URL", () => {
  it("uses the origin of the page in a production build", () => {
    expect(hubUrl(at("https://192.0.2.237:17038/"), true)).toBe("wss://192.0.2.237:17038/sync")
    expect(hubUrl(at("http://127.0.0.1:17037/index.html"), true)).toBe("ws://127.0.0.1:17037/sync")
  })

  it("uses the local hub in the Mac app", () => {
    expect(hubUrl(at("x-habit://app/"), true)).toBe("ws://127.0.0.1:17037/sync")
    expect(hubUrl(at("x-habit://app/?hub=off"), true)).toBeNull()
    expect(hubUrl(at("x-habit://other/"), true)).toBeNull()
  })

  it("is off in the dev server, with ?hub=off, and on another scheme", () => {
    expect(hubUrl(at("http://localhost:5173/"), false)).toBeNull()
    expect(hubUrl(at("http://127.0.0.1:51000/?hub=off"), true)).toBeNull()
    expect(hubUrl(at("file:///index.html"), true)).toBeNull()
  })
})

describe("sync state", () => {
  it("gives Off, Offline, Syncing and Synced", () => {
    expect(syncState({ on: false, connected: true, synced: true })).toBe("off")
    expect(syncState({ on: true, connected: false, synced: true })).toBe("offline")
    expect(syncState({ on: true, connected: true, synced: false })).toBe("syncing")
    expect(syncState({ on: true, connected: true, synced: true })).toBe("synced")
  })

  it("names the hub in the line of the Sync row", () => {
    expect(syncLine("synced", "192.0.2.237:17038")).toBe("Synced with 192.0.2.237:17038")
    expect(syncLine("offline", "192.0.2.237:17038")).toBe("Offline. Taps sync later with 192.0.2.237:17038")
    expect(syncLine("off", null)).toBe("Off. This device only")
  })
})

import { describe, expect, it } from "vitest"
import { APP_ORIGIN, isAllowedOrigin } from "../src/origin-policy"
import { ROOM_NAME, isRoomName } from "../src/room-name"
import { CA_DER_PATH, setupPageHtml } from "../src/setup-page"

describe("room name", () => {
  it("accepts only the room x-habit", () => {
    expect(ROOM_NAME).toBe("x-habit")
    expect(isRoomName("x-habit")).toBe(true)
    for (const name of ["", "library", "X-habit", "x-habit ", "../x-habit", "x-habit/../a", "x-habit.ybin"]) expect(isRoomName(name)).toBe(false)
  })
})

describe("origin policy", () => {
  const rule = { hosts: () => ["my-mac.local", "localhost", "127.0.0.1", "192.0.2.237"], httpPort: 17037, httpsPort: 17038 }

  it("lets in a request with no Origin header and the Mac app", () => {
    expect(isAllowedOrigin(undefined, rule)).toBe(true)
    expect(isAllowedOrigin(APP_ORIGIN, rule)).toBe(true)
  })

  it("lets in the hub's own pages on the port of their scheme", () => {
    expect(isAllowedOrigin("https://192.0.2.237:17038", rule)).toBe(true)
    expect(isAllowedOrigin("https://my-mac.local:17038", rule)).toBe(true)
    expect(isAllowedOrigin("http://127.0.0.1:17037", rule)).toBe(true)
    expect(isAllowedOrigin("http://localhost:17037", rule)).toBe(true)
  })

  it("refuses other sites, other ports, other schemes and bad text", () => {
    expect(isAllowedOrigin("https://evil.example:17038", rule)).toBe(false)
    expect(isAllowedOrigin("http://127.0.0.1:5173", rule)).toBe(false)
    expect(isAllowedOrigin("https://127.0.0.1:17037", rule)).toBe(false)
    expect(isAllowedOrigin("http://127.0.0.1:17038", rule)).toBe(false)
    expect(isAllowedOrigin("https://192.0.2.237", rule)).toBe(false)
    expect(isAllowedOrigin("x-pdf://app", rule)).toBe(false)
    expect(isAllowedOrigin("null", rule)).toBe(false)
  })
})

describe("setup page", () => {
  const httpsUrls = ["https://192.0.2.237:17038/", "https://my-mac.local:17038/"]
  const plainUrls = ["http://192.0.2.237:17037/index.html"]

  it("gives the Android steps with the IP address first and the certificate link", () => {
    const html = setupPageHtml({ httpsUrls, plainUrls, ca: { commonName: "mkcert test", fingerprint: "AA:BB" } })
    expect(html).toContain(`href="${CA_DER_PATH}"`)
    expect(html).toContain("Encryption &amp; credentials")
    expect(html).toContain("Install from device storage")
    expect(html).toContain("Install app")
    expect(html.indexOf("https://192.0.2.237:17038/")).toBeLessThan(html.indexOf("https://my-mac.local:17038/"))
    expect(html.match(/<li>/g)?.length).toBeGreaterThanOrEqual(8)
  })

  it("says how to make a certificate when the hub has none", () => {
    const html = setupPageHtml({ httpsUrls: [], plainUrls, ca: null })
    expect(html).toContain("pnpm cert")
    expect(html).not.toContain(`href="${CA_DER_PATH}"`)
    expect(html).toContain("http://192.0.2.237:17037/index.html")
  })

  it("escapes the text of the certificate", () => {
    const html = setupPageHtml({ httpsUrls, plainUrls, ca: { commonName: "<b>x</b>", fingerprint: "AA" } })
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;")
  })
})

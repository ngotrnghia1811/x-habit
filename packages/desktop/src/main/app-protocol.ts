import { readFile } from "node:fs/promises"
import path from "node:path"
import { protocol } from "electron"
import { contentType } from "../../../hub/src/static-files"

// Adapted from x-pdf. A secure custom origin supports IndexedDB without a running hub.
export const APP_SCHEME = "x-habit"
export const APP_URL = "x-habit://app/"

export function isAppPage(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === `${APP_SCHEME}:` && url.host === "app" && !url.username && !url.password
  } catch {
    return false
  }
}

export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }])
}

// The forecast of Calendar asks only these two hosts (Q-A 36.9). Nothing else outside the app is open.
export const WEATHER_HOSTS = ["https://api.open-meteo.com", "https://geocoding-api.open-meteo.com"]

export function contentSecurityPolicy(host: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' http://${host} ws://${host} ${WEATHER_HOSTS.join(" ")}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ")
}

export function appFile(root: string, requestUrl: string): string | null {
  try {
    if (!isAppPage(requestUrl)) return null
    const pathname = decodeURIComponent(new URL(requestUrl).pathname)
    const file = path.resolve(root, pathname === "/" ? "index.html" : pathname.replace(/^\/+/, ""))
    return file.startsWith(root + path.sep) ? file : null
  } catch {
    return null
  }
}

export function serveAppFiles(root: string, host: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = appFile(root, request.url)
    if (!file) return new Response("Not found\n", { status: 404 })
    try {
      const body = await readFile(file)
      const headers: Record<string, string> = { "content-type": contentType(file), "cache-control": "no-cache" }
      if (file.endsWith(".html")) headers["content-security-policy"] = contentSecurityPolicy(host)
      return new Response(body, { status: 200, headers })
    } catch {
      return new Response("Not found\n", { status: 404 })
    }
  })
}

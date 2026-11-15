import { createReadStream, existsSync, statSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"

// Serves the files of the app build. Adapted from x-pdf
// packages/hub/src/static-files.ts.

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
}

// WHY: Vite puts a content hash in each file name under /assets/, so the
// browser can keep them. Every other file (index.html, the service worker, the
// manifest, the icons) must go back to the hub, so a new build shows.
function cacheControl(pathname: string): string {
  return pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache"
}

export function contentType(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream"
}

export function sendText(res: ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8"): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" })
  res.end(body)
}

export function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== "GET" && req.method !== "HEAD") return sendText(res, 405, "Method not allowed")
  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(req.url ?? "/", "https://x").pathname)
  } catch {
    return sendText(res, 400, "Bad request")
  }
  if (pathname === "/") pathname = "/index.html"
  const file = path.join(root, pathname)
  // A path with ".." must not leave the build folder.
  if (!file.startsWith(root + path.sep)) return sendText(res, 403, "Forbidden")
  if (!existsSync(file) || !statSync(file).isFile()) return sendText(res, 404, "Not found")
  const headers: Record<string, string | number> = {
    "content-type": contentType(file),
    "content-length": statSync(file).size,
    "cache-control": cacheControl(pathname),
  }
  // WHY: the worker sits at the root, so its scope is the whole app.
  if (pathname === "/service-worker.js") headers["service-worker-allowed"] = "/"
  res.writeHead(200, headers)
  if (req.method === "HEAD") return void res.end()
  createReadStream(file).pipe(res)
}

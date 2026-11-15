import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

// The paths and names of the hub. Adapted from x-pdf packages/hub/src/paths.ts.

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
// The TLS files. The folder is in .gitignore. It holds a private key.
export const TLS_DIR = path.join(REPO_ROOT, ".tls")

export const HUB_HOST = "my-mac.local"

// The IPv4 address of the Wi-Fi interface of this Mac, or null.
export function lanIpv4(): string | null {
  const addresses = os.networkInterfaces()["en0"] ?? []
  return addresses.find((a) => a.family === "IPv4" && !a.internal)?.address ?? null
}

// The names that the certificate must cover.
export function certNames(): string[] {
  const ip = lanIpv4()
  return [HUB_HOST, "localhost", "127.0.0.1", ...(ip ? [ip] : [])]
}

// The host names of this Mac that a page of the hub can carry, in lower case.
// WHY os.hostname() too: macOS gives the name with or without ".local".
export function hubHosts(): string[] {
  return [...new Set([...certNames(), os.hostname()].map((name) => name.toLowerCase()))]
}

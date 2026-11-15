import path from "node:path"
import { REPO_ROOT } from "./paths"

// The ports and folders of the hub (Q-A 4.4).

// The output of `vite build` in packages/app.
export const APP_DIST_DIR = path.join(REPO_ROOT, "packages", "app", "dist")

// WHY these ports: x-pdf uses 17027 and 17028, x-editor uses 17017 and 17018.
export const DEFAULT_HTTP_PORT = 17037
export const DEFAULT_HTTPS_PORT = 17038

// WHY environment variables: check:sync runs the real hub on other ports, so
// that it never clashes with the hub of the user.
function portFromEnv(name: string, fallback: number): number {
  const text = process.env[name]
  if (text === undefined || text === "") return fallback
  const port = Number(text)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${name} must be a port number from 1 to 65535, not "${text}".`)
  return port
}

export function serverPorts(): { http: number; https: number } {
  return { http: portFromEnv("X_HABIT_HTTP_PORT", DEFAULT_HTTP_PORT), https: portFromEnv("X_HABIT_HTTPS_PORT", DEFAULT_HTTPS_PORT) }
}

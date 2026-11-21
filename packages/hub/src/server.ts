// The x-habit hub. Start it with `pnpm hub`, or as the background service of
// scripts/install-hub-service.sh (Q-A 4.4). Adapted from x-pdf
// packages/hub/src/server.ts.
//
// - HTTP on port 17037: the setup page, the CA file, the app and the sync.
// - HTTPS on port 17038: the app and the sync for the phone, only when the
//   certificate files exist in .tls.

import { existsSync } from "node:fs"
import path from "node:path"
import { APP_DIST_DIR, serverPorts } from "./config"
import { hubDataDir } from "./data-dir"
import { startHubServer } from "./hub-server"
import { certNames } from "./paths"
import { certProblems, readTls } from "./tls"

async function main(): Promise<void> {
  const ports = serverPorts()
  const tls = readTls()
  if (!tls) console.log(`No certificate in .tls. HTTPS port ${ports.https} stays off. Run pnpm cert to make one.`)
  else {
    const problems = certProblems(tls, certNames())
    if (problems.length > 0) console.warn(`Warning: the certificate does not fit this Mac (${problems.join("; ")}). Run: pnpm cert`)
  }
  if (!existsSync(path.join(APP_DIST_DIR, "index.html"))) throw new Error("No build in packages/app/dist. Run: pnpm build")

  const dataDir = hubDataDir()
  // WHY these two variables: check:sync runs a test hub with a short tick and a local push address. The real hub uses neither.
  const tickMs = Number(process.env["X_HABIT_PUSH_TICK_MS"])
  const push = { ...(Number.isFinite(tickMs) && tickMs >= 100 ? { tickMs } : {}), ...(process.env["X_HABIT_PUSH_ALLOW_HTTP"] === "1" ? { allowHttp: true } : {}) }
  const server = await startHubServer({ httpPort: ports.http, httpsPort: ports.https, dataDir, staticDir: APP_DIST_DIR, tls, push })

  console.log("x-habit hub is running.")
  if (server.httpsUrls.length > 0) {
    console.log("App for the phone (HTTPS):")
    for (const url of server.httpsUrls) console.log(`  ${url}`)
  }
  console.log("Setup page, and the app and sync on plain HTTP:")
  for (const url of server.setupUrls) console.log(`  ${url}`)
  console.log(`Hub data folder: ${dataDir}`)
  console.log("Stop the hub with Ctrl+C.")

  const stop = (): void => {
    void server.close().finally(() => process.exit(0))
  }
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})

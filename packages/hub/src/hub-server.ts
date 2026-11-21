// The two servers of the hub. Adapted from x-pdf packages/hub/src/hub-server.ts.
//
// - HTTP (17037): the setup page at "/", the CA file, and the app and the
//   sync socket /sync/x-habit for the Mac app and for a phone with no
//   certificate.
// - HTTPS (17038): the app and the sync socket for the phone. It starts only
//   when the certificate files exist (Q-A 4.3, Q-A 5.2).
//
// WHY the app at "/index.html" on HTTP: "/" of the plain port is the setup
// page (Q-A 4.4).

import http from "node:http"
import https from "node:https"
import { snapshot } from "../../app/src/data/doc"
import { isAllowedOrigin } from "./origin-policy"
import { HUB_HOST, hubHosts, lanIpv4 } from "./paths"
import { CA_CONTENT_TYPE, CA_DER_PATH, CA_FILE_NAME, CA_PEM_PATH, setupPageHtml } from "./setup-page"
import { sendText, serveStatic } from "./static-files"
import { createPush, type Push, type PushOptions } from "./push-service"
import { createHub, type Hub } from "./sync-hub"
import { caDer, caSummary, type TlsFiles } from "./tls"

export interface HubServerOptions {
  httpPort: number
  httpsPort: number
  dataDir: string
  // The app build that both ports serve.
  staticDir: string
  // null: the hub runs on plain HTTP only.
  tls: TlsFiles | null
  log?: (line: string) => void
  // The push scheduler (Q-A 5.3). The test hub of check:sync sets a short tick and lets a subscription point at a local http address.
  push?: Partial<Pick<PushOptions, "tickMs" | "allowHttp" | "now" | "send">>
}

export interface HubServer {
  hub: Hub
  push: Push
  httpsUrls: string[]
  setupUrls: string[]
  close(): Promise<void>
}

function listen(server: http.Server | https.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(new Error(error.code === "EADDRINUSE" ? `Port ${port} is in use. Stop the other program, or the other x-habit hub.` : error.message))
    })
    // WHY all interfaces: the phone on the Wi-Fi reaches the hub by the LAN address.
    server.listen(port, "0.0.0.0", () => resolve())
  })
}

function closeServer(server: http.Server | https.Server): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) return resolve()
    server.close(() => resolve())
    server.closeAllConnections()
  })
}

// The addresses of a port, the LAN IP address first (setup-page.ts).
function urls(scheme: "http" | "https", port: number, pathname = "/"): string[] {
  const ip = lanIpv4()
  return [...(ip ? [`${scheme}://${ip}:${port}${pathname}`] : []), `${scheme}://${HUB_HOST}:${port}${pathname}`]
}

export async function startHubServer(options: HubServerOptions): Promise<HubServer> {
  const { tls } = options
  const ca = tls ? caSummary(tls.ca) : null
  const allow = (origin: string | undefined): boolean => isAllowedOrigin(origin, { hosts: hubHosts, httpPort: options.httpPort, httpsPort: options.httpsPort })
  const hub = await createHub({ dataDir: options.dataDir, allowOrigin: allow, ...(options.log ? { log: options.log } : {}) })

  const push = await createPush({ dataDir: options.dataDir, snapshot: () => snapshot(hub.doc), allowOrigin: allow, ...(options.log ? { log: options.log } : {}), ...options.push })

  const httpsServer = tls ? https.createServer({ cert: tls.cert, key: tls.key }, (req, res) => { if (!push.handle(req, res)) serveStatic(options.staticDir, req, res) }) : null
  if (httpsServer) hub.attach(httpsServer)

  const httpServer = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://x").pathname
    if (pathname === "/") {
      if (req.method !== "GET" && req.method !== "HEAD") return sendText(res, 405, "Method not allowed")
      // WHY each time: the Wi-Fi address of the Mac can change while the hub runs.
      const html = setupPageHtml({ httpsUrls: tls ? urls("https", options.httpsPort) : [], plainUrls: urls("http", options.httpPort, "/index.html"), ca })
      return sendText(res, 200, html, "text/html; charset=utf-8")
    }
    if (tls && pathname === CA_PEM_PATH) return sendText(res, 200, tls.ca, CA_CONTENT_TYPE)
    if (tls && pathname === CA_DER_PATH) {
      // WHY attachment: Chrome on Android must save the file in Downloads.
      // Settings installs a CA certificate only from a file.
      res.writeHead(200, { "content-type": CA_CONTENT_TYPE, "content-disposition": `attachment; filename="${CA_FILE_NAME}"`, "cache-control": "no-store" })
      return void res.end(caDer(tls.ca))
    }
    if (push.handle(req, res)) return
    serveStatic(options.staticDir, req, res)
  })
  hub.attach(httpServer)

  try {
    if (httpsServer) await listen(httpsServer, options.httpsPort)
    await listen(httpServer, options.httpPort)
  } catch (error) {
    await Promise.all([httpsServer ? closeServer(httpsServer) : undefined, closeServer(httpServer)])
    await push.close()
    await hub.close()
    throw error
  }
  push.start()

  let closing: Promise<void> | null = null
  return {
    hub,
    push,
    httpsUrls: tls ? urls("https", options.httpsPort) : [],
    setupUrls: urls("http", options.httpPort),
    close() {
      closing ??= (async () => {
        await push.close()
        await hub.close()
        await Promise.all([httpsServer ? closeServer(httpsServer) : undefined, closeServer(httpServer)])
      })()
      return closing
    },
  }
}

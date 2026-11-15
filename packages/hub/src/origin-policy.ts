// Which page origins can use the sync socket. Adapted from x-pdf
// packages/hub/src/origin-policy.ts.
//
// WHY: a web page on another site must not read or change the taps. Only the
// x-habit page of this hub, by name or by address, and the Mac app get in.
// A request with no Origin header is not from a web page (for example the
// Node tests), so it passes.

export interface OriginRule {
  // The host names and addresses of the hub, in lower case.
  hosts: () => string[]
  httpPort: number
  httpsPort: number
}

// The origin of the page in the Mac app (unit P6). The app serves its own
// copy of the page under this scheme.
export const APP_ORIGIN = "x-habit://app"

// WHY plain HTTP origins too: the certificate is optional (Q-A 4.3). Without
// it, the phone and the browsers of the checks use the plain port.
export function isAllowedOrigin(origin: string | undefined, rule: OriginRule): boolean {
  if (origin === undefined || origin === APP_ORIGIN) return true
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  let port: number
  if (url.protocol === "https:") port = rule.httpsPort
  else if (url.protocol === "http:") port = rule.httpPort
  else return false
  if (Number(url.port || (url.protocol === "https:" ? "443" : "80")) !== port) return false
  return rule.hosts().includes(url.hostname.toLowerCase())
}

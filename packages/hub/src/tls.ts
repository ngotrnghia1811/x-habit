import { X509Certificate, createPrivateKey } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { TLS_DIR } from "./paths"

// Reads and checks the TLS files in .tls. Copied from x-pdf
// packages/hub/src/tls.ts.

export interface TlsFiles {
  cert: string
  key: string
  ca: string
}

export function tlsPath(name: "cert.pem" | "key.pem" | "ca.pem", dir = TLS_DIR): string {
  return path.join(dir, name)
}

// Returns null when one of the three files is missing.
export function readTls(dir = TLS_DIR): TlsFiles | null {
  if (!(["cert.pem", "key.pem", "ca.pem"] as const).every((name) => existsSync(tlsPath(name, dir)))) return null
  return {
    cert: readFileSync(tlsPath("cert.pem", dir), "utf-8"),
    key: readFileSync(tlsPath("key.pem", dir), "utf-8"),
    ca: readFileSync(tlsPath("ca.pem", dir), "utf-8"),
  }
}

// mkcert makes a certificate that is valid for 825 days. Apple accepts no more.
const MAX_LEAF_DAYS = 825
const DAY_MS = 24 * 60 * 60 * 1000
const SERVER_AUTH_OID = "1.3.6.1.5.5.7.3.1"

function isIp(name: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name.includes(":")
}

// The problems of the leaf certificate, or an empty list. The certificate
// must name every host, be for a server, be signed by the CA, match the key,
// and be valid for 825 days or fewer.
export function certProblems(files: TlsFiles, names: string[], now = Date.now()): string[] {
  let leaf: X509Certificate
  let ca: X509Certificate
  try {
    leaf = new X509Certificate(files.cert)
    ca = new X509Certificate(files.ca)
  } catch (error) {
    return [`a certificate does not parse: ${error instanceof Error ? error.message : String(error)}`]
  }
  const problems: string[] = []
  const san = (leaf.subjectAltName ?? "").split(",").map((part) => part.trim().toLowerCase())
  for (const name of names) {
    const wanted = `${isIp(name) ? "ip address" : "dns"}:${name.toLowerCase()}`
    if (!san.includes(wanted)) problems.push(`SubjectAltName has no ${wanted}`)
  }
  if (!Array.isArray(leaf.keyUsage) || !leaf.keyUsage.includes(SERVER_AUTH_OID)) problems.push("the extended key usage has no serverAuth")
  if (!leaf.checkIssued(ca) || !leaf.verify(ca.publicKey)) problems.push("the CA did not sign the certificate")
  try {
    if (!leaf.checkPrivateKey(createPrivateKey(files.key))) problems.push("the key does not belong to the certificate")
  } catch {
    problems.push("the key does not parse")
  }
  const to = Date.parse(leaf.validTo)
  const days = (to - Date.parse(leaf.validFrom)) / DAY_MS
  if (!(days > 0) || days > MAX_LEAF_DAYS) problems.push(`the certificate is valid for ${days.toFixed(1)} days, and ${MAX_LEAF_DAYS} days is the limit`)
  if (to <= now) problems.push("the certificate ended already")
  return problems
}

export function caSummary(caPem: string): { commonName: string | null; fingerprint: string } {
  const ca = new X509Certificate(caPem)
  return { commonName: /^CN=(.*)$/m.exec(ca.subject)?.[1]?.trim() ?? null, fingerprint: ca.fingerprint256 }
}

// The CA in DER form. Android reads DER and PEM in a .crt file.
export function caDer(caPem: string): Buffer {
  return Buffer.from(new X509Certificate(caPem).raw)
}

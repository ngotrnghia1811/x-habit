// Makes the TLS certificate of the hub with mkcert. Run it with `pnpm cert`.
// Adapted from x-pdf packages/hub/src/make-cert.ts.
//
// The trust model is the one of x-pdf and x-editor:
// - mkcert signs the certificate with the local CA that already exists in
//   "$HOME/Library/Application Support/mkcert".
// - This tool never reads, copies or prints rootCA-key.pem. mkcert reads it.
// - This tool copies only the public rootCA.pem, as .tls/ca.pem.
// - This tool never runs `mkcert -install`.
//
// WHY the CAROOT is set here: in some shells, XDG variables make
// `mkcert -CAROOT` name an empty folder, and mkcert then makes a new CA.

import { execFileSync } from "node:child_process"
import { X509Certificate } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { REPO_ROOT, TLS_DIR, certNames } from "./paths"
import { caSummary, certProblems, readTls, tlsPath } from "./tls"

const MKCERT = existsSync("/opt/homebrew/bin/mkcert") ? "/opt/homebrew/bin/mkcert" : "mkcert"

function insideRepo(folder: string): boolean {
  const relative = path.relative(REPO_ROOT, path.resolve(folder))
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

function main(): void {
  const names = certNames()
  const caroot = process.env["CAROOT"] ?? path.join(os.homedir(), "Library", "Application Support", "mkcert")
  if (insideRepo(caroot)) {
    throw new Error(`The CAROOT folder ${caroot} is inside the repository. A CA key there can reach a commit. Use a folder outside the repository.`)
  }
  const caFile = path.join(caroot, "rootCA.pem")
  if (!existsSync(caFile)) throw new Error(`No ${caFile}. Make the CA first with: CAROOT="${caroot}" mkcert -install`)

  mkdirSync(TLS_DIR, { recursive: true, mode: 0o700 })
  chmodSync(TLS_DIR, 0o700)
  try {
    // No -install: the CA stays out of the trust store of this Mac.
    execFileSync(MKCERT, ["-cert-file", tlsPath("cert.pem"), "-key-file", tlsPath("key.pem"), ...names], {
      env: { ...process.env, CAROOT: caroot },
      stdio: ["ignore", "pipe", "pipe"],
    })
  } catch (error) {
    const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr).trim() : ""
    throw new Error(`mkcert could not make the certificate: ${stderr || (error instanceof Error ? error.message : String(error))}`)
  }
  // The public part of the CA only.
  writeFileSync(tlsPath("ca.pem"), readFileSync(caFile, "utf-8"))
  for (const name of ["cert.pem", "key.pem", "ca.pem"] as const) chmodSync(tlsPath(name), 0o600)

  const files = readTls()
  if (!files) throw new Error("The certificate files are missing after mkcert ran.")
  const problems = certProblems(files, names)
  if (problems.length > 0) throw new Error(`The new certificate does not fit: ${problems.join("; ")}.`)

  const leaf = new X509Certificate(files.cert)
  const ca = caSummary(files.ca)
  console.log(`Wrote cert.pem, key.pem and ca.pem in ${TLS_DIR} (mode 600).`)
  console.log(`Names: ${names.join(", ")}`)
  console.log(`Valid until ${new Date(Date.parse(leaf.validTo)).toISOString()}`)
  console.log(`CA: ${ca.commonName ?? "unknown"}, SHA-256 ${ca.fingerprint}`)
  console.log("The CA key stayed in the CAROOT folder. Restart the hub to use the new certificate.")
}

try {
  main()
} catch (error) {
  console.error(`make-cert: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}

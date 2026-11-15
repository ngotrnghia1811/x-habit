// The setup page on the plain HTTP port 17037. Adapted from x-pdf
// packages/hub/src/setup-page.ts, with the steps for Chrome on Android.
//
// A phone that does not trust the CA yet cannot open the HTTPS page. It opens
// this page first, installs the CA file, and then follows the link to the
// HTTPS page. The CA file is public. The private key of the CA never leaves
// the Mac.
//
// WHY the LAN IP address first: Chrome on Android may not resolve .local
// names. This is not verified, so the .local address is the second choice.

export const CA_DER_PATH = "/ca.crt"
export const CA_PEM_PATH = "/ca.pem"
export const CA_FILE_NAME = "x-habit-ca.crt"
export const CA_CONTENT_TYPE = "application/x-x509-ca-cert"

export interface SetupInfo {
  // The HTTPS addresses of the app, the LAN IP address first.
  httpsUrls: string[]
  // The plain HTTP addresses of the app, for a phone with no certificate.
  plainUrls: string[]
  // The CA of the certificate, or null when the hub has no certificate.
  ca: { commonName: string | null; fingerprint: string } | null
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

const link = (url: string): string => `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`

function choice(urls: string[]): string {
  const [first, ...rest] = urls
  if (!first) return "the address of this Mac"
  return rest.length > 0 ? `${link(first)}. If the page does not open, go to ${rest.map(link).join(" or ")}` : link(first)
}

export function setupPageHtml(info: SetupInfo): string {
  const download = info.ca
    ? `Tap <a href="${CA_DER_PATH}" download="${CA_FILE_NAME}">Download the certificate</a>. Chrome saves the file ${CA_FILE_NAME} in Downloads.`
    : "This hub has no certificate yet. On the Mac, run <code>pnpm cert</code> in the x-habit folder. Restart the hub, then reload this page."
  const steps = [
    "Connect the phone to the same Wi-Fi network as this Mac.",
    download,
    "Open the <strong>Settings</strong> app and go to the screen that installs a CA certificate. The names differ by phone maker:" +
      "<ul>" +
      "<li>Pixel: <strong>Security &amp; privacy</strong> &gt; <strong>More security settings</strong> &gt; <strong>Encryption &amp; credentials</strong> &gt; <strong>Install a certificate</strong> &gt; <strong>CA certificate</strong>.</li>" +
      "<li>Samsung: <strong>Security and privacy</strong> &gt; <strong>More security settings</strong> &gt; <strong>Install from device storage</strong> &gt; <strong>CA certificate</strong>.</li>" +
      "<li>Other phones: type <strong>CA certificate</strong> in the search field of Settings.</li>" +
      "</ul>",
    "Tap <strong>Install anyway</strong>. Unlock with your screen lock when the phone asks.",
    `Pick the file ${CA_FILE_NAME} in Downloads.`,
    `Open Chrome and go to ${choice(info.httpsUrls)}.`,
    "Tap the menu (three dots), then <strong>Install app</strong>. On some phones, tap <strong>Add to Home screen</strong>, then <strong>Install</strong>.",
    "Open x-habit from the home screen. Go to <strong>Setting</strong>. The Sync row shows <strong>Synced</strong>.",
  ]
  const title = "x-habit: phone setup"
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      body { font: 17px/1.5 system-ui, -apple-system, Roboto, Helvetica, Arial, sans-serif; margin: 2rem auto; max-width: 42rem; padding: 0 1rem; color: #0d0d12; }
      a { color: #1f4fbf; }
      li { margin: 0.5rem 0; }
      ul li { margin: 0.25rem 0; }
      .note { color: #4b4b57; font-size: 15px; }
      /* WHY: the fingerprint is one long word. It must wrap on a phone. */
      code { overflow-wrap: anywhere; }
    </style>
  </head>
  <body>
    <h1>${title}</h1>
    <p>Follow these steps once on the Android phone. x-habit uses HTTPS, so the phone must trust the certificate of this Mac first.</p>
    <ol>
${steps.map((step) => `      <li>${step}</li>`).join("\n")}
    </ol>
    <p class="note">Without a certificate, open ${choice(info.plainUrls)} in Chrome. The app syncs, but Chrome cannot keep it for an offline start and can leave out Install app.</p>
    ${info.ca ? `<p class="note">Direct file links: <a href="${CA_PEM_PATH}">${CA_PEM_PATH}</a> (PEM) and <a href="${CA_DER_PATH}">${CA_DER_PATH}</a> (DER).</p>` : ""}
    ${info.ca ? `<p class="note">Certificate: ${escapeHtml(info.ca.commonName ?? "mkcert")}. SHA-256 fingerprint: <code>${escapeHtml(info.ca.fingerprint)}</code></p>` : ""}
    <p class="note">On this Mac, open <a href="/index.html">the app on this port</a>.</p>
  </body>
</html>
`
}

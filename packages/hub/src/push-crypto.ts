import crypto, { type KeyObject } from "node:crypto"

// Web push for a closed phone app (Q-A 5.3), with node:crypto only. No new dependency.
// - RFC 8291: the message is encrypted with the key of the phone (aes128gcm, one record).
// - RFC 8292: the hub proves who it is with a VAPID key pair and a signed token (ES256).
// The private key never leaves the data folder. No function here logs a key.

export const b64u = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url")
export const fromB64u = (text: string): Buffer => Buffer.from(text, "base64url")

interface Jwk { kty?: string | undefined; crv?: string | undefined; x?: string | undefined; y?: string | undefined; d?: string | undefined }

export interface VapidKeys {
  // The private key as a JWK. It stays in the file vapid.json of the data folder (mode 600).
  privateJwk: Jwk
  // The public key, 65 bytes, base64url. The phone needs it to subscribe.
  publicKey: string
}

export function makeVapidKeys(): VapidKeys {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  const jwk = privateKey.export({ format: "jwk" })
  return { privateJwk: jwk, publicKey: publicFromJwk(jwk) }
}

function publicFromJwk(jwk: Jwk): string {
  if (!jwk.x || !jwk.y) throw new Error("The key has no public part")
  return b64u(Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]))
}

export function isVapidKeys(value: unknown): value is VapidKeys {
  if (typeof value !== "object" || value === null) return false
  const v = value as Record<string, unknown>
  const jwk = v["privateJwk"] as Record<string, unknown> | undefined
  return typeof v["publicKey"] === "string" && typeof jwk === "object" && jwk !== null && jwk["kty"] === "EC" && jwk["crv"] === "P-256" && typeof jwk["d"] === "string" && typeof jwk["x"] === "string" && typeof jwk["y"] === "string"
}

// The VAPID header value: "vapid t=<token>, k=<public key>". The token lasts 12 hours.
export function vapidHeader(keys: VapidKeys, endpoint: string, now: number, subject = "mailto:x-habit@localhost"): string {
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })))
  const payload = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })))
  const key = crypto.createPrivateKey({ key: keys.privateJwk, format: "jwk" })
  const signature = crypto.sign("sha256", Buffer.from(`${header}.${payload}`), { key, dsaEncoding: "ieee-p1363" })
  return `vapid t=${header}.${payload}.${b64u(signature)}, k=${keys.publicKey}`
}

// The check of a token, for the unit test and the mock push service of check:sync.
export function verifyVapid(headerValue: string, publicKey: string, now: number): { aud: string; exp: number } | null {
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(headerValue)
  if (!m || m[4] !== publicKey) return null
  const raw = fromB64u(publicKey)
  const key = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)) }, format: "jwk" })
  if (!crypto.verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: "ieee-p1363" }, fromB64u(m[3]!))) return null
  const body = JSON.parse(fromB64u(m[2]!).toString()) as { aud: string; exp: number }
  return body.exp * 1000 > now ? body : null
}

export interface Ephemeral { privateKey: KeyObject; publicRaw: Buffer }

export function makeEphemeral(): Ephemeral {
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  const jwk = pair.privateKey.export({ format: "jwk" })
  return { privateKey: pair.privateKey, publicRaw: fromB64u(publicFromJwk(jwk)) }
}

const hkdf = (ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Buffer => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, length))

// RFC 8291 section 3 and RFC 8188: one record, padding delimiter 0x02.
// uaPublic: the key of the phone (65 bytes). authSecret: its 16 byte secret. The salt and the ephemeral key are random unless a test gives them.
export function encryptPush(plaintext: Uint8Array, uaPublic: Uint8Array, authSecret: Uint8Array, options: { salt?: Buffer; ephemeral?: Ephemeral } = {}): Buffer {
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length !== 16) throw new Error("Bad push keys")
  if (plaintext.length > 3993) throw new Error("The message is too long")
  const as = options.ephemeral ?? makeEphemeral()
  const salt = options.salt ?? crypto.randomBytes(16)
  const ua = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(uaPublic.subarray(1, 33)), y: b64u(uaPublic.subarray(33, 65)) }, format: "jwk" })
  const shared = crypto.diffieHellman({ privateKey: as.privateKey, publicKey: ua })
  const ikm = hkdf(shared, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, as.publicRaw]), 32)
  const cek = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16)
  const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12)
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce)
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
  const size = Buffer.alloc(4)
  size.writeUInt32BE(4096)
  return Buffer.concat([salt, size, Buffer.from([65]), as.publicRaw, body])
}

// The other side, for the unit test and the mock push service of check:sync: what the phone does.
export function decryptPush(message: Uint8Array, uaPrivate: KeyObject, uaPublic: Uint8Array, authSecret: Uint8Array): Buffer {
  const buf = Buffer.from(message)
  const salt = buf.subarray(0, 16)
  const idLength = buf[20]!
  const asPublic = buf.subarray(21, 21 + idLength)
  const data = buf.subarray(21 + idLength)
  const as = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(asPublic.subarray(1, 33)), y: b64u(asPublic.subarray(33, 65)) }, format: "jwk" })
  const shared = crypto.diffieHellman({ privateKey: uaPrivate, publicKey: as })
  const ikm = hkdf(shared, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32)
  const cek = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16)
  const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12)
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce)
  decipher.setAuthTag(data.subarray(data.length - 16))
  const plain = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()])
  const end = plain.lastIndexOf(2)
  return plain.subarray(0, end)
}

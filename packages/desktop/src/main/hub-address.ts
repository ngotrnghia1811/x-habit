// WHY plain loopback: sync needs no certificate or Wi-Fi on this Mac (Q-A 6.4).
// Only checks change this port. The main process passes it to the sandbox.
export function hubPort(value = process.env["X_HABIT_HTTP_PORT"]): number {
  if (value === undefined || value === "") return 17037
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("X_HABIT_HTTP_PORT must be a port from 1 to 65535.")
  return port
}

export function hubHost(port: number): string {
  return `127.0.0.1:${port}`
}

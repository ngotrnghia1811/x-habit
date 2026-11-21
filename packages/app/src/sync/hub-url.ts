// The address of the sync socket of the hub, and the state words of the
// Setting tab. Pure functions, so that a unit test reaches them.

export type SyncState = "synced" | "syncing" | "offline" | "off"

export const SYNC_WORDS: Record<SyncState, string> = { synced: "Synced", syncing: "Syncing", offline: "Offline", off: "Off" }

interface PageLocation {
  protocol: string
  host: string
  search: string
}

declare global {
  interface Window {
    readonly xHabitDesktop?: { readonly hubHost: string; readonly notify?: (item: { title: string; body: string; tag: string }) => void; readonly canNotify?: () => Promise<boolean> }
  }
}

// The sync URL of the hub, or null when sync is off.
// - A production build syncs with the hub that served the page: ws: on
//   http, wss: on https.
// - WHY off in the Vite dev server: its origin is no hub.
// - WHY "?hub=off": check:app serves the build from its own server, which
//   has no sync socket.
// - The Mac app uses the local hub, even with no Wi-Fi (Q-A 6.4).
export function hubUrl(location: PageLocation, production: boolean): string | null {
  if (new URLSearchParams(location.search).get("hub") === "off" || !production) return null
  if (location.protocol === "x-habit:" && location.host === "app") {
    const host = typeof window === "undefined" ? undefined : window.xHabitDesktop?.hubHost
    return `ws://${host ?? "127.0.0.1:17037"}/sync`
  }
  if (location.protocol === "https:") return `wss://${location.host}/sync`
  if (location.protocol === "http:") return `ws://${location.host}/sync`
  return null
}

export function syncState(input: { on: boolean; connected: boolean; synced: boolean }): SyncState {
  if (!input.on) return "off"
  if (!input.connected) return "offline"
  return input.synced ? "synced" : "syncing"
}

// The small line of the Sync row, for example "Synced with 192.0.2.237:17038".
export function syncLine(state: SyncState, address: string | null): string {
  if (state === "off" || address === null) return "Off. This device only"
  if (state === "offline") return `Offline. Taps sync later with ${address}`
  return `${SYNC_WORDS[state]} with ${address}`
}

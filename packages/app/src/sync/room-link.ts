import { WebsocketProvider } from "y-websocket"
import type * as Y from "yjs"
import { syncState, type SyncState } from "./hub-url"

// The link of the Yjs document to its room on the hub, with y-websocket.
// Adapted from x-pdf packages/editor/src/sync/room-link.ts.
//
// - y-indexeddb keeps every tap on the device. A tap made offline goes to the
//   hub when the link connects again (Q-A 1.2).
// - Reconnect: y-websocket waits 0.1 s, 0.2 s, 0.4 s and so on, up to 30 s.
//   reconnectNow() tries at once (the page became visible, or the network
//   came back).
// - WHY no BroadcastChannel: each device syncs only through the hub, so the
//   two paths of sync never differ.

export const MAX_BACKOFF_MS = 30_000

// What the Setting tab shows about the sync.
export interface SyncView {
  readonly state: SyncState
  // The host and port of the hub, or null when sync is off.
  readonly address: string | null
  onChange(listener: () => void): () => void
}

export const SYNC_OFF: SyncView = { state: "off", address: null, onChange: () => () => undefined }

export class RoomLink implements SyncView {
  readonly provider: WebsocketProvider
  readonly address: string
  private readonly listeners = new Set<() => void>()
  // True after the hub refused the room for good.
  closed = false

  constructor(doc: Y.Doc, room: string, serverUrl: string) {
    this.address = new URL(serverUrl).host
    this.provider = new WebsocketProvider(serverUrl, room, doc, { connect: true, disableBc: true, maxBackoffTime: MAX_BACKOFF_MS })
    const notify = (): void => {
      for (const listener of this.listeners) listener()
    }
    this.provider.on("status", notify)
    this.provider.on("sync", notify)
    this.provider.on("closed", () => {
      this.closed = true
      notify()
    })
  }

  get state(): SyncState {
    return syncState({ on: true, connected: this.provider.wsconnected, synced: this.provider.synced })
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  // Resolves true when the room synced, false after `timeoutMs` or a close.
  whenSynced(timeoutMs: number): Promise<boolean> {
    if (this.state === "synced") return Promise.resolve(true)
    return new Promise((resolve) => {
      const done = (value: boolean): void => {
        clearTimeout(timer)
        stop()
        resolve(value)
      }
      const timer = setTimeout(() => done(false), timeoutMs)
      const stop = this.onChange(() => {
        if (this.state === "synced") done(true)
        else if (this.closed) done(false)
      })
    })
  }

  reconnectNow(): void {
    if (this.closed || this.provider.wsconnected) return
    this.provider.disconnect()
    this.provider.connect()
  }
}

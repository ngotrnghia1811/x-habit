import type { IncomingMessage, Server as HttpServer } from "node:http"
import type { Server as HttpsServer } from "node:https"
import type { Duplex } from "node:stream"
import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"
import WebSocket, { WebSocketServer } from "ws"
import * as awarenessProtocol from "y-protocols/awareness"
import * as syncProtocol from "y-protocols/sync"
import * as Y from "yjs"
import { ROOM_NAME, isRoomName } from "./room-name"
import { RoomStore } from "./room-store"

// The sync hub: the one Yjs room "x-habit" over a WebSocket. Adapted from
// x-pdf packages/hub/src/sync-hub.ts, with one room and no file store.
//
// - The socket of the room is /sync/x-habit. The messages are the ones of
//   y-websocket: sync (0), awareness (1), and query awareness (3).
// - The hub only passes the awareness on and never stores it.
// - The room stays in memory while the hub runs. It is small, and every
//   device uses it.

const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1
const MESSAGE_QUERY_AWARENESS = 3

// WHY 4400: y-websocket does not reconnect after a code in 4400-4499, so a
// device stops asking for a bad room.
export const BAD_ROOM_CODE = 4400

const LOAD_ORIGIN = Symbol("hub-load")

export type OriginCheck = (origin: string | undefined) => boolean

export interface HubOptions {
  dataDir: string
  allowOrigin: OriginCheck
  // The time from a change to the write of the room file.
  saveDelayMs?: number
  log?: (line: string) => void
}

export interface Hub {
  // Adds the /sync/<room> socket to a server.
  attach(server: HttpServer | HttpsServer): void
  // The path of the room file.
  roomFile: string
  // The room, for the push scheduler. It reads the document and never writes it.
  readonly doc: Y.Doc
  close(): Promise<void>
}

interface Connection {
  socket: WebSocket
  clientIds: Set<number>
}

function toBytes(data: WebSocket.RawData): Uint8Array {
  if (Buffer.isBuffer(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data))
  return new Uint8Array(data)
}

function sendRaw(socket: WebSocket, bytes: Uint8Array): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(bytes)
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function createHub(options: HubOptions): Promise<Hub> {
  const log = options.log ?? ((line: string) => console.log(`[hub] ${line}`))
  const saveDelayMs = options.saveDelayMs ?? 1000
  const store = new RoomStore(options.dataDir)
  const servers: WebSocketServer[] = []
  const connections = new Set<Connection>()
  let dirty = false
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let closing = false

  const doc = new Y.Doc()
  const state = await store.load(ROOM_NAME)
  if (state) Y.applyUpdate(doc, state, LOAD_ORIGIN)
  const awareness = new awarenessProtocol.Awareness(doc)
  // WHY: the hub is no device. It never shows a state of its own.
  awareness.setLocalState(null)

  function broadcast(bytes: Uint8Array, except: unknown): void {
    for (const connection of connections) if (connection !== except) sendRaw(connection.socket, bytes)
  }

  function awarenessMessage(clientIds: number[]): Uint8Array {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, clientIds))
    return encoding.toUint8Array(encoder)
  }

  function save(): Promise<void> {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    if (!dirty) return Promise.resolve()
    dirty = false
    return store.write(ROOM_NAME, Y.encodeStateAsUpdate(doc)).catch((error: unknown) => {
      // WHY retry: the devices keep their copy, but the hub must catch up.
      log(`could not write room "${ROOM_NAME}": ${describe(error)}`)
      scheduleSave()
    })
  }

  function scheduleSave(): void {
    dirty = true
    if (saveTimer || closing) return
    saveTimer = setTimeout(() => void save(), saveDelayMs)
  }

  doc.on("update", (update: Uint8Array, origin: unknown) => {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    syncProtocol.writeUpdate(encoder, update)
    broadcast(encoding.toUint8Array(encoder), origin)
    scheduleSave()
  })
  awareness.on("update", ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    const changed = added.concat(updated, removed)
    if (changed.length > 0) broadcast(awarenessMessage(changed), origin)
  })

  function join(socket: WebSocket): void {
    const connection: Connection = { socket, clientIds: new Set() }
    connections.add(connection)
    const track = ({ added, updated }: { added: number[]; updated: number[] }, origin: unknown): void => {
      if (origin === connection) for (const id of added.concat(updated)) connection.clientIds.add(id)
    }
    awareness.on("update", track)

    const step1 = encoding.createEncoder()
    encoding.writeVarUint(step1, MESSAGE_SYNC)
    syncProtocol.writeSyncStep1(step1, doc)
    sendRaw(socket, encoding.toUint8Array(step1))
    const states = [...awareness.getStates().keys()]
    if (states.length > 0) sendRaw(socket, awarenessMessage(states))

    socket.on("message", (data: WebSocket.RawData) => {
      try {
        const decoder = decoding.createDecoder(toBytes(data))
        const type = decoding.readVarUint(decoder)
        if (type === MESSAGE_SYNC) {
          const encoder = encoding.createEncoder()
          encoding.writeVarUint(encoder, MESSAGE_SYNC)
          syncProtocol.readSyncMessage(decoder, encoder, doc, connection)
          if (encoding.length(encoder) > 1) sendRaw(socket, encoding.toUint8Array(encoder))
        } else if (type === MESSAGE_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), connection)
        } else if (type === MESSAGE_QUERY_AWARENESS) {
          sendRaw(socket, awarenessMessage([...awareness.getStates().keys()]))
        }
      } catch (error) {
        log(`bad message in room "${ROOM_NAME}": ${describe(error)}`)
        socket.close(1007, "Bad message")
      }
    })
    socket.on("close", () => {
      connections.delete(connection)
      awareness.off("update", track)
      if (!closing) awarenessProtocol.removeAwarenessStates(awareness, [...connection.clientIds], connection)
    })
  }

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, wss: WebSocketServer): void {
    const pathname = new URL(req.url ?? "/", "http://x").pathname
    if (!pathname.startsWith("/sync/")) return void socket.destroy()
    if (!options.allowOrigin(req.headers.origin)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
      return
    }
    let name: string
    try {
      name = decodeURIComponent(pathname.slice("/sync/".length))
    } catch {
      name = ""
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on("error", () => undefined)
      if (!isRoomName(name) || closing) return ws.close(BAD_ROOM_CODE, "Bad room name")
      join(ws)
    })
  }

  return {
    roomFile: store.filePath(ROOM_NAME),
    doc,
    attach(server) {
      const wss = new WebSocketServer({ noServer: true })
      servers.push(wss)
      server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => handleUpgrade(req, socket, head, wss))
    },
    async close() {
      closing = true
      for (const wss of servers) {
        for (const client of wss.clients) client.terminate()
        wss.close()
      }
      // WHY: the hub writes the room 1 s after a change. A stop writes the
      // changes of that last second.
      await save()
      await store.idle()
      awareness.destroy()
      doc.destroy()
    },
  }
}

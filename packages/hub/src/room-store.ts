import { randomBytes } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"

// The Yjs room on disk: one file "<room>.ybin" in <data folder>/rooms.
// Copied from x-pdf packages/hub/src/room-store.ts.
//
// WHY one full snapshot: the file holds the merged state of the room, so it
// never grows with the number of updates. Each write replaces it, so each
// write is also the compaction.
//
// WHY a temp file and a rename: a crash in the middle of a write leaves the
// old file whole. A rename on one disk replaces the file in one step.
//
// WHY one write at a time for each room: two writes that overlap can end in
// the wrong order and leave the older state on disk.

export class RoomStore {
  private readonly dir: string
  private readonly tasks = new Map<string, Promise<void>>()

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "rooms")
  }

  filePath(name: string): string {
    return path.join(this.dir, `${name}.ybin`)
  }

  private run(name: string, task: () => Promise<void>): Promise<void> {
    const previous = this.tasks.get(name) ?? Promise.resolve()
    const next = previous.then(task)
    const tail = next.catch(() => undefined)
    this.tasks.set(name, tail)
    void tail.then(() => {
      if (this.tasks.get(name) === tail) this.tasks.delete(name)
    })
    return next
  }

  // The stored state of a room, or null when the hub has none.
  async load(name: string): Promise<Uint8Array | null> {
    await (this.tasks.get(name) ?? Promise.resolve())
    try {
      return new Uint8Array(await readFile(this.filePath(name)))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
      throw error
    }
  }

  write(name: string, state: Uint8Array): Promise<void> {
    return this.run(name, async () => {
      await mkdir(this.dir, { recursive: true })
      const temp = path.join(this.dir, `.${name}.${randomBytes(6).toString("hex")}.tmp`)
      try {
        await writeFile(temp, state)
        await rename(temp, this.filePath(name))
      } catch (error) {
        await rm(temp, { force: true })
        throw error
      }
    })
  }

  // Resolves when every write that started has ended.
  async idle(): Promise<void> {
    while (this.tasks.size > 0) await Promise.all(this.tasks.values())
  }
}

import { describe, expect, it, vi } from "vitest"
import { serviceWorkerSource } from "../../build/service-worker-source"
import { UPDATE_CHECK_MS, UPDATE_LABEL, UpdateWatch, updatesWanted, wireUpdateChecks, type ContainerLike, type PageLike, type RegistrationLike, type WorkerLike } from "./app-update"
import { topBar } from "./top-bar"

// Unit P38 (Q-A 40.8): the update state, the three checks, the top bar button and the worker text.
class Events {
  private readonly handlers = new Map<string, (() => void)[]>()
  addEventListener(type: string, listener: () => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), listener])
  }
  emit(type: string): void {
    for (const listener of this.handlers.get(type) ?? []) listener()
  }
}
class FakeWorker extends Events implements WorkerLike {
  readonly sent: unknown[] = []
  constructor(public state: string) { super() }
  postMessage(message: unknown): void { this.sent.push(message) }
  set(state: string): void { this.state = state; this.emit("statechange") }
}
class FakeReg extends Events implements RegistrationLike {
  waiting: FakeWorker | null = null
  installing: FakeWorker | null = null
  updates = 0
  fail = false
  async update(): Promise<unknown> {
    this.updates++
    if (this.fail) throw new TypeError("Failed to fetch")
    return this
  }
  // A new worker file: installing, then installed (it waits).
  install(): FakeWorker {
    const worker = new FakeWorker("installing")
    this.installing = worker
    this.emit("updatefound")
    worker.set("installed")
    this.installing = null
    this.waiting = worker
    return worker
  }
}
class FakeContainer extends Events implements ContainerLike {
  constructor(public controller: unknown) { super() }
}
function setup(controlled = true, waiting: FakeWorker | null = null) {
  const reg = new FakeReg()
  reg.waiting = waiting
  const sw = new FakeContainer(controlled ? {} : null)
  const reload = vi.fn()
  const watch = new UpdateWatch(reg, sw, reload)
  const changes = vi.fn()
  watch.onChange(changes)
  return { reg, sw, reload, watch, changes }
}

describe("the update state", () => {
  it("starts with no update", () => {
    const { watch, reload } = setup()
    expect(watch.state).toBe("none")
    expect(reload).not.toHaveBeenCalled()
  })
  it("is ready when a new worker has installed under a page that an old worker controls", () => {
    const { reg, watch, changes } = setup()
    reg.install()
    expect(watch.state).toBe("ready")
    expect(changes).toHaveBeenCalledTimes(1)
  })
  it("is no update for the first install, which no worker controlled before", () => {
    const { reg, watch, changes } = setup(false)
    reg.install()
    expect(watch.state).toBe("none")
    expect(changes).not.toHaveBeenCalled()
  })
  it("is no update when the claim of the first install comes before its late installed event (WebKit)", () => {
    const { reg, sw, watch, changes } = setup(false)
    const worker = new FakeWorker("installing")
    reg.installing = worker
    reg.emit("updatefound")
    // The page is claimed before the browser delivers the event that says the worker has installed.
    sw.controller = {}
    worker.set("installed")
    worker.set("activated")
    expect(watch.state).toBe("none")
    expect(changes).not.toHaveBeenCalled()
    // A later real update still shows the button.
    reg.install()
    expect(watch.state).toBe("ready")
  })
  it("is ready at once when a worker already waits at the start, and only for a controlled page", () => {
    expect(setup(true, new FakeWorker("installed")).watch.state).toBe("ready")
    expect(setup(false, new FakeWorker("installed")).watch.state).toBe("none")
  })
  it("follows a worker that is already installing when the page starts", () => {
    const reg = new FakeReg()
    const worker = new FakeWorker("installing")
    reg.installing = worker
    const watch = new UpdateWatch(reg, new FakeContainer({}), vi.fn())
    expect(watch.state).toBe("none")
    worker.set("installed")
    expect(watch.state).toBe("ready")
  })
  it("waits while the worker is still installing", () => {
    const { reg, watch } = setup()
    const worker = new FakeWorker("installing")
    reg.installing = worker
    reg.emit("updatefound")
    expect(watch.state).toBe("none")
    worker.set("installed")
    expect(watch.state).toBe("ready")
  })
})

describe("the tap on the button", () => {
  it("tells the waiting worker to take over, and reloads once when it has", () => {
    const { reg, sw, reload, watch, changes } = setup()
    const worker = reg.install()
    watch.apply()
    expect(watch.state).toBe("updating")
    expect(worker.sent).toEqual([{ type: "skip-waiting" }])
    expect(reload).not.toHaveBeenCalled()
    sw.emit("controllerchange")
    sw.emit("controllerchange")
    expect(reload).toHaveBeenCalledTimes(1)
    expect(changes).toHaveBeenCalledTimes(2)
  })
  it("does not reload on a change of the controller that the user did not ask for", () => {
    const { reg, sw, reload } = setup()
    sw.emit("controllerchange")
    reg.install()
    sw.emit("controllerchange")
    expect(reload).not.toHaveBeenCalled()
  })
  it("does nothing while there is no update, and a second tap sends no second message", () => {
    const { reg, watch, reload } = setup()
    watch.apply()
    expect(watch.state).toBe("none")
    const worker = reg.install()
    watch.apply()
    watch.apply()
    expect(worker.sent).toHaveLength(1)
    expect(reload).not.toHaveBeenCalled()
  })
  it("only reloads when another window has switched already", () => {
    const { reg, watch, reload } = setup()
    // The other window sent the message. The worker is active now and nothing waits any more.
    reg.install().set("activated")
    reg.waiting = null
    watch.apply()
    expect(reload).toHaveBeenCalledTimes(1)
  })
  it("sends the message to the newest waiting worker when a second new build came in", () => {
    const { reg, watch } = setup()
    const first = reg.install()
    const second = reg.install()
    expect(watch.state).toBe("ready")
    watch.apply()
    expect(first.sent).toEqual([])
    expect(second.sent).toEqual([{ type: "skip-waiting" }])
  })
})

describe("the checks for a new build", () => {
  it("asks the browser for the worker file only while no update waits", async () => {
    const { reg, watch } = setup()
    watch.check()
    expect(reg.updates).toBe(1)
    reg.install()
    watch.check()
    expect(reg.updates).toBe(1)
  })
  it("does not ask at the first install, and not while a worker installs", () => {
    const first = setup(false)
    first.watch.check()
    expect(first.reg.updates).toBe(0)
    const busy = setup()
    busy.reg.installing = new FakeWorker("installing")
    busy.watch.check()
    expect(busy.reg.updates).toBe(0)
    busy.reg.installing = null
    busy.watch.check()
    expect(busy.reg.updates).toBe(1)
  })
  it("drops the button when the waiting worker is replaced and has no successor yet", () => {
    const { reg, watch, changes } = setup()
    const worker = reg.install()
    expect(watch.state).toBe("ready")
    worker.set("redundant")
    expect(watch.state).toBe("none")
    expect(changes).toHaveBeenCalledTimes(2)
    const next = reg.install()
    expect(watch.state).toBe("ready")
    next.set("redundant")
    expect(watch.state).toBe("none")
  })
  it("keeps the button for a worker that another window has switched on", () => {
    const { reg, watch } = setup()
    const worker = reg.install()
    worker.set("activated")
    expect(watch.state).toBe("ready")
  })
  it("treats a failed check, with no hub or no network, as no error", async () => {
    const { reg, watch } = setup()
    reg.fail = true
    const unhandled = vi.fn()
    process.on("unhandledRejection", unhandled)
    watch.check()
    await new Promise((resolve) => setTimeout(resolve, 5))
    process.off("unhandledRejection", unhandled)
    expect(unhandled).not.toHaveBeenCalled()
    expect(watch.state).toBe("none")
  })
  it("checks at the start, when the app comes to the front, and every 30 minutes, with no other timer", () => {
    const { reg, watch } = setup()
    const page = Object.assign(new Events(), { visibilityState: "hidden" }) as Events & PageLike
    const timers: [() => void, number][] = []
    wireUpdateChecks(watch, page, (run, ms) => { timers.push([run, ms]) })
    expect(reg.updates).toBe(1)
    page.emit("visibilitychange")
    expect(reg.updates).toBe(1)
    page.visibilityState = "visible"
    page.emit("visibilitychange")
    expect(reg.updates).toBe(2)
    expect(timers).toHaveLength(1)
    expect(timers[0]?.[1]).toBe(UPDATE_CHECK_MS)
    expect(UPDATE_CHECK_MS).toBe(30 * 60_000)
    timers[0]?.[0]()
    expect(reg.updates).toBe(3)
  })
})

describe("who watches", () => {
  it("watches in a page from the hub and never in the Mac app, which has the desktop bridge", () => {
    expect(updatesWanted(undefined)).toBe(true)
    expect(updatesWanted({ hubHost: "127.0.0.1:17037" })).toBe(false)
  })
})

describe("the button on the top bar", () => {
  const bar = (update?: "none" | "ready" | "updating"): string => topBar({ label: "Daily", now: Date.now(), sync: { state: "synced", address: null }, canUndo: false, canRedo: false, ...(update ? { update } : {}) })
  it("shows no button with no update", () => {
    expect(bar()).not.toContain("app-update")
    expect(bar("none")).not.toContain("app-update")
  })
  it("shows one amber icon button with the tip, between Redo and the cog, and no text inside", () => {
    const html = bar("ready")
    expect(html.match(/data-act="app-update"/g)).toHaveLength(1)
    expect(UPDATE_LABEL).toBe("New version ready. Tap to update.")
    expect(html).toContain(`aria-label="${UPDATE_LABEL}"`)
    expect(html).toContain(`title="${UPDATE_LABEL}"`)
    expect(html).toContain('class="ib t-warn"')
    expect(html.indexOf('data-act="redo"')).toBeLessThan(html.indexOf('data-act="app-update"'))
    expect(html.indexOf('data-act="app-update"')).toBeLessThan(html.indexOf('data-act="settings"'))
    const inner = html.match(/data-act="app-update"[^>]*>(.*?)<\/button>/)?.[1] ?? ""
    expect(inner.replace(/<[^>]*>/g, "")).toBe("")
  })
  it("disables the button while the page switches", () => {
    const html = bar("updating")
    expect(html).toMatch(/data-act="app-update"[^>]*disabled/)
    expect(html).toContain('aria-label="Updating"')
  })
})

describe("the service worker text", () => {
  const text = serviceWorkerSource("abc123", ["/index.html", "/assets/a.js"])
  it("switches on the message of the page and never by itself", () => {
    expect(text).toContain('event.data.type === "skip-waiting"')
    expect(text.match(/skipWaiting/g)).toHaveLength(1)
    const install = text.slice(text.indexOf('addEventListener("install"'), text.indexOf('addEventListener("activate"'))
    expect(install).not.toContain("skipWaiting")
  })
  it("keeps the build id in the cache name, so a new build has a new worker file", () => {
    expect(text).toContain("Build abc123.")
    expect(text).toContain('const CACHE = PREFIX + "abc123"')
    expect(serviceWorkerSource("def456", ["/index.html"])).not.toBe(text)
  })
})

// A new build of the app on the hub (Q-A 40.8). The new service worker waits. The top bar then shows
// one reload button. A tap tells the worker to take over, and the page reloads once.
// WHY a tap and no automatic reload: a reload could drop a field that the user is typing in.

export const UPDATE_CHECK_MS = 30 * 60_000
export const UPDATE_LABEL = "New version ready. Tap to update."

// The parts of the browser objects that this file uses. The tests give small fakes.
export interface WorkerLike {
  state: string
  postMessage(message: unknown): void
  addEventListener(type: "statechange", listener: () => void): void
}
export interface RegistrationLike {
  waiting: WorkerLike | null
  installing: WorkerLike | null
  update(): Promise<unknown>
  addEventListener(type: "updatefound", listener: () => void): void
}
export interface ContainerLike {
  controller: unknown
  addEventListener(type: "controllerchange", listener: () => void): void
}
export interface PageLike {
  visibilityState: string
  addEventListener(type: "visibilitychange", listener: () => void): void
}

// The Mac app loads its own bundled build and gets updates from install-mac (Q-A 14.3). It never shows the button.
// Its preload gives the page the desktop bridge. A page from the hub has none.
export const updatesWanted = (desktopBridge: unknown): boolean => !desktopBridge

export type UpdateState = "none" | "ready" | "updating"

export class UpdateWatch {
  state: UpdateState = "none"
  private readonly listeners = new Set<() => void>()
  private waiting: WorkerLike | null = null
  private reloaded = false
  private readonly followed = new WeakSet<WorkerLike>()

  constructor(
    private readonly reg: RegistrationLike,
    private readonly sw: ContainerLike,
    private readonly reload: () => void,
  ) {
    // WHY the controller test: the first install has no old build, so it is no update.
    if (reg.waiting && sw.controller) {
      this.follow(reg.waiting)
      this.ready(reg.waiting)
    }
    // WHY also now: the page can start while a new worker is still installing, after its updatefound event.
    if (reg.installing) this.follow(reg.installing)
    reg.addEventListener("updatefound", () => {
      if (reg.installing) this.follow(reg.installing)
    })
    // The first claim of a new install also fires this. Only a tap of the user starts a reload.
    sw.addEventListener("controllerchange", () => {
      if (this.state !== "updating" || this.reloaded) return
      this.reloaded = true
      this.reload()
    })
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener)
  }

  // Ask the browser for the worker file again. A new file installs as a waiting worker. No hub or no network is no error.
  // WHY not at the first install or while a worker installs: there is no old build yet, and an early second check can
  // make the browser install a second copy of the same worker. That would show a button for no new build.
  check(): void {
    if (this.state !== "none" || this.reg.installing || !this.sw.controller) return
    this.reg.update().catch(() => undefined)
  }

  // The tap on the button. The page reloads when the new worker has taken over.
  apply(): void {
    if (this.state !== "ready") return
    const worker = this.reg.waiting ?? this.waiting
    this.state = "updating"
    this.notify()
    // No waiting worker: another window of the app has switched already, so this page only needs the reload.
    if (!worker || worker.state === "activated") {
      this.reloaded = true
      this.reload()
      return
    }
    worker.postMessage({ type: "skip-waiting" })
  }

  // A new worker is ready when it has installed, if an old worker still controls the page.
  // A waiting worker that a newer one replaces (redundant) is no update any more, so the button goes away.
  // WHY the controller is read when the worker is found, not when it installs: WebKit can deliver the "installed" event
  // late, after the first install has already claimed the page. A worker found with no controller is the first install.
  private follow(worker: WorkerLike): void {
    if (this.followed.has(worker)) return
    this.followed.add(worker)
    const update = Boolean(this.sw.controller)
    worker.addEventListener("statechange", () => {
      if (worker.state === "installed" && update) this.ready(worker)
      else if (worker.state === "redundant" && worker === this.waiting && this.state === "ready") {
        this.waiting = null
        this.state = "none"
        this.notify()
      }
    })
  }

  private ready(worker: WorkerLike): void {
    this.waiting = worker
    if (this.state === "updating") return
    this.state = "ready"
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

// When to ask for a new build: now, each time the app comes back to the front, and every 30 minutes while it is open.
// There is no other timer (Q-A 40.8).
export function wireUpdateChecks(
  watch: UpdateWatch,
  page: PageLike = document,
  every: (run: () => void, ms: number) => void = (run, ms) => { setInterval(run, ms) },
): void {
  watch.check()
  page.addEventListener("visibilitychange", () => {
    if (page.visibilityState === "visible") watch.check()
  })
  every(() => watch.check(), UPDATE_CHECK_MS)
}

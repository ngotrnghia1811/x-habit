// The text of the service worker. Copied from x-pdf
// packages/editor/build/service-worker-source.ts.
//
// - One cache for the app shell of one build. The build id is in the cache
//   name, so a new build gets a new cache.
// - Cache first: the phone starts the app with no hub (Q-A 1.2).
// - A page load of the app gets the cached index.html.
// - WHY not "/" on plain HTTP: "/" of the plain port is the setup page of the
//   hub. The app sits at "/index.html" there.
// - No skipWaiting on install: an open page keeps the files of its own build.
//   The new build waits. It takes over when every page of the old one is
//   closed, or when the page asks for it after a tap on the update button
//   (the message "skip-waiting", Q-A 40.8).
// - activate removes the caches of older builds.
//
// The taps are not in this cache. They are in IndexedDB.

export function serviceWorkerSource(buildId: string, files: string[]): string {
  return `// x-habit service worker. Build ${buildId}.
const PREFIX = "x-habit-shell-"
const CACHE = PREFIX + ${JSON.stringify(buildId)}
const FILES = ${JSON.stringify(files)}
const FILE_SET = new Set(FILES)
const PAGES = self.location.protocol === "https:" ? ["/", "/index.html"] : ["/index.html"]

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  const path = url.pathname
  if (request.mode === "navigate" && PAGES.includes(path)) {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match("/index.html")).then((hit) => hit || fetch(request)))
    return
  }
  if (FILE_SET.has(path)) {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match(path)).then((hit) => hit || fetch(request)))
  }
})

// The update button of the top bar sends this after a tap. The page reloads when the new worker takes over.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "skip-waiting") self.skipWaiting()
})

// An alert that the hub pushes while the app is closed (Q-A 5.3). The payload is JSON: title, body, tag.
// The tag is the key of the alert, so the same alert never shows twice on one device.
self.addEventListener("push", (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = {} }
  const title = typeof data.title === "string" && data.title ? data.title : "x-habit"
  const options = { body: typeof data.body === "string" ? data.body : "", icon: "/icon-192.png" }
  if (typeof data.tag === "string" && data.tag) options.tag = data.tag
  event.waitUntil(self.registration.showNotification(title, options))
})

// A tap on the alert opens the app, or brings its window to the front.
self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const open = list.find((client) => "focus" in client)
      return open ? open.focus() : self.clients.openWindow(PAGES[PAGES.length - 1])
    }),
  )
})
`
}

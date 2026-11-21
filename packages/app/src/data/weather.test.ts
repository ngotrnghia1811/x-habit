import { afterEach, describe, expect, it, vi } from "vitest"
import * as Y from "yjs"
import { Store } from "./actions"
import { derive, dayStart } from "./derive"
import { logEntries, newDoc, readSettings, snapshot } from "./doc"
import { canRequest, chipText, dayView, FETCH_GAP_MS, forecastUrl, geocodeUrl, hourStrip, hourlyOf, parseCache, parseForecast, parsePlace, placeKey, rainShown, weatherKind, weatherWords, windowDates, windowDays, type Forecast } from "./weather"
import { lookupPlace, WEATHER_KEY, WeatherFeed, type Fetcher } from "./weather-feed"
import type { Place } from "./types"
import { calendarTab, hourStripHtml } from "../ui/calendar-tab"
import { settingsContent } from "../ui/settings-window"
import type { UiState, ViewData } from "../ui/view-state"

// Unit P32: the 7-day forecast of Calendar (Q-A 36.7 to 36.10).
const HCM: Place = { name: "Ho Chi Minh City", lat: 10.82, lon: 106.63, tz: "Asia/Ho_Chi_Minh" }
const at = (d: number, h = 9, m = 0): number => new Date(2026, 10, d, h, m, 0).getTime()
const keyOf = (n: number): string => `2026-11-${String(n).padStart(2, "0")}`

// A forecast answer of Open-Meteo for 7 days from the 15th, with hourly values.
function answer(first = 15, extra: Record<string, unknown> = {}): unknown {
  const days = Array.from({ length: 7 }, (_, i) => keyOf(first + i))
  const hours = days.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, "0")}:00`))
  return {
    daily: {
      time: days,
      weather_code: [0, 2, 3, 61, 71, 95, 45],
      temperature_2m_max: [18.4, 19, 20, 17.6, 2, 21, 22],
      temperature_2m_min: [9.2, 10, 11, 12, -3, 14, 15],
      precipitation_probability_max: [0, 10, 29, 60, 80, 30, null],
    },
    hourly: { time: hours, weather_code: hours.map(() => 1), temperature_2m: hours.map((_, i) => i % 24), precipitation_probability: hours.map(() => 5) },
    ...extra,
  }
}

const store = (storage: Record<string, string>) => {
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage[k] ?? null, setItem: (k: string, v: string) => { storage[k] = v }, removeItem: (k: string) => { delete storage[k] } })
}
afterEach(() => vi.unstubAllGlobals())
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve() }
const ok = (json: unknown): Fetcher => async () => ({ ok: true, json: async () => json })

describe("weather codes", () => {
  it("map to a small set of icons", () => {
    const want: Record<number, string> = { 0: "clear", 1: "clear", 2: "partly", 3: "cloudy", 45: "fog", 48: "fog", 51: "drizzle", 55: "drizzle", 57: "drizzle", 61: "rain", 65: "rain", 67: "rain", 80: "rain", 82: "rain", 71: "snow", 77: "snow", 85: "snow", 86: "snow", 95: "thunder", 96: "thunder", 99: "thunder" }
    for (const [code, kind] of Object.entries(want)) expect(weatherKind(Number(code))).toBe(kind)
    expect(weatherKind(999)).toBe("cloudy")
    expect(new Set(Object.values(want))).toEqual(new Set(["clear", "partly", "cloudy", "fog", "drizzle", "rain", "snow", "thunder"]))
  })
  it("have words for the tip, and a plain word for an unknown code", () => {
    expect(weatherWords(61)).toBe("Light rain")
    expect(weatherWords(95)).toBe("Thunderstorm")
    expect(weatherWords(1234)).toBe("Cloudy")
  })
})

describe("the rain chance", () => {
  it("shows only from 30%", () => {
    expect(rainShown(29)).toBe(false)
    expect(rainShown(30)).toBe(true)
    expect(rainShown(null)).toBe(false)
    expect(dayView({ date: keyOf(15), code: 61, max: 18.4, min: 9.2, rain: 29 }).rain).toBeNull()
    expect(dayView({ date: keyOf(15), code: 61, max: 18.4, min: 9.2, rain: 30 }).rain).toBe(30)
  })
  it("gives the full tip in words", () => {
    expect(dayView({ date: keyOf(18), code: 61, max: 18.4, min: 9.2, rain: 60 }).tip).toBe("Light rain, high 18°, low 9°, rain 60%")
    expect(dayView({ date: keyOf(18), code: 0, max: 18.6, min: -0.4, rain: 10 }).tip).toBe("Clear sky, high 19°, low 0°")
  })
})

describe("the 7-day window", () => {
  it("is today and the next 6 days in local time", () => {
    const now = at(17, 23, 50)
    expect(windowDates(now)).toEqual([17, 18, 19, 20, 21, 22, 23].map(keyOf))
    const forecast = parseForecast(answer(15), "k", now)!
    const shown = windowDays(forecast, now)
    expect([...shown.keys()]).toEqual([17, 18, 19, 20, 21].map(keyOf))
    expect(shown.has(keyOf(15))).toBe(false)
    expect(shown.has(keyOf(16))).toBe(false)
  })
  it("moves with the local date, also across a month end", () => {
    const now = new Date(2026, 10, 29, 1, 0).getTime()
    expect(windowDates(now)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"])
  })
  it("shows nothing without an answer", () => {
    expect(windowDays(null, at(15)).size).toBe(0)
  })
})

describe("the answer of the service", () => {
  it("is read into days and hourly entries, and a broken answer is null", () => {
    const f = parseForecast(answer(), "k", 5)!
    expect(f.days).toHaveLength(7)
    expect(f.days[3]).toEqual({ date: keyOf(18), code: 61, max: 17.6, min: 12, rain: 60 })
    expect(f.days[6]!.rain).toBeNull()
    expect(f.hourly).toHaveLength(7 * 24)
    for (const bad of [null, 3, "x", {}, { daily: {} }, { daily: { time: ["2026-11-15"], weather_code: [null], temperature_2m_max: [1], temperature_2m_min: [1] } }]) expect(parseForecast(bad, "k", 5)).toBeNull()
  })
  it("builds the URLs with the place, the unit and 7 days", () => {
    const url = new URL(forecastUrl(HCM, "c"))
    expect(url.origin + url.pathname).toBe("https://api.open-meteo.com/v1/forecast")
    expect(url.searchParams.get("latitude")).toBe("10.82")
    expect(url.searchParams.get("forecast_days")).toBe("7")
    expect(url.searchParams.get("timezone")).toBe("Asia/Ho_Chi_Minh")
    expect(url.searchParams.get("daily")).toBe("weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max")
    expect(url.searchParams.get("hourly")).toBe("weather_code,temperature_2m,precipitation_probability")
    expect(url.searchParams.get("temperature_unit")).toBe("celsius")
    expect(new URL(forecastUrl(HCM, "f")).searchParams.get("temperature_unit")).toBe("fahrenheit")
    const geo = new URL(geocodeUrl(" Ho Chi Minh City "))
    expect(geo.origin + geo.pathname).toBe("https://geocoding-api.open-meteo.com/v1/search")
    expect(geo.searchParams.get("name")).toBe("Ho Chi Minh City")
    expect(geo.searchParams.get("count")).toBe("1")
  })
  it("finds a place, or none", () => {
    expect(parsePlace({ results: [{ name: "Ho Chi Minh City", latitude: 10.82, longitude: 106.63, timezone: "Asia/Ho_Chi_Minh" }] })).toEqual(HCM)
    for (const bad of [null, {}, { results: [] }, { results: [{ name: "X" }] }, { results: [{ name: "", latitude: 1, longitude: 1 }] }, { results: [{ name: "X", latitude: 99, longitude: 1 }] }]) expect(parsePlace(bad)).toBeNull()
  })
})

describe("hourly entries", () => {
  it("come back for one local date, in time order", () => {
    const f = parseForecast(answer(), "k", 5)!
    const list = hourlyOf(f, keyOf(17))
    expect(list).toHaveLength(24)
    expect(list.map((h) => h.hour)).toEqual(Array.from({ length: 24 }, (_, i) => i))
    expect(list.every((h) => h.date === keyOf(17))).toBe(true)
    expect(list[5]).toEqual({ time: "2026-11-17T05:00", date: keyOf(17), hour: 5, code: 1, temp: 5, rain: 5 })
    expect(hourlyOf(f, "2026-12-31")).toEqual([])
    expect(hourlyOf(null, keyOf(17))).toEqual([])
  })
})

describe("the saved answer and the hour rule", () => {
  it("asks at once for a new place or unit, and otherwise once an hour after the last request", () => {
    const key = placeKey(HCM, "c")
    const cache: Forecast = { key, fetched: 1000, tried: 1000, days: [], hourly: [] }
    expect(canRequest(null, key, 5)).toBe(true)
    expect(canRequest(cache, key, 1000 + FETCH_GAP_MS - 1)).toBe(false)
    expect(canRequest(cache, key, 1000 + FETCH_GAP_MS)).toBe(true)
    expect(canRequest(cache, placeKey(HCM, "f"), 1001)).toBe(true)
    expect(canRequest(cache, placeKey({ ...HCM, lat: 1 }, "c"), 1001)).toBe(true)
    // A clock that went back never blocks for ever.
    expect(canRequest(cache, key, 10)).toBe(true)
  })
  it("reads a saved record and drops a broken one", () => {
    const f = parseForecast(answer(), "k", 77)!
    expect(parseCache(JSON.parse(JSON.stringify(f)))).toEqual(f)
    for (const bad of [null, 1, {}, { key: "k" }, { key: "k", fetched: "x", tried: 1, days: [], hourly: [] }]) expect(parseCache(bad)).toBeNull()
    const mixed = parseCache({ key: "k", fetched: 1, tried: 1, days: [{ date: keyOf(15), code: 1, max: 1, min: 0 }, { date: "bad" }, null], hourly: [null, 4] })!
    expect(mixed.days).toHaveLength(1)
    expect(mixed.hourly).toHaveLength(0)
  })
  it("prints the chip", () => {
    expect(chipText("Hue", at(20, 6, 0))).toBe("Forecast for Hue, updated 06:00")
    expect(chipText("Hue", 0)).toBe("No forecast yet")
  })
})

describe("the feed of this device", () => {
  const on = { weatherOn: true, place: HCM, tempUnit: "c" as const }
  it("makes no request while the weather is off or there is no place", async () => {
    store({})
    const fetcher = vi.fn(ok(answer()))
    const feed = new WeatherFeed(fetcher, () => {}, () => at(15, 14, 30))
    feed.sync({ weatherOn: false, place: HCM, tempUnit: "c" })
    feed.sync({ weatherOn: true, place: null, tempUnit: "c" })
    await flush()
    expect(fetcher).not.toHaveBeenCalled()
    expect(feed.view()).toBeNull()
  })
  it("asks once, shows the answer and keeps it for the hour", async () => {
    const saved: Record<string, string> = {}
    store(saved)
    const fetcher = vi.fn(ok(answer()))
    const changed = vi.fn()
    let now = at(15, 14, 30)
    const feed = new WeatherFeed(fetcher, changed, () => now)
    feed.sync(on)
    feed.sync(on)
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0]![0])).toContain("latitude=10.82")
    const view = feed.view()!
    expect([...view.days.keys()]).toEqual([15, 16, 17, 18, 19, 20, 21].map(keyOf))
    expect(view.place).toBe("Ho Chi Minh City")
    expect(view.fetched).toBe(now)
    expect(JSON.parse(saved[WEATHER_KEY]!).days).toHaveLength(7)
    now += FETCH_GAP_MS - 1000
    feed.sync(on)
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(1)
    now += 2000
    feed.sync(on)
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it("shows the saved answer at once on load, without a request inside the hour", async () => {
    const saved: Record<string, string> = {}
    store(saved)
    const first = new WeatherFeed(ok(answer()), () => {}, () => at(15, 14, 30))
    first.sync(on)
    await flush()
    const fetcher = vi.fn(ok(answer()))
    const second = new WeatherFeed(fetcher, () => {}, () => at(15, 14, 50))
    expect(second.view()).toBeNull()
    second.sync(on)
    expect(second.view()!.days.size).toBe(7)
    await flush()
    expect(fetcher).not.toHaveBeenCalled()
  })
  it("offline or on an error shows the last answer with its time", async () => {
    store({})
    let now = at(15, 14, 30)
    let fail = false
    const fetcher: Fetcher = async () => { if (fail) throw new TypeError("offline"); return { ok: true, json: async () => answer() } }
    const feed = new WeatherFeed(fetcher, () => {}, () => now)
    feed.sync(on)
    await flush()
    const time = feed.view()!.fetched
    fail = true
    now += FETCH_GAP_MS + 5
    feed.sync(on)
    await flush()
    const view = feed.view()!
    expect(view.fetched).toBe(time)
    expect(view.days.size).toBe(7 - 0)
    // A server error is the same.
    const bad: Fetcher = async () => ({ ok: false, json: async () => ({}) })
    const feed2 = new WeatherFeed(bad, () => {}, () => now)
    feed2.sync(on)
    await flush()
    expect(feed2.view()).toMatchObject({ fetched: time, days: expect.anything() })
  })
  it("with no answer yet shows an empty window and the muted chip text", async () => {
    store({})
    const feed = new WeatherFeed(async () => { throw new TypeError("offline") }, () => {}, () => at(15, 14, 30))
    feed.sync(on)
    await flush()
    const view = feed.view()!
    expect(view.days.size).toBe(0)
    expect(view.fetched).toBe(0)
    expect(chipText(view.place, view.fetched)).toBe("No forecast yet")
  })
  it("retries after a failed request when the device is back online, and does not retry a good answer", async () => {
    store({})
    let fail = true
    const fetcher = vi.fn<Fetcher>(async () => { if (fail) throw new TypeError("offline"); return { ok: true, json: async () => answer() } })
    const feed = new WeatherFeed(fetcher, () => {}, () => at(15, 14, 30))
    feed.sync(on)
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(1)
    feed.sync(on)
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(1)
    fail = false
    feed.retry()
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(feed.view()!.days.size).toBe(7)
    feed.retry()
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it("asks again at once for a new unit, and the old answer never shows for it", async () => {
    store({})
    const fetcher = vi.fn<Fetcher>(async (url) => ({ ok: true, json: async () => answer(15, new URL(url).searchParams.get("temperature_unit") === "fahrenheit" ? { daily: { time: [keyOf(15)], weather_code: [0], temperature_2m_max: [64], temperature_2m_min: [48], precipitation_probability_max: [0] } } : {}) }))
    const feed = new WeatherFeed(fetcher, () => {}, () => at(15, 14, 30))
    feed.sync(on)
    await flush()
    expect(feed.view()!.days.get(keyOf(15))!.max).toBe(18.4)
    feed.sync({ ...on, tempUnit: "f" })
    expect(feed.view()!.days.size).toBe(0)
    await flush()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(feed.view()!.days.get(keyOf(15))!.max).toBe(64)
    expect(feed.view()!.unit).toBe("f")
    expect(dayView(feed.view()!.days.get(keyOf(15))!).hi).toBe("64°")
  })
  it("ignores an answer that arrives after the place changed", async () => {
    store({})
    const waits: Array<(v: unknown) => void> = []
    const fetcher: Fetcher = (url) => new Promise((resolve) => { waits.push((json) => resolve({ ok: true, json: async () => json })); void url })
    const feed = new WeatherFeed(fetcher, () => {}, () => at(15, 14, 30))
    feed.sync(on)
    feed.sync({ ...on, place: { ...HCM, name: "Hue", lat: 16.46, lon: 107.59 } })
    waits[0]!(answer())
    await flush()
    expect(feed.view()!.fetched).toBe(0)
    waits[1]!(answer())
    await flush()
    expect(feed.view()!.place).toBe("Hue")
    expect(feed.view()!.days.size).toBe(7)
  })
  it("finds a place through the geocoding fetcher and says so when the lookup fails", async () => {
    expect(await lookupPlace("x", ok({ results: [{ name: "Ho Chi Minh City", latitude: 10.82, longitude: 106.63, timezone: "Asia/Ho_Chi_Minh" }] }))).toEqual(HCM)
    expect(await lookupPlace("zzz", ok({}))).toBeNull()
    await expect(lookupPlace("x", async () => ({ ok: false, json: async () => ({}) }))).rejects.toThrow()
    await expect(lookupPlace("x", async () => { throw new TypeError("offline") })).rejects.toThrow()
  })
})

describe("the shared settings", () => {
  function setup() {
    const clock = { t: at(15, 9) }
    const s = new Store(newDoc(), { id: "mac", name: "Mac" }, () => clock.t)
    s.ensureFirstRound()
    return s
  }
  it("start off, with no place and Celsius, and an old document without them loads", () => {
    const s = setup()
    expect(readSettings(s.doc)).toMatchObject({ weatherOn: false, place: null, tempUnit: "c" })
    expect(readSettings(newDoc())).toMatchObject({ weatherOn: false, place: null, tempUnit: "c" })
  })
  it("a found place turns the weather on once, a later switch stays", () => {
    const s = setup()
    expect(s.setPlace(HCM)).toBe(true)
    expect(readSettings(s.doc)).toMatchObject({ weatherOn: true, place: HCM })
    expect(s.setWeather(false)).toBe(true)
    expect(s.setPlace({ ...HCM, name: "Hue", lat: 16.46, lon: 107.59 })).toBe(true)
    expect(readSettings(s.doc).weatherOn).toBe(false)
    expect(s.setPlace(null)).toBe(true)
    expect(readSettings(s.doc).place).toBeNull()
    expect(s.setPlace(null)).toBe(false)
  })
  it("refuses a broken place and a broken unit", () => {
    const s = setup()
    expect(s.setPlace({ name: "", lat: 1, lon: 1, tz: "UTC" })).toBe(false)
    expect(s.setPlace({ name: "X", lat: 99, lon: 1, tz: "UTC" })).toBe(false)
    expect(s.setTempUnit("k" as never)).toBe(false)
    expect(s.setTempUnit("f")).toBe(true)
    expect(s.setTempUnit("f")).toBe(false)
    expect(readSettings(s.doc).tempUnit).toBe("f")
  })
  it("read a broken saved place as none", () => {
    const s = setup()
    s.doc.getMap("settings").set("place", { name: "X", lat: "1", lon: 2, tz: "UTC" })
    expect(readSettings(s.doc).place).toBeNull()
    s.doc.getMap("settings").set("weatherOn", "yes")
    expect(readSettings(s.doc).weatherOn).toBe(false)
  })
  it("add log rows without Undo steps, and no points", () => {
    const s = setup()
    const before = derive(snapshot(s.doc), at(15, 12))
    const rows = logEntries(s.doc).length
    s.setPlace(HCM)
    s.setTempUnit("f")
    s.setWeather(false)
    const after = derive(snapshot(s.doc), at(15, 12))
    expect(logEntries(s.doc).filter((e) => e.kind === "setting").map((e) => e.text)).toEqual(expect.arrayContaining(["Weather place Ho Chi Minh City", "Temperature in °F", "Weather off"]))
    expect(logEntries(s.doc).length).toBe(rows + 3)
    expect(s.history.canUndo).toBe(false)
    expect([after.total, after.today]).toEqual([before.total, before.today])
  })
  it("sync to another device, and the forecast is not in the document", () => {
    const a = setup()
    const peer = newDoc()
    a.setPlace(HCM)
    a.setTempUnit("f")
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(a.doc))
    expect(readSettings(peer)).toMatchObject({ weatherOn: true, place: HCM, tempUnit: "f" })
    expect(JSON.stringify(snapshot(a.doc))).not.toContain("weather_code")
    expect([...a.doc.share.keys()].sort()).not.toContain("weather")
  })
})

describe("the screen", () => {
  const ui = (patch: Partial<UiState> = {}): UiState => ({ tab: "calendar", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: dayStart(at(15)), ...patch }) as UiState
  const view = (s: Store, patch: Partial<UiState> = {}): ViewData => {
    const snap = snapshot(s.doc)
    return { s: snap, d: derive(snap, at(15, 14, 30)), ui: ui(patch), canUndo: false, canRedo: false }
  }
  const days = (list: number[]) => new Map(parseForecast(answer(), "k", 1)!.days.filter((d) => list.map(keyOf).includes(d.date)).map((d) => [d.date, d]))
  const feedView = (fetched = at(15, 6, 0), place = "Ho Chi Minh City") => ({ days: days([15, 16, 17, 18, 19, 20, 21]), place, fetched, unit: "c" as const })
  function setup() {
    const s = new Store(newDoc(), { id: "mac", name: "Mac" }, () => at(15, 14, 30))
    s.ensureFirstRound()
    return s
  }
  it("Month shows the weather of 7 days, the rain from 30%, and the tip", () => {
    const html = calendarTab(view(setup()), [], feedView())
    expect(html.match(/data-testid="cal-weather"/g)).toHaveLength(7)
    expect(html.match(/data-testid="cal-rain"/g)).toHaveLength(3)
    expect(html).toContain('title="Light rain, high 18°, low 12°, rain 60%"')
    expect(html).toContain("<b>18°</b><i>/9°</i>")
    expect(html).toContain("wx-clear")
    expect(html).toContain("wx-thunder")
    expect(html).toContain("Forecast for Ho Chi Minh City, updated 06:00")
  })
  it("a day outside the window has no weather", () => {
    const html = calendarTab(view(setup()), [], feedView())
    const cell = (n: number): string => new RegExp(`<button class="cal-day[^>]*data-date="${keyOf(n)}"[\\s\\S]*?</button>`).exec(html)![0]
    expect(cell(14)).not.toContain("cal-weather")
    expect(cell(22)).not.toContain("cal-weather")
    expect(cell(15)).toContain("cal-weather")
    expect(cell(21)).toContain("cal-weather")
  })
  it("Week shows the same weather in the day headers", () => {
    // The week of Monday 16 to Sunday 22 holds 6 of the 7 forecast days. The 22nd is beyond the window.
    const html = calendarTab(view(setup(), { calendarView: "week", calendarDay: dayStart(at(16)) }), [], feedView())
    expect(html.match(/data-testid="cal-weather"/g)).toHaveLength(6)
    expect(html).toContain("week-grid")
  })
  it("with the weather off the Calendar is as before", () => {
    const html = calendarTab(view(setup()), [], null)
    expect(html).not.toContain("cal-weather")
    expect(html).not.toContain("weather-chip")
    expect(html).not.toContain("has-wx")
  })
  it("with no answer yet it shows the muted chip and no cells", () => {
    const html = calendarTab(view(setup()), [], { days: new Map(), place: "Hue", fetched: 0, unit: "c" })
    expect(html).toContain("wx-chip muted")
    expect(html).toContain("No forecast yet")
    expect(html).not.toContain("cal-weather")
  })
  it("escapes the place name from the geocoding answer", () => {
    const evil = `<img src=x onerror=alert(1)>"`
    const html = calendarTab(view(setup()), [], feedView(at(15, 6), evil))
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
    const s = setup()
    s.setPlace({ name: evil, lat: 1, lon: 1, tz: "UTC" })
    const settings = settingsContent(view(s), { theme: "light", displaySizes: { text: "normal", rows: "normal", zoom: 1 } }, { state: "off", address: "" } as never, "calendar", "")
    expect(settings).not.toContain("<img")
    expect(settings).toContain("&lt;img")
  })
  it("Settings has a Calendar section with the switch, the place and the units, and search finds them", () => {
    const s = setup()
    const look = { theme: "light", displaySizes: { text: "normal", rows: "normal", zoom: 1 } } as const
    const sync = { state: "off", address: "" } as never
    const html = settingsContent(view(s), look, sync, "calendar", "")
    for (const id of ['data-testid="weather-switch"', 'data-testid="weather-place"', 'data-testid="weather-unit-c"', 'data-testid="weather-unit-f"']) expect(html).toContain(id)
    expect(html).toContain('aria-pressed="false" aria-label="Weather forecast"')
    for (const q of ["weather", "city", "celsius", "forecast"]) expect(settingsContent(view(s), look, sync, "display", q)).toContain('data-setting="')
    expect(settingsContent(view(s), look, sync, "calendar", "", { text: "Atlantis", note: "Place not found" })).toContain('class="place-note bad"')
    expect(settingsContent(view(s), look, sync, "calendar", "", { text: "Atlantis", note: "Place not found" })).toContain('value="Atlantis"')
  })
})

// Unit P33: the hour strip of the selected day (Q-A 36.10, Q-A 37.2).
describe("the hour list of one date", () => {
  const hour = (date: string, h: number, over: Partial<{ code: number; temp: number | null; rain: number | null }> = {}) => ({ time: `${date}T${String(h).padStart(2, "0")}:00`, date, hour: h, code: 61, temp: 29.4 as number | null, rain: 40 as number | null, ...over })
  const full = (date: string, over = {}) => Array.from({ length: 24 }, (_, h) => hour(date, h, over))
  const now = at(15, 17, 20)
  it("starts today at the current hour and ends at 23:00, with the current hour marked", () => {
    const list = hourStrip(parseForecast(answer(), "k", 1)!.hourly, keyOf(15), now)
    expect(list.map((c) => c.label)).toEqual(["17:00", "18:00", "19:00", "20:00", "21:00", "22:00", "23:00"])
    expect(list.filter((c) => c.current).map((c) => c.hour)).toEqual([17])
  })
  it("gives a later day of the window all 24 hours and marks none", () => {
    const list = hourStrip(parseForecast(answer(), "k", 1)!.hourly, keyOf(18), now)
    expect(list).toHaveLength(24)
    expect(list[0]!.label).toBe("00:00")
    expect(list[23]!.label).toBe("23:00")
    expect(list.some((c) => c.current)).toBe(false)
  })
  it("gives no list for a day outside the 7 days, a past day or an empty answer", () => {
    const hourly = [...full(keyOf(14)), ...full(keyOf(15)), ...full(keyOf(22)), ...full(keyOf(23))]
    expect(hourStrip(hourly, keyOf(14), now)).toEqual([])
    expect(hourStrip(hourly, keyOf(22), now)).toEqual([])
    expect(hourStrip(hourly, keyOf(23), now)).toEqual([])
    expect(hourStrip([], keyOf(15), now)).toEqual([])
    expect(hourStrip(hourly, keyOf(16), now)).toEqual([])
    // The 21st is the last day of the window from the 15th.
    expect(hourStrip(full(keyOf(21)), keyOf(21), now)).toHaveLength(24)
  })
  it("shows the rain chance only from 30%, rounded, with the full words in the tip", () => {
    const hourly = [29, 29.6, 30, null, 85.4].map((rain, i) => hour(keyOf(16), i, { rain }))
    const list = hourStrip(hourly, keyOf(16), now)
    // The rule reads the raw value: 29.6 is below 30, so it shows nothing.
    expect(list.map((c) => c.rain)).toEqual([null, null, 30, null, 85])
    expect(list[0]!.tip).toBe("00:00, light rain, 29°")
    expect(list[1]!.tip).toBe("01:00, light rain, 29°")
    expect(list[2]!.tip).toBe("02:00, light rain, 29°, rain 30%")
    expect(hourStrip([hour(keyOf(15), 17, { code: 61 })], keyOf(15), now)[0]!.tip).toBe("17:00, light rain, 29°, rain 40%")
  })
  it("prints the temperature of the unit that the answer holds, °C or °F, and a dash for no value", () => {
    const c = hourStrip([hour(keyOf(16), 5, { temp: 28.6, code: 0 }), hour(keyOf(16), 6, { temp: -0.4, code: 3 }), hour(keyOf(16), 7, { temp: null, code: 45, rain: null })], keyOf(16), now)
    expect(c.map((x) => x.temp)).toEqual(["29°", "0°", "–"])
    expect(c.map((x) => x.kind)).toEqual(["clear", "cloudy", "fog"])
    expect(c[2]!.tip).toBe("07:00, fog")
    // An answer in °F holds °F numbers. The strip prints them as they are.
    expect(hourStrip([hour(keyOf(16), 5, { temp: 84.2 })], keyOf(16), now)[0]!.temp).toBe("84°")
    const feed = parseForecast({ ...(answer(15) as object), hourly: { time: [`${keyOf(16)}T05:00`], weather_code: [0], temperature_2m: [84.2], precipitation_probability: [0] } }, "k", 1)!
    expect(hourStrip(feed.hourly, keyOf(16), now)[0]!.temp).toBe("84°")
  })
  it("keeps a clock-change day in order, with a missing hour left out and a repeated hour shown once", () => {
    // Spring forward: the service sends 23 hours. The strip shows those 23.
    const spring = full(keyOf(16)).filter((h) => h.hour !== 2)
    const a = hourStrip(spring, keyOf(16), now)
    expect(a).toHaveLength(23)
    expect(a.map((c) => c.hour).includes(2)).toBe(false)
    // Fall back: a repeated 01:00 shows once.
    const fall = [...full(keyOf(17)), hour(keyOf(17), 1, { temp: 11 })]
    const b = hourStrip(fall, keyOf(17), now)
    expect(b).toHaveLength(24)
    expect(b.filter((c) => c.hour === 1)).toHaveLength(1)
    expect(b.map((c) => c.hour)).toEqual(Array.from({ length: 24 }, (_, i) => i))
  })
  it("uses the local hour, also near midnight", () => {
    const late = at(15, 23, 59)
    expect(hourStrip(full(keyOf(15)), keyOf(15), late).map((c) => c.hour)).toEqual([23])
    const early = at(15, 0, 0)
    expect(hourStrip(full(keyOf(15)), keyOf(15), early)).toHaveLength(24)
  })
})

describe("the hour strip on the screen", () => {
  const ui = (patch: Partial<UiState> = {}): UiState => ({ tab: "calendar", tag: "all", filter: "active", tasksView: "list", editId: null, menu: null, closed: new Set(), focusName: false, lastPct: null, statsTag: "all", statsRange: "day", logFilter: { action: "all", date: "", device: "all" }, logLimit: 30, calendarView: "month", calendarDay: dayStart(at(15)), ...patch }) as UiState
  const now = at(15, 14, 30)
  function setup() {
    const s = new Store(newDoc(), { id: "mac", name: "Mac" }, () => now)
    s.ensureFirstRound()
    return s
  }
  const view = (s: Store, patch: Partial<UiState> = {}): ViewData => {
    const snap = snapshot(s.doc)
    return { s: snap, d: derive(snap, now), ui: ui(patch), canUndo: false, canRedo: false }
  }
  const f = parseForecast(answer(), "k", 1)!
  const wv = (over = {}) => ({ days: windowDays(f, now), place: "Ho Chi Minh City", fetched: at(15, 6), unit: "c" as const, hourly: f.hourly, ...over })
  it("shows the hours of today under the header of the panel, and the taps stay below", () => {
    const html = calendarTab(view(setup()), [], wv(), now)
    expect(html.match(/data-testid="hour-cell"/g)).toHaveLength(10)
    expect(html.match(/aria-current="time"/g)).toHaveLength(1)
    expect(html).toContain('class="hr-cell now"')
    expect(html.indexOf('data-testid="calendar-net"')).toBeLessThan(html.indexOf('data-testid="hour-strip"'))
    expect(html.indexOf('data-testid="hour-strip"')).toBeLessThan(html.indexOf("effective taps"))
    expect(html).toContain('title="14:00, mainly clear, 14°"')
  })
  it("shows 24 hours for a later day and nothing for a day outside the 7 days", () => {
    expect(calendarTab(view(setup(), { calendarDay: dayStart(at(18)) }), [], wv(), now).match(/data-testid="hour-cell"/g)).toHaveLength(24)
    for (const n of [14, 22, 30]) expect(calendarTab(view(setup(), { calendarDay: dayStart(at(n)) }), [], wv(), now)).not.toContain("hour-strip")
  })
  it("shows nothing when the weather is off or there are no hours, and no empty box", () => {
    expect(calendarTab(view(setup()), [], null, now)).not.toContain("hour-strip")
    expect(calendarTab(view(setup()), [], wv({ hourly: [] }), now)).not.toContain("hour-strip")
    expect(calendarTab(view(setup()), [], { days: new Map(), place: "Hue", fetched: 0, unit: "c" }, now)).not.toContain("hour-strip")
    expect(hourStripHtml(null, dayStart(at(15)), now)).toBe("")
  })
  it("shows the rain from 30% in blue cells only, in Week as well", () => {
    const hourly = [hour2(16, 8, 29), hour2(16, 9, 30), hour2(16, 10, 80)]
    const html = calendarTab(view(setup(), { calendarView: "week", calendarDay: dayStart(at(16)) }), [], wv({ hourly }), now)
    expect(html.match(/data-testid="hour-rain"/g)).toHaveLength(2)
    expect(html).toContain("30%")
    expect(html).not.toContain("29%")
  })
  it("escapes the words and leaves Daily as it was", () => {
    expect(calendarTab(view(setup()), [], wv(), now)).not.toContain("<img")
    expect(hourStripHtml(wv(), dayStart(at(16)), now)).toContain('role="list"')
  })
  const hour2 = (d: number, h: number, rain: number) => ({ time: `${keyOf(d)}T${String(h).padStart(2, "0")}:00`, date: keyOf(d), hour: h, code: 61, temp: 20, rain })
})

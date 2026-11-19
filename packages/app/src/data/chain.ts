import { addDays, counts, dayStart } from "./derive"
import type { ChainSpec, ChainType, Tap, Task } from "./types"

// Chain and break values (Q-A 21.2, Q-A 21.3, Q-A 22.2). One pure function derives every bonus
// and every break from the taps. Nothing here is stored. Undo, Redo, delete and move of a tap
// change the taps, so the next derive gives the new chains.

const MINUTE = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000

export const DEFAULT_GAP = DAY

// "12h", "2d" or "90m". null for anything else, zero included.
export function parseGap(text: string): number | null {
  const m = /^\s*(\d+)\s*([mhd])\s*$/i.exec(text)
  if (!m) return null
  const n = Number(m[1])
  const ms = n * (m[2]!.toLowerCase() === "d" ? DAY : m[2]!.toLowerCase() === "h" ? HOUR : MINUTE)
  return n > 0 && Number.isSafeInteger(ms) ? ms : null
}

// A signed whole number such as "+5", "-10" or "5". Empty gives null (no value). Anything else gives "bad".
export function parseChainNumber(text: string): number | null | "bad" {
  const clean = text.trim().replace(/^[\u2212\u2013]/, "-")
  if (clean === "") return null
  return /^[+-]?\d+$/.test(clean) && Number.isSafeInteger(Number(clean)) ? Number(clean) : "bad"
}

export function gapText(ms: number): string {
  if (ms % DAY === 0) return `${ms / DAY}d`
  if (ms % HOUR === 0) return `${ms / HOUR}h`
  return `${Math.max(1, Math.round(ms / MINUTE))}m`
}

export const chainTypeOf = (task: Pick<Task, "chain">): ChainType => task.chain ?? "off"

// The settings that a new tap of this task copies. undefined: no chain.
export function specOf(task: Task): ChainSpec | undefined {
  const type = chainTypeOf(task)
  if (type === "off") return undefined
  return { type, value: task.chainValue ?? 0, brk: task.breakValue ?? 0, gap: type === "done" ? task.chainGap ?? DEFAULT_GAP : 0 }
}

export interface ChainBreak {
  id: string
  taskId: string
  time: number
  value: number
  links: number
}

export interface ChainLive {
  taskId: string
  type: "days" | "done"
  links: number
  last: number
  // The moment that the chain breaks if the task gets no tap before it.
  breakAt: number
}

export interface ChainResult {
  bonus: Map<string, number>
  breaks: ChainBreak[]
  live: Map<string, ChainLive>
}

// Days: the chain breaks at 00:00 after a full local day with no tap. Done: it breaks when the gap passes.
const breakAtOf = (spec: ChainSpec, last: number): number => (spec.type === "days" ? addDays(dayStart(last), 2) : last + spec.gap)
const brokenAt = (spec: ChainSpec, last: number, time: number): boolean => {
  const at = breakAtOf(spec, last)
  return spec.type === "days" ? time >= at : time > at
}

export function deriveChains(taps: readonly Tap[], now: number): ChainResult {
  const byTask = new Map<string, Tap[]>()
  for (const t of taps) {
    if (!counts(t) || !t.chain) continue
    const list = byTask.get(t.taskId) ?? []
    list.push(t)
    byTask.set(t.taskId, list)
  }
  const bonus = new Map<string, number>()
  const breaks: ChainBreak[] = []
  const live = new Map<string, ChainLive>()
  for (const [taskId, list] of byTask) {
    list.sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    let last: Tap | null = null
    let links = 0
    const close = (): void => {
      // A break needs a chain of two links. Zero break value gives no row.
      if (last?.chain && links >= 2 && last.chain.brk !== 0) {
        const time = breakAtOf(last.chain, last.time)
        breaks.push({ id: `brk:${taskId}:${time}`, taskId, time, value: last.chain.brk, links })
      }
      last = null
      links = 0
    }
    for (const tap of list) {
      const spec = tap.chain as ChainSpec
      if (last?.chain && brokenAt(last.chain, last.time, tap.time)) close()
      let link = true
      if (!last) links = 1
      else if (spec.type === "days" && dayStart(tap.time) === dayStart(last.time)) link = false
      else links++
      if (link && links >= 2 && spec.value !== 0) bonus.set(tap.id, spec.value)
      last = tap
    }
    const tail = last as Tap | null
    if (!tail?.chain) continue
    const at = breakAtOf(tail.chain, tail.time)
    if (tail.chain.type === "days" ? now >= at : now > at) close()
    else live.set(taskId, { taskId, type: tail.chain.type, links, last: tail.time, breakAt: at })
  }
  breaks.sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : 1))
  return { bonus, breaks, live }
}

// The taps with their chain bonus, and one pseudo tap for each break. Every sum of points reads this list.
export function scoreTaps(taps: readonly Tap[], now: number, r: ChainResult = deriveChains(taps, now)): Tap[] {
  if (r.bonus.size === 0 && r.breaks.length === 0) return [...taps]
  const out = taps.map((t) => (r.bonus.has(t.id) ? { ...t, bonus: r.bonus.get(t.id) } : t))
  for (const b of r.breaks) {
    out.push({ id: b.id, taskId: b.taskId, value: b.value, time: b.time, deviceId: "", device: "", mark: "none", chainBreak: true })
  }
  return out
}

// What one tap adds, its own value and its chain bonus.
export const points = (tap: Tap): number => tap.value + (tap.bonus ?? 0)

// Short text for Main: "🔗 4 days" or "🔗 3, 11h left". Empty when there is no chain of 2 links.
export function chainText(live: ChainLive | undefined, now: number): string {
  if (!live || live.links < 2) return ""
  if (live.type === "days") return `\u{1F517} ${live.links} ${live.links === 1 ? "day" : "days"}`
  return `\u{1F517} ${live.links}, ${leftText(live.breakAt - now)} left`
}

export function leftText(ms: number): string {
  if (ms <= 0) return "0m"
  if (ms >= 48 * HOUR) return `${Math.floor(ms / DAY)}d`
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)}h`
  return `${Math.max(1, Math.floor(ms / MINUTE))}m`
}

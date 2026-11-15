import type { Derived } from "../data/derive"
import type { Task } from "../data/types"
import { esc, ic } from "./icons"

// The tag chips of Main and Tasks, and the tag filter of the tree.

export function tagChips(tags: Record<string, string>, current: string): string {
  const list: [string, string, string][] = [["all", "All", ""], ...Object.keys(tags).map((t): [string, string, string] => [t, t, tags[t] ?? ""])]
  if (list.length === 1) return ""
  const chips = list
    .map(
      ([v, l, c]) =>
        `<button class="chip" data-act="tag" data-v="${esc(v)}" aria-pressed="${current === v}">${c ? `<i style="background:${c}"></i>` : ic("tag", 14)}${esc(l)}</button>`,
    )
    .join("")
  return `<div class="chips" role="group" aria-label="Filter by tag">${chips}</div>`
}

// A task matches a tag by its own or inherited tags, or by an active task inside it.
export function matchesTag(d: Derived, task: Task, tag: string): boolean {
  if (tag === "all") return true
  if (d.info.get(task.id)?.tags.includes(tag)) return true
  return (d.kids.get(task.id) ?? []).some((k) => k.state === "active" && matchesTag(d, k, tag))
}

export function tagBadges(tags: Record<string, string>, names: readonly string[]): string {
  return names.map((t) => `<span class="tg" style="--tc:${tags[t] ?? "#666"}">${esc(t)}</span>`).join("")
}

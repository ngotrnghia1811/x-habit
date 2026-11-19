import { describe, expect, it } from "vitest"
import { Store } from "./actions"
import { derive } from "./derive"
import { logEntries, map, newDoc, snapshot } from "./doc"
import { alignText, canon, ICON_EMOJI, mapCaret, parseText, planTree, printLine, printTree, reconcileIds } from "./task-text"
import { TASK_ICONS } from "./palette"
import type { Task } from "./types"

const task = (id: string, name: string, extra: Partial<Task> = {}): Task => ({ id, parentId: null, order: 0, name, value: 10, icon: "spark", color: "#f07a1a", tags: [], goal: null, state: "active", created: 1, ...extra })

function setup(): { store: Store; ids: Record<string, string> } {
  const clock = { t: new Date(2026, 10, 15, 9, 0).getTime() }
  const store = new Store(newDoc(), { id: "dev1", name: "Mac" }, () => clock.t)
  store.ensureFirstRound()
  const ids: Record<string, string> = {}
  const make = (key: string, parentId: string | null, name: string, value: number | null, icon = "spark"): void => {
    const t = store.addTask(parentId)
    store.editTask(t.id, { name, value, icon })
    ids[key] = t.id
  }
  make("health", null, "Health", null, "dumbbell")
  make("pushups", ids["health"] as string, "Push-ups", 20, "dumbbell")
  make("run", ids["health"] as string, "Run", 10, "run")
  make("smoke", null, "Smoking", -40, "flame")
  return { store, ids }
}

// What the editor does at Save: the text, the ids of its lines and the tree that the text was made from.
function save(store: Store, text: string, ids: (string | null)[], base = snapshot(store.doc).tasks): ReturnType<typeof planTree> {
  const parsed = parseText(text)
  expect(parsed.errors).toEqual([])
  let n = 0
  return planTree({ rows: parsed.rows, lines: text.split("\n"), ids, base, current: snapshot(store.doc).tasks, tags: snapshot(store.doc).tags, now: 5000, newId: () => `new${++n}` })
}

describe("task text print and parse", () => {
  it("prints the tree with indent, icon, signed value, goal, tags and the hidden mark", () => {
    const tasks = [
      task("a", "Health", { value: null, icon: "dumbbell" }),
      task("b", "Push-ups", { parentId: "a", value: 20, icon: "dumbbell", goal: 600, tags: ["gym", "daily"] }),
      task("c", "Smoking", { order: 1, value: -40, icon: "flame", state: "hidden" }),
      task("d", "Old", { order: 2, state: "archived" }),
      task("e", "Gone", { order: 3, state: "deleted" }),
    ]
    // Columns: name | value | chain | chain value | break value | goal, tags, hidden. The bars line up (Q-A 26.7).
    expect(printTree(tasks).lines).toEqual([
      "🏋️ Health     |     |  |  |  |",
      "  🏋️ Push-ups | +20 |  |  |  | goal 600 #gym #daily",
      "🔥 Smoking    | -40 |  |  |  | (hidden)",
    ])
    expect(printTree(tasks).ids).toEqual(["a", "b", "c"])
  })

  it("round trips: the parse of a print gives the same fields", () => {
    const tasks = [
      task("a", "Health", { value: null, icon: "dumbbell" }),
      task("b", "Push-ups", { parentId: "a", value: 20, icon: "run", goal: 600, tags: ["gym"] }),
      task("c", "Deep", { parentId: "b", value: -5, icon: "moon", state: "hidden" }),
    ]
    const { lines } = printTree(tasks)
    const { rows, errors } = parseText(lines.join("\n"))
    expect(errors).toEqual([])
    expect(rows.map((r) => [r.depth, r.name, r.value, r.goal, r.icon, r.tags, r.hidden])).toEqual([
      [0, "Health", null, null, "dumbbell", [], false],
      [1, "Push-ups", 20, 600, "run", ["gym"], false],
      [2, "Deep", -5, null, "moon", [], true],
    ])
  })

  it("has one emoji for each of the 16 icons and reads each back", () => {
    for (const icon of TASK_ICONS) {
      expect(ICON_EMOJI[icon]).toBeTruthy()
      expect(parseText(`${ICON_EMOJI[icon]} Name`).rows[0]?.icon).toBe(icon)
      // The same emoji without the variation selector also works.
      expect(parseText(`${(ICON_EMOJI[icon] as string).replace(/\uFE0F/g, "")} Name`).rows[0]?.icon).toBe(icon)
    }
  })

  it("reads values, goal, tags and a name with spaces", () => {
    const { rows } = parseText("Read 20 pages +5 goal 30 #Books #books #focus")
    expect(rows[0]).toMatchObject({ name: "Read 20 pages", value: 5, goal: 30, icon: null, tags: ["books", "focus"], hidden: false })
    expect(parseText("A - B").rows[0]?.name).toBe("A - B")
    expect(parseText("Set goal for the week").rows[0]).toMatchObject({ name: "Set goal for the week", goal: null })
    expect(parseText("Group").rows[0]?.value).toBeNull()
    expect(parseText("Cold shower -1").rows[0]?.value).toBe(-1)
  })

  it("reports errors with the line number and blocks nothing else", () => {
    const text = ["Ok", "    Jump", "  Fine", "Bad +2x", "Two +1 +2", "goal", "Goal goal 0", "\tTab", " Odd", "#", "🍕 Pizza", "+5"].join("\n")
    const { rows, errors } = parseText(text)
    expect(errors.map((e) => e.line)).toEqual([2, 4, 5, 7, 8, 9, 10, 11, 12])
    expect(errors[0]?.message).toContain("more than one level")
    expect(errors[1]?.message).toContain("Bad number")
    expect(errors[7]?.message).toContain("not one of the 16 icons")
    expect(errors[8]?.message).toContain("name is empty")
    expect(rows.map((r) => r.name)).toEqual(["Ok", "Fine", "goal"])
    expect(parseText("  Indented first").errors[0]?.message).toContain("first line")
  })

  it("skips blank lines and tolerates CRLF", () => {
    expect(parseText("A\r\n\r\n  B\r\n").rows.map((r) => [r.line, r.depth, r.name])).toEqual([[0, 0, "A"], [2, 1, "B"]])
  })
})

describe("hidden line ids", () => {
  const prev = ["A", "  B", "C"]
  const ids = ["a", "b", "c"]
  it("keeps the id when a line is edited or indented", () => {
    expect(reconcileIds(prev, ids, ["A", "  Bx", "C"], new Map())).toEqual(["a", "b", "c"])
    expect(reconcileIds(prev, ids, ["A", "B", "C"], new Map())).toEqual(["a", "b", "c"])
  })
  it("gives a new line from Enter no id, and keeps the other ids", () => {
    expect(reconcileIds(prev, ids, ["A", "  B", "  ", "C"], new Map())).toEqual(["a", "b", null, "c"])
    expect(reconcileIds(prev, ids, ["A", "  B", "  New", "C"], new Map())).toEqual(["a", "b", null, "c"])
  })
  it("drops the id of a deleted line and keeps the ids after it", () => {
    expect(reconcileIds(prev, ids, ["A", "C"], new Map())).toEqual(["a", "c"])
  })
  it("returns a cut and pasted line to its task", () => {
    const grave = new Map<string, string>()
    const cut = ["A", "C"]
    const cutIds = reconcileIds(prev, ids, cut, grave)
    expect(reconcileIds(cut, cutIds, ["A", "C", "  B"], grave)).toEqual(["a", "c", "b"])
  })
  it("never gives one id to two lines", () => {
    expect(reconcileIds(["A"], ["a"], ["A", "A"], new Map())).toEqual(["a", null])
  })
})

describe("planTree and Save", () => {
  it("renames a task and keeps its id and its points", () => {
    const { store, ids } = setup()
    const tap = store.tap(ids["pushups"] as string)
    const print = printTree(snapshot(store.doc).tasks)
    const text = print.lines.join("\n").replace("Push-ups", "Press-ups")
    const plan = save(store, text, print.ids)
    expect(plan.label).toBe("1 changed")
    expect(store.applyTree(plan)).toBe(true)
    expect(store.task(ids["pushups"] as string)?.name).toBe("Press-ups")
    expect(map(store.doc, "taps").get(tap?.id ?? "")).toBeTruthy()
    expect(derive(snapshot(store.doc), Date.now()).byId.get(ids["pushups"] as string)).toBeTruthy()
  })

  it("changes value, goal, tags and hidden, and gives a new tag a color", () => {
    const { store, ids } = setup()
    const print = printTree(snapshot(store.doc).tasks)
    const text = print.lines.map((l) => l.includes("Run") ? "  🏃 Run +15 goal 90 #fast (hidden)" : l).join("\n")
    const plan = save(store, text, print.ids)
    expect(plan.changed).toEqual(["Run"])
    expect(Object.keys(plan.tagColors)).toEqual(["fast"])
    store.applyTree(plan)
    expect(store.task(ids["run"] as string)).toMatchObject({ value: 15, goal: 90, tags: ["fast"], state: "hidden", color: expect.any(String) })
    expect(map<string>(store.doc, "tags").get("fast")).toMatch(/^#/)
  })

  it("keeps the icon when the emoji is gone, and keeps the color always", () => {
    const { store, ids } = setup()
    const color = store.task(ids["run"] as string)?.color
    const print = printTree(snapshot(store.doc).tasks)
    const plan = save(store, print.lines.map((l) => l.includes("Run") ? "  Run +10" : l).join("\n"), print.ids)
    expect(plan.empty).toBe(true)
    expect(store.task(ids["run"] as string)).toMatchObject({ icon: "run", color })
  })

  it("adds a new line as a new task inside its parent, with the color of the parent", () => {
    const { store, ids } = setup()
    const print = printTree(snapshot(store.doc).tasks)
    const text = [...print.lines.slice(0, 3), "  📖 Read +5 #books", print.lines[3]].join("\n")
    const plan = save(store, text, [...print.ids.slice(0, 3), null, print.ids[3] as string])
    expect(plan.label).toBe("1 added")
    store.applyTree(plan)
    const added = snapshot(store.doc).tasks.find((t) => t.name === "Read")
    expect(added).toMatchObject({ parentId: ids["health"], value: 5, icon: "book", tags: ["books"], state: "active" })
    expect(added?.color).toBe(store.task(ids["health"] as string)?.color)
    // The sibling after the new line keeps its place.
    expect(printTree(snapshot(store.doc).tasks).lines).toEqual(["🏋️ Health     |     |  |  |  |", "  🏋️ Push-ups | +20 |  |  |  |", "  🏃 Run      | +10 |  |  |  |", "  📖 Read     |  +5 |  |  |  | #books", "🔥 Smoking    | -40 |  |  |  |"])
  })

  it("moves a re-indented line and a moved line", () => {
    const { store, ids } = setup()
    const print = printTree(snapshot(store.doc).tasks)
    // Smoking moves inside Health, after Run.
    const plan = save(store, [print.lines[0], print.lines[1], print.lines[2], "  " + print.lines[3]].join("\n"), print.ids)
    expect(plan.label).toBe("1 moved")
    store.applyTree(plan)
    expect(store.task(ids["smoke"] as string)?.parentId).toBe(ids["health"])
    // Then Run goes to the top level, before Health.
    const again = printTree(snapshot(store.doc).tasks)
    const plan2 = save(store, ["🏃 Run +10", "🏋️ Health", "  🏋️ Push-ups +20", "  🔥 Smoking -40"].join("\n"), [ids["run"] as string, ids["health"] as string, ids["pushups"] as string, ids["smoke"] as string], again.lines ? snapshot(store.doc).tasks : [])
    expect(plan2.moved).toContain("Run")
    store.applyTree(plan2)
    expect(printTree(snapshot(store.doc).tasks).lines[0]).toContain("🏃 Run")
    expect(printTree(snapshot(store.doc).tasks).lines[0]).toContain("| +10")
    expect(store.task(ids["run"] as string)?.parentId).toBeNull()
  })

  it("archives a removed line, keeps its points and does not archive other tasks", () => {
    const { store, ids } = setup()
    store.tap(ids["smoke"] as string)
    const total = derive(snapshot(store.doc), Date.now()).total
    const print = printTree(snapshot(store.doc).tasks)
    const plan = save(store, print.lines.slice(0, 3).join("\n"), print.ids.slice(0, 3))
    expect(plan.label).toBe("1 archived")
    store.applyTree(plan)
    expect(store.task(ids["smoke"] as string)?.state).toBe("archived")
    expect(store.task(ids["run"] as string)?.state).toBe("active")
    expect(derive(snapshot(store.doc), Date.now()).total).toBe(total)
  })

  it("counts all four kinds in the summary", () => {
    const { store } = setup()
    const print = printTree(snapshot(store.doc).tasks)
    const text = ["🏋️ Health", "  🏋️ Push-ups +25", "  🏃 Run +10", "  ✨ Walk +3", ""].join("\n")
    const plan = save(store, text, [print.ids[0] as string, print.ids[1] as string, print.ids[2] as string, null, null])
    expect(plan.label).toBe("1 added, 1 changed, 1 archived")
    expect(plan.added).toEqual(["Walk"])
    expect(plan.archived).toEqual(["Smoking"])
  })

  it("is one Undo step and one log row, and Redo repeats it", () => {
    const { store, ids } = setup()
    const print = printTree(snapshot(store.doc).tasks)
    const text = ["🏋️ Health", "  🏋️ Push-ups +25", "  ✨ Walk +3 #new"].join("\n")
    const plan = save(store, text, [print.ids[0] as string, print.ids[1] as string, null])
    const before = JSON.stringify(snapshot(store.doc).tasks.sort((a, b) => a.id.localeCompare(b.id)))
    const logs = logEntries(store.doc).length
    store.applyTree(plan)
    expect(logEntries(store.doc).length).toBe(logs + 1)
    expect(logEntries(store.doc).find((e) => e.text.startsWith("Text edit"))).toMatchObject({ kind: "edit", text: "Text edit: 1 added, 1 changed, 2 archived" })
    store.undo()
    expect(JSON.stringify(snapshot(store.doc).tasks.sort((a, b) => a.id.localeCompare(b.id)))).toBe(before)
    expect(map(store.doc, "tags").has("new")).toBe(false)
    expect(logEntries(store.doc).length).toBe(logs + 2)
    expect(logEntries(store.doc).filter((e) => e.kind === "undo").map((e) => e.text)).toEqual(["Undo: Text edit: 1 added, 1 changed, 2 archived"])
    store.redo()
    expect(store.task(ids["pushups"] as string)?.value).toBe(25)
    expect(store.history.canUndo).toBe(true)
    expect(logEntries(store.doc).length).toBe(logs + 3)
    // Original rows stay: the Text edit row is still there.
    expect(logEntries(store.doc).filter((e) => e.text.startsWith("Text edit")).length).toBe(1)
    expect(logEntries(store.doc).filter((e) => e.kind === "redo").length).toBe(1)
  })

  it("does nothing for text that equals the tree", () => {
    const { store } = setup()
    const print = printTree(snapshot(store.doc).tasks)
    const plan = save(store, print.lines.join("\n"), print.ids)
    expect(plan.empty).toBe(true)
    expect(store.applyTree(plan)).toBe(false)
  })

  it("applies only the lines that the user changed when the tree changed in between", () => {
    const { store, ids } = setup()
    const base = snapshot(store.doc).tasks
    const print = printTree(base)
    // Another device changes the value of Run and renames Push-ups after the text was made.
    store.editTask(ids["run"] as string, { value: 99 })
    store.editTask(ids["pushups"] as string, { name: "Pushes" })
    // The user renames Run in the text only.
    const text = print.lines.map((l) => l.includes("Run") ? l.replace("Run", "Jog") : l).join("\n")
    const plan = save(store, text, print.ids, base)
    store.applyTree(plan)
    expect(store.task(ids["run"] as string)).toMatchObject({ name: "Jog", value: 99 })
    expect(store.task(ids["pushups"] as string)?.name).toBe("Pushes")
    expect(printLine(task("x", "A", { value: null }), 1)).toBe("  ✨ A |  |  |  |  |")
  })
})


describe("task text columns (Q-A 26.7)", () => {
  const chained = [
    task("a", "Push-ups", { value: 20, icon: "dumbbell", chain: "days", chainValue: 5, breakValue: -20 }),
    task("b", "Run", { order: 1, value: 10, icon: "run", chain: "done", chainValue: 3, breakValue: -8, chainGap: 12 * 3_600_000 }),
    task("c", "Calm", { order: 2, value: 5, icon: "lotus", goal: 30, tags: ["mind"] }),
  ]

  it("prints chain type, chain value and break value in their columns", () => {
    expect(printTree(chained).lines).toEqual([
      "🏋️ Push-ups | +20 | days     | +5 | -20 |",
      "🏃 Run      | +10 | done 12h | +3 |  -8 |",
      "🧘 Calm     |  +5 |          |    |     | goal 30 #mind",
    ])
  })

  it("keeps every bar in the same place on every line, also with an emoji", () => {
    const bars = printTree(chained).lines.map((l) => [...l].reduce<number[]>((out, ch, i) => (ch === "|" ? [...out, [...l.slice(0, i)].reduce((w, c) => w + (/\p{Extended_Pictographic}/u.test(c) ? 2 : c === "\uFE0F" ? 0 : 1), 0)] : out), []))
    expect(bars[1]).toEqual(bars[0])
    expect(bars[2]).toEqual(bars[0])
  })

  it("reads the columns back, including the max gap and an empty column", () => {
    const { rows, errors } = parseText(printTree(chained).lines.join("\n"))
    expect(errors).toEqual([])
    expect(rows.map((r) => [r.name, r.value, r.chain, r.chainValue, r.breakValue, r.chainGap, r.goal, r.tags, r.icon])).toEqual([
      ["Push-ups", 20, "days", 5, -20, null, null, [], "dumbbell"],
      ["Run", 10, "done", 3, -8, 12 * 3_600_000, null, [], "run"],
      ["Calm", 5, "off", null, null, null, 30, ["mind"], "lotus"],
    ])
    expect(rows.every((r) => r.cols)).toBe(true)
  })

  it("reads a line with fewer columns and 2d, 90m and done without a gap", () => {
    expect(parseText("Run | +5 | done 2d | +1").rows[0]).toMatchObject({ value: 5, chain: "done", chainGap: 2 * 86_400_000, chainValue: 1, breakValue: null })
    expect(parseText("Run | +5 | done 90m").rows[0]).toMatchObject({ chainGap: 90 * 60_000 })
    expect(parseText("Run | +5 | done").rows[0]).toMatchObject({ chain: "done", chainGap: null })
    expect(parseText("Run | +5 | days | 5 | \u221220").rows[0]).toMatchObject({ chainValue: 5, breakValue: -20 })
  })

  it("still reads old text without bars and marks it as having no columns", () => {
    expect(parseText("📖 Read +5 goal 30 #books").rows[0]).toMatchObject({ name: "Read", value: 5, goal: 30, tags: ["books"], cols: false, chain: "off" })
  })

  it("reports a bad column with the line number", () => {
    const errors = parseText(["A | +5x", "B | +5 | weekly", "C | +5 | done 0h", "D | +5 | days | x", "E | +5 | | | | oops", "F | | days | +1", "G | | | | | | | extra", "H | +5 | days 2d"].join("\n")).errors
    expect(errors.map((e) => e.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(errors[0]?.message).toContain("Bad value")
    expect(errors[1]?.message).toContain("Bad chain")
    expect(errors[2]?.message).toContain("Bad max gap")
    expect(errors[3]?.message).toContain("Bad chain value")
    expect(errors[4]?.message).toContain("Unknown word")
    expect(errors[5]?.message).toContain("no chain")
    expect(errors[6]?.message).toContain("more than 5 bars")
  })

  it("aligns typed lines, fills empty columns and leaves lines without bars alone", () => {
    const text = ["Health", "  Push-ups|+20|days|+5", "  Run | +5", "  A longer name | -100 | done 2d | +50 | -300 | #x"].join("\n")
    expect(alignText(text).split("\n")).toEqual([
      "Health",
      "  Push-ups      |  +20 | days    |  +5 |      |",
      "  Run           |   +5 |         |     |      |",
      "  A longer name | -100 | done 2d | +50 | -300 | #x",
    ])
    expect(alignText(alignText(text))).toBe(alignText(text))
  })

  it("canon ignores alignment, so an aligned line counts as untouched", () => {
    const line = printLine(chained[0] as Task, 0)
    expect(canon(alignText(printTree(chained).lines.join("\n")).split("\n")[0] as string)).toBe(canon(line))
    expect(canon("A  |  +5  |   |  |  |")).toBe(canon("A | +5"))
  })

  it("keeps the caret on its line and after the same letters when the bars move", () => {
    const before = "Run | +5\nA longer name | -100"
    const after = alignText(before)
    const caret = mapCaret(before, after, "Run | +".length)
    expect(after.slice(0, caret).endsWith("+")).toBe(true)
    expect(mapCaret(before, after, 0)).toBe(0)
    expect(mapCaret("  \nX", alignText("  \nX"), 2)).toBe(2)
  })

  it("saves a chain typed in the text and keeps the chain when a line has no bars", () => {
    const { store, ids } = setup()
    const print = printTree(snapshot(store.doc).tasks)
    const text = print.lines.map((l) => (l.includes("Run") ? "  🏃 Run | +10 | done 12h | +4 | -9 |" : l)).join("\n")
    const plan = save(store, text, print.ids)
    expect(plan.label).toBe("1 changed")
    store.applyTree(plan)
    expect(store.task(ids["run"] as string)).toMatchObject({ chain: "done", chainValue: 4, breakValue: -9, chainGap: 12 * 3_600_000 })
    // A new task with a chain.
    const again = printTree(snapshot(store.doc).tasks)
    const plan2 = save(store, [...again.lines, "Swim | +7 | days | +2 | -5 |"].join("\n"), [...again.ids, null])
    store.applyTree(plan2)
    expect(snapshot(store.doc).tasks.find((t) => t.name === "Swim")).toMatchObject({ value: 7, chain: "days", chainValue: 2, breakValue: -5 })
    // Rename Run in the old way: the chain stays.
    const third = printTree(snapshot(store.doc).tasks)
    const old = third.lines.map((l) => (l.includes("Run") ? "  🏃 Jog +10" : l)).join("\n")
    store.applyTree(save(store, old, third.ids))
    expect(store.task(ids["run"] as string)).toMatchObject({ name: "Jog", chain: "done", chainValue: 4 })
    // Clear the chain with empty columns.
    const fourth = printTree(snapshot(store.doc).tasks)
    store.applyTree(save(store, fourth.lines.map((l) => (l.includes("Jog") ? "  🏃 Jog | +10 | | | |" : l)).join("\n"), fourth.ids))
    expect(store.task(ids["run"] as string)).toMatchObject({ chain: "off", chainValue: null, breakValue: null })
  })

  it("an unchanged aligned text is empty even when widths change by an edit elsewhere", () => {
    const { store } = setup()
    const print = printTree(snapshot(store.doc).tasks)
    const wider = alignText(print.lines.map((l) => (l.includes("Smoking") ? l.replace("Smoking", "Smoking a lot of cigars") : l)).join("\n"))
    const back = alignText(wider.replace("Smoking a lot of cigars", "Smoking"))
    expect(back).toBe(print.lines.join("\n"))
    expect(save(store, back, print.ids).empty).toBe(true)
  })
})

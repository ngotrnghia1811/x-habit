import os from "node:os"
import path from "node:path"

// The hub data folder. It holds rooms/x-habit.ybin.
//
// WHY X_HABIT_DATA_DIR: check:sync runs the real hub with a temp folder, so
// that it never touches the data of the user.

export function hubDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env["X_HABIT_DATA_DIR"]
  if (fromEnv !== undefined && fromEnv !== "") return path.resolve(fromEnv)
  return path.join(os.homedir(), "Library", "Application Support", "x-habit", "hub")
}

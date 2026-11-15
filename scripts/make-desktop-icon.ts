import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { iconPng } from "../packages/app/build/icon-png"

const folder = new URL("../packages/desktop/build-resources/", import.meta.url)
mkdirSync(folder, { recursive: true })
writeFileSync(fileURLToPath(new URL("icon.png", folder)), iconPng(1024))

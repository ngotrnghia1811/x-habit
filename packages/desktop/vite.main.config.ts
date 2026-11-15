import { builtinModules } from "node:module"
import { defineConfig } from "vite"

// Adapted from x-pdf. WHY one bundle: the installed app needs no node_modules folder.
const NODE = [...builtinModules, ...builtinModules.map((name) => `node:${name}`)]

export default defineConfig({
  build: {
    ssr: "src/main/index.ts",
    outDir: "dist/main",
    emptyOutDir: true,
    target: "node24",
    minify: false,
    rollupOptions: {
      external: ["electron", ...NODE],
      output: { entryFileNames: "index.mjs", format: "es" },
    },
  },
  ssr: { noExternal: true },
})

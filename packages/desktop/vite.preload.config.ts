import { defineConfig } from "vite"

// Adapted from x-pdf. The sandbox needs one CommonJS preload file.
export default defineConfig({
  build: {
    ssr: "src/preload/preload.ts",
    outDir: "dist/preload",
    emptyOutDir: true,
    target: "node24",
    minify: false,
    rollupOptions: {
      external: ["electron"],
      output: { entryFileNames: "preload.cjs", format: "cjs" },
    },
  },
  ssr: { noExternal: true },
})

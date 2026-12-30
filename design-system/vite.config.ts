import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/postcss";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The packages may be installed here or in a folder above. The cache goes beside them, so this folder never grows a node_modules of its own.
const PACKAGES = path.resolve(path.dirname(createRequire(import.meta.url).resolve("react/package.json")), "..");

/** The catalogue on its own, without the app around it. */
export default defineConfig({
  root: path.join(HERE, "catalogue"),
  base: "./",
  clearScreen: false,
  cacheDir: path.join(PACKAGES, ".vite", "design-system"),
  plugins: [react()],
  css: { postcss: { plugins: [tailwind({ base: HERE, optimize: false })] } },
  server: {
    port: 1430,
    strictPort: true,
    fs: { allow: [HERE, PACKAGES] },
  },
  build: {
    target: ["es2022", "chrome100"],
    outDir: path.join(HERE, "catalogue", "dist"),
    emptyOutDir: true,
  },
});

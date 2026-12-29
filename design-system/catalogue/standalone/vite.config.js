import tailwind from "@tailwindcss/postcss";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Without a base Tailwind looks for classes wherever the command was started, which is the repo, and finds the parts there.
export default defineConfig({
  base: "./",
  plugins: [react()],
  css: { postcss: { plugins: [tailwind({ base: import.meta.dirname, optimize: false })] } },
});

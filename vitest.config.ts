import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { designSystemAlias } from "./scripts/design-system-alias";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: designSystemAlias },
  test: {
    environment: "jsdom",
    globals: true,
    globalSetup: ["./scripts/vitest-temp-dir.ts"],
    setupFiles: ["./src/test/setup.ts"],
    // Build output holds compiled copies of the tests (tsc emits __tests__ too);
    // a failed Stryker run leaves sandbox copies in .stryker-tmp.
    exclude: [...configDefaults.exclude, "dist/**", "dist-electron/**", "release/**", ".verify/**", ".stryker-tmp/**", "appwrite/**"],
  },
});

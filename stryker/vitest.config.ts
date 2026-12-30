import { defineConfig, mergeConfig } from "vitest/config";
import baseConfig from "../vitest.config";

// Instrumented code runs several times slower: property tests outgrow Vitest's
// 5 second default, and wall-clock budget tests are skipped. Stryker still stops
// a looping mutant with its own timeout. The two sweeps play thousands of runs for
// every mutant; the tests that name each behaviour are what a mutant has to fail.
export default mergeConfig(baseConfig, defineConfig({
  test: {
    testTimeout: 60_000,
    setupFiles: ["./stryker/skip-timing-tests.ts"],
    exclude: ["electron/ipc/__tests__/chat-queue-random.test.ts", "electron/ipc/__tests__/chat-queue-words.test.ts"],
  },
}));

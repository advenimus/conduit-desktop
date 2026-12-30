import { configDefaults, defineConfig } from 'vitest/config';

// Used by `cd relay && npx vitest run`: plain Node, without the root config's renderer setup file.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: [...configDefaults.exclude],
  },
});

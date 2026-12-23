import { baseConfig } from './base.config.mjs';
import { reportAreas, securityParts } from './scope.mjs';

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  ...baseConfig('report'),
  mutate: [
    ...reportAreas,
    '!**/__tests__/**',
    '!**/*.test.{ts,tsx}',
    '!**/*.d.ts',
    ...securityParts.map((file) => `!${file}`),
  ],
  thresholds: { high: 80, low: 60, break: null },
};

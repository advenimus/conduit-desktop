import { baseConfig } from './base.config.mjs';
import { securityParts } from './scope.mjs';

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  ...baseConfig('security'),
  mutate: securityParts,
  thresholds: { high: 90, low: 80, break: 80 },
};

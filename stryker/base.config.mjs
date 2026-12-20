export function baseConfig(name) {
  return {
    testRunner: 'vitest',
    vitest: {
      configFile: 'stryker/vitest.config.ts',
      related: true,
      pool: 'forks',
    },
    coverageAnalysis: 'perTest',
    incremental: true,
    incrementalFile: `reports/mutation/${name}/stryker-incremental.json`,
    reporters: ['clear-text', 'progress', 'html'],
    htmlReporter: { fileName: `reports/mutation/${name}/mutation.html` },
    tempDirName: '.stryker-tmp',
    // Large folders no test reads. Some tests read docs/, supabase/ and appwrite/, so keep those.
    ignorePatterns: [
      'readme',
      'release-notes',
      'resources',
      'build',
      'freerdp-helper',
      'webview2-helper',
      'release',
      'dist',
      'dist-electron',
      '.verify',
      'reports',
    ],
  };
}

// Runs one restyle area that the restyle suite does not list:
// node scripts/verify/lib/restyle/run-area.mjs chat-states
// The pictures land in .verify/<run>/restyle/<area>/, as the suite's do.

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runScenarios } from '../../run.mjs';
import { buildOnce, startVite } from '../app.mjs';
import { preflight } from '../preflight.mjs';
import { createReporter } from '../report.mjs';
import { createRunContext, freePort, installSignalHandlers } from '../run-context.mjs';

const AREAS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'areas');

async function main(name) {
  if (!/^[a-z-]+$/.test(name ?? '')) throw new Error('Usage: node scripts/verify/lib/restyle/run-area.mjs <area>');
  const scenario = (await import(pathToFileURL(path.join(AREAS, `${name}.mjs`)).href)).default;
  const suite = { id: 'restyle', title: scenario.title, scenarios: [scenario] };
  const run = createRunContext({ keep: false });
  const reporter = createReporter(run, { strict: false });
  const finish = async () => {
    const failures = await run.runCleanup();
    reporter.setCleanup({ durationMs: 0, failures, leftoverProcesses: [], keptRoots: null });
    return reporter.summary();
  };
  let aborted = false;
  installSignalHandlers(run, async () => {
    aborted = true;
    await finish();
  });
  reporter.log(`artifacts: ${run.runDir}`);
  try {
    await reporter.phase('preflight', () => preflight({ backend: false }));
    const mainJs = await reporter.phase('build', () => buildOnce(run));
    const vite = await reporter.phase('vite', async () => startVite(run, await freePort(), { ownCache: true }));
    const options = { strict: false, before: null, record: false, match: false };
    await runScenarios([suite], { run, env: { mainJs, devServerUrl: vite.url }, options, reporter, isAborted: () => aborted });
  } catch (err) {
    if (!reporter.results.phases.some((p) => p.status === 'fail')) reporter.runError(err);
  }
  return finish();
}

main(process.argv[2]).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`[verify] ${err.message}`);
    process.exit(2);
  },
);

// 116 run tooling (not shipped). Paths point at the scratch folder of the 2026-12-12 run; change WT and SC first.
// Scratch: the new desktop edits a memory, the shipped 0.18.3 app opens the same file and renames another
// entry, the new desktop opens it again. Usage: node cross.mjs <work dir with Alpha.conduit> <password>
import fs from 'node:fs';
import cp from 'node:child_process';
const WT = '/Users/chris/orca/workspaces/conduit-desktop/headless-remote/.claude/worktrees/mem-116';
const SC = '/private/tmp/claude-501/s/996511608494/scratchpad/m116';
const [, , dir, password] = process.argv;
const L = (f) => import(`${WT}/scripts/verify/lib/${f}`);
const { createRunContext, freePort } = await L('run-context.mjs');
const { buildForRun, startVite, launchDevice, quitDevice } = await L('app.mjs');
const flows = await L('flows.mjs');
const ui = await L('ui.mjs');

const file = `${dir}/Alpha.conduit`;
const run = createRunContext({});
const out = { steps: [] };
const note = (s, v) => { console.log(`[cross] ${s}`, v ?? ''); out.steps.push({ s, v }); };
try {
  const mainJs = await buildForRun(run);
  const vite = await startVite(run, await freePort());
  const env = { devServerUrl: vite.url, mainJs };
  const overviewOf = async (device) => {
    const o = await ui.invoke(device, 'memory_overview');
    return o.vaults.flatMap((v) => v.memories.map((m) => ({ vaultId: v.id, ...m })));
  };

  let d = await launchDevice(run, env, 'xnew');
  await flows.enterLocalMode(d);
  await flows.openVault(d, file, password, { expect: 'unlocked' });
  const before = await overviewOf(d);
  note('new desktop sees memories', before.map((m) => m.text));
  const target = before.find((m) => m.text.includes('MEMXQ two'));
  const NEW_TEXT = 'MEMXQ two: deploys happen on Mondays (edited on the new desktop).';
  await ui.invoke(d, 'memory_edit', { vaultId: target.vaultId, memoryId: target.id, text: NEW_TEXT });
  note('new desktop edited a memory', NEW_TEXT);
  await ui.sleep(1500);
  await quitDevice(d);

  const res = cp.spawnSync(process.execPath, [`${SC}/driver/old-app.mjs`, file, password, `${SC}/runs/cross-old`, 'edit'], { encoding: 'utf8', timeout: 240_000 });
  note('older app run', res.stdout.split('\n').filter((l) => l.startsWith('[old-app]')).join(' / '));
  const oldResult = JSON.parse(fs.readFileSync(`${SC}/runs/cross-old/result.json`, 'utf8'));
  note('older app rows', oldResult.entryList.map((e) => e.name));
  note('older app search MEMXQ', oldResult.search.MEMXQ.includes('No entries or folders match'));

  d = await launchDevice(run, env, 'xnew');
  await flows.openVault(d, file, password, { expect: 'unlocked' });
  const after = await overviewOf(d);
  note('new desktop after the older app', after.map((m) => m.text));
  const entries = await ui.invoke(d, 'entry_list');
  const names = (Array.isArray(entries) ? entries : entries.entries ?? []).map((e) => e.name);
  note('new desktop entry names', names);
  out.ok = after.some((m) => m.text === NEW_TEXT) && after.length === before.length && names.some((n) => n.includes('renamed by old app'));
  note('RESULT', out.ok);
  await quitDevice(d);
  await vite.stop();
} catch (err) {
  note('FAILED', String(err.stack ?? err));
  process.exitCode = 1;
} finally {
  fs.writeFileSync(`${SC}/runs/cross-result.json`, JSON.stringify(out, null, 2));
  await run.runCleanup?.();
}

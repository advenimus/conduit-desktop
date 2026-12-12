// 116 run tooling (not shipped). Paths point at the scratch folder of the 2026-12-12 run; change WT and SC first.
// Scratch: the desktop side of the phone check, with an account so the desktop and the phone hold the
// vault together. Usage: node phone-host2.mjs <out dir> <udid> <vault file> <password>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const REPO = '/Users/chris/orca/workspaces/conduit-desktop/headless-remote/.claude/worktrees/mem-116';
const H = `${REPO}/scripts/verify`;
const { buildForRun, startVite } = await import(`${H}/lib/app.mjs`);
const { scenarioContext } = await import(`${H}/lib/context.mjs`);
const { createRunContext, freePort, installSignalHandlers } = await import(`${H}/lib/run-context.mjs`);
const { deleteTestUsers, ensureLocalAppwrite } = await import(`${H}/lib/backend.mjs`);
const { withPrivateCopy } = await import(`${H}/lib/sync-files.mjs`);
const [, , dir, udid, source, password] = process.argv;
fs.mkdirSync(dir, { recursive: true });
const log = (m) => console.log(`[host ${new Date().toISOString()}] ${m}`);
const checks = [];
const record = (ok, what, detail) => { checks.push({ ok, what, detail }); fs.writeFileSync(`${dir}/checks.json`, JSON.stringify(checks, null, 2)); log(`${ok ? 'PASS' : 'FAIL'} ${what} ${detail === undefined ? '' : JSON.stringify(detail)}`); if (!ok) throw new Error(`check failed: ${what}`); };
function onMyIphone() {
  const groups = path.join(process.env.HOME, 'Library/Developer/CoreSimulator/Devices', udid, 'data/Containers/Shared/AppGroup');
  for (const g of fs.readdirSync(groups)) {
    const meta = path.join(groups, g, '.com.apple.mobile_container_manager.metadata.plist');
    if (!fs.existsSync(meta)) continue;
    if (execFileSync('plutil', ['-extract', 'MCMMetadataIdentifier', 'raw', meta], { encoding: 'utf8' }).trim() === 'group.com.apple.FileProvider.LocalStorage') return path.join(groups, g, 'File Provider Storage');
  }
  throw new Error('no On My iPhone folder');
}
const run = createRunContext({ keep: false });
let folder = null;
let closeScenario = null;
let stopping = false;
async function finish(code) {
  if (stopping) return;
  stopping = true;
  await closeScenario?.().catch(() => {});
  await run.runCleanup();
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
  process.exit(code);
}
installSignalHandlers(run, () => finish(1));
run.onCleanup('delete test users', deleteTestUsers);
await ensureLocalAppwrite(log);
const mainJs = await buildForRun(run);
const vite = await startVite(run, await freePort());
const scoped = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log, scenario: 'm116/phone' });
closeScenario = scoped.close;
const { ctx } = scoped;
const { flows, ui } = ctx;
const scratch = path.join(run.runDir, 'scratch');
fs.mkdirSync(scratch, { recursive: true });
const signal = (s) => fs.writeFileSync(`${dir}/${s}`, '');
const phone = (s) => ctx.waitFor(() => fs.existsSync(`${dir}/phone-${s}`) || fs.existsSync(`${dir}/stop`) || null, { timeoutMs: 600_000, intervalMs: 500, label: `phone step ${s}` });
const DESK_TEXT = 'MEMXQ one: Chris prefers short answers and plain words (edited on the desktop while the phone had the vault open).';
let code = 0;
try {
  const user = await ctx.createUser('pro');
  const desk = await ctx.launchDevice('desk');
  await flows.signIn(desk, user);
  folder = path.join(onMyIphone(), `m116-${run.shortId}`);
  fs.mkdirSync(folder);
  const file = path.join(folder, 'Alpha.conduit');
  fs.copyFileSync(source, file);
  await flows.openVault(desk, file, password, { expect: 'unlocked' });
  const open = (await ui.invoke(desk, 'open_vaults_list')).vaults.find((v) => v.path === file);
  const vaultId = open.id;
  const overview = async () => (await ui.invoke(desk, 'memory_overview')).vaults.flatMap((v) => v.memories.map((m) => ({ vaultId: v.id, ...m })));
  const memoryRows = () => withPrivateCopy(file, scratch, (db) => Object.fromEntries(db.prepare("select id, config from entries where config like '%\"memory\"%' order by id").all().map((r) => [r.id, r.config])));
  const names = async () => (await ui.invoke(desk, 'entry_list', { vaultId })).map((e) => e.name);
  const before = await overview();
  record(before.length === 3, 'the desktop opened the vault and sees its three memories', before.map((m) => m.text));
  fs.writeFileSync(`${dir}/handoff.json`, JSON.stringify({ email: user.email, password: user.password, folder: path.basename(folder), file: 'Alpha.conduit', masterPassword: password, ordinaryEntry: 'Wiki', hiddenWords: ['MEMXQ', 'Memory'], signalDir: dir }));
  signal('desk-ready');
  await phone('opened');
  const target = before.find((m) => m.text.startsWith('MEMXQ one'));
  await ui.invoke(desk, 'memory_edit', { vaultId, memoryId: target.id, text: DESK_TEXT });
  await ui.invoke(desk, 'entry_create', { vaultId, name: 'Desk entry', entry_type: 'ssh', host: '10.0.0.9', port: 22 });
  await ctx.waitFor(async () => (JSON.parse((await memoryRows())[target.id]).memory_history.length === 2 ? true : null), { timeoutMs: 90_000, intervalMs: 1000, label: 'the desktop edit is in the shared file' });
  const sharedAfterDesk = await memoryRows();
  record(true, 'the desktop edited a memory and added an entry while the phone had the vault open');
  signal('desk-edited');
  await phone('phone-done');
  await ctx.waitFor(async () => ((await names()).includes('Phone entry two') ? true : null), { timeoutMs: 120_000, intervalMs: 1000, label: 'the desktop lists the phone entry' });
  const entryNames = await names();
  record(['Phone entry one', 'Phone entry two', 'Desk entry'].every((n) => entryNames.includes(n)), 'the desktop lists the phone entries and its own', entryNames);
  const after = await overview();
  record(after.length === 3 && after.some((m) => m.text === DESK_TEXT), 'after both synced the desktop still has its memory text and all three memories', after.map((m) => m.text));
  await new Promise((r) => setTimeout(r, 8000));
  const sharedAfterPhone = await memoryRows();
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  const diffs = Object.keys(sharedAfterDesk).map((id) => {
    const a = JSON.parse(sharedAfterDesk[id]);
    const b = JSON.parse(sharedAfterPhone[id] ?? 'null');
    return { id: id.slice(0, 8), semantic: JSON.stringify(canon(a)) === JSON.stringify(canon(b)), exact: sharedAfterDesk[id] === sharedAfterPhone[id], keysA: Object.keys(a), keysB: b ? Object.keys(b) : null, textSame: a.memory_text === b?.memory_text, historySame: JSON.stringify(canon(a.memory_history)) === JSON.stringify(canon(b?.memory_history)), metaSame: JSON.stringify(canon(a.memory)) === JSON.stringify(canon(b?.memory)) };
  });
  fs.writeFileSync(`${dir}/memory-diff.json`, JSON.stringify({ diffs, after: sharedAfterPhone, desk: sharedAfterDesk }, null, 2));
  record(diffs.every((d) => d.semantic) && Object.keys(sharedAfterPhone).length === 3, 'in the shared file the phone left every memory (text, history, metadata) as the desktop wrote it', diffs);
  signal('desk-done');
} catch (err) {
  record(false, `driver stopped: ${String(err.message ?? err)}`);
  code = 1;
} finally {
  signal(code === 0 ? 'finished' : 'desk-failed');
  await finish(code);
}

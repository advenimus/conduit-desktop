// 116 run tooling (not shipped). Paths point at the scratch folder of the 2026-12-12 run; change WT and SC first.
// Scratch driver: runs the shipped 0.18.3 app JS (extracted from the installed release) in an isolated
// profile, opens a vault file, and records what it shows. Usage: node old-app.mjs <vault file> <password> <out dir> <step>
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const WT = '/Users/chris/orca/workspaces/conduit-desktop/headless-remote/.claude/worktrees/mem-116';
const SC = '/private/tmp/claude-501/s/996511608494/scratchpad/m116';
const OLD_MAIN = `${SC}/old/app/dist-electron/main.js`;
const [, , vaultFile, password, outDir, step = 'inspect'] = process.argv;
const require = createRequire(`${WT}/package.json`);
const { _electron: electron } = require('playwright-core');
const { writeLauncher, electronBinary } = await import(`${WT}/scripts/verify/lib/launcher.mjs`);

fs.mkdirSync(outDir, { recursive: true });
const root = `${SC}/old-run`;
const home = `${root}/home`;
const appData = `${root}/appData`;
const dataDir = `${appData}/conduit/conduit-dev`;
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
const settingsFile = `${dataDir}/settings.json`;
const existing = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {};
fs.writeFileSync(settingsFile, JSON.stringify({ onboarding_completed: true, last_seen_whats_new_version: '0.18.3', analytics_opt_out: true, external_agents_notice_seen: true, ...existing }, null, 2));
const launcher = writeLauncher(root, { version: '0.18.3' });
const log = (m) => console.log(`[old-app] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };
const DIST = `${SC}/old/app/dist`;
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const file = path.join(DIST, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const env = { CONDUIT_DEV_SERVER_URL: base, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, USER: process.env.USER, LOGNAME: process.env.LOGNAME, SHELL: process.env.SHELL, LANG: 'en_US.UTF-8', HOME: home, CONDUIT_ENV: 'preview', CV_APPDATA: appData, CV_MAIN_JS: OLD_MAIN, CV_LOG: `${outDir}/main.log` };
const app = await electron.launch({ executablePath: electronBinary(), args: ['--use-mock-keychain', launcher], cwd: root, env, timeout: 90_000 });
const pid = app.process().pid;
app.process().stderr?.on('data', (d) => fs.appendFileSync(`${outDir}/electron.stderr`, d));
app.process().stdout?.on('data', (d) => fs.appendFileSync(`${outDir}/electron.stdout`, d));
log(`started pid ${pid}`);
let page;
for (let i = 0; i < 120 && !page; i++) {
  page = app.windows().find((p) => p.url().startsWith(base) && !p.url().includes('.html', base.length + 1));
  if (!page) await sleep(500);
}
if (!page) throw new Error('no main window');
await page.waitForLoadState('domcontentloaded');
page.on('console', (m) => fs.appendFileSync(`${outDir}/renderer.log`, `${m.type()}: ${m.text()}\n`));

const text = () => page.evaluate(() => document.body?.innerText ?? '');
const waitText = async (needle, ms = 60_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await text()).includes(needle)) return true;
    await sleep(300);
  }
  throw new Error(`timeout waiting for "${needle}"; saw: ${(await text()).slice(0, 300)}`);
};
const click = (label) => page.evaluate((l) => {
  const el = [...document.querySelectorAll('button, [role=button], a, [role=menuitem], li, label')].find((e) => e.textContent?.trim() === l);
  if (!el) return false;
  el.click();
  return true;
}, label);
const invoke = (channel, args) => page.evaluate(async ({ channel, args }) => {
  try { return { ok: true, value: await window.electron.invoke(channel, args) }; } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
}, { channel, args });
const shot = (name) => page.screenshot({ path: `${outDir}/${name}.png` });

try {
  await waitText('Continue without signing in');
  await click('Continue without signing in');
  await waitText('Open Vault File', 30_000);
  await app.evaluate(({ dialog }, fp) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fp] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: fp });
  }, vaultFile);
  log('hub shown');
  await click('Open Vault File');
  await waitText('Unlock Vault');
  await page.evaluate((pw) => {
    const input = document.querySelector('input[placeholder="Enter master password"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, pw);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, password);
  await page.evaluate(() => document.querySelector('[data-dialog-content] form button[type=submit]')?.click());
  await waitText('Enable Quick Unlock', 30_000).catch(() => {});
  await click('Not Now');
  await waitText('web-01', 60_000);
  await sleep(1500);
  log('vault unlocked');
  await shot('01-vault-open');
  const result = { step };
  result.bodyText = await text();
  const list = await invoke('entry_list', {});
  result.entryList = list.ok ? list.value.map((e) => ({ name: e.name, entry_type: e.entry_type })) : list;
  const folders = await invoke('folder_list', {});
  result.folders = folders.ok ? folders.value.map((f) => f.name) : folders;
  result.search = {};
  for (const q of ['MEMXQ', 'Memory', 'short answers', 'web']) {
    await page.evaluate((q) => {
      const input = document.querySelector('input[placeholder^="Search entries"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, q);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, q);
    await sleep(900);
    result.search[q] = (await text()).split('\n').filter(Boolean).slice(0, 40).join(' | ');
    if (q === 'MEMXQ') await shot('02-search-memxq');
  }
  await page.evaluate(() => {
    const input = document.querySelector('input[placeholder^="Search entries"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  if (step === 'edit') {
    const web = (list.value ?? []).find((e) => e.name === 'web-01');
    const upd = await invoke('entry_update', { id: web.id, name: 'web-01 (renamed by old app)' });
    result.update = upd.ok;
    await sleep(1500);
    await shot('03-after-edit');
    result.bodyAfterEdit = await text();
    const backup = await invoke('local_backup_now', {});
    result.backup = backup.ok ? 'ok' : backup;
  }
  fs.writeFileSync(`${outDir}/result.json`, JSON.stringify(result, null, 2));
  log('done');
} catch (err) {
  log(`FAILED ${err.message}`);
  await shot('failure').catch(() => {});
  fs.writeFileSync(`${outDir}/failure.txt`, String(err.stack ?? err));
  process.exitCode = 1;
} finally {
  await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
  server.close();
  await sleep(4000);
  try { process.kill(pid, 0); process.kill(pid, 'SIGKILL'); log('had to kill'); } catch { log('app exited'); }
}

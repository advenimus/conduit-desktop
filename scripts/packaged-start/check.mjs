#!/usr/bin/env node
// Starts a packaged Conduit on a throwaway CI machine and uses the parts an Electron upgrade can
// break in a package only: the window, the vault's database, a local shell and a web page. A
// packaged app is the real one (its data folder, conduit:// links, the macOS network question), so
// this refuses to run anywhere but a GitHub-hosted runner. On your own Mac use
// scripts/soak/package-test-copy.mjs.
//
//   node scripts/packaged-start/check.mjs <path to the packaged program>

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { connectPage, findPage } from '../soak/lib/cdp.mjs';
import { freePort } from '../verify/lib/run-context.mjs';

const GIVE_UP_MS = 4 * 60_000;
const STEP_MS = 30_000;
const POLL_MS = 500;
// Only a shell that ran the line prints the answer; its echo of the typed line does not hold it.
const SUM = 'echo packaged-$((40+2))-works';
const SUM_ANSWER = 'packaged-42-works';
const SWITCHES = { darwin: ['--use-mock-keychain'], linux: ['--disable-gpu'] };

async function until(label, check) {
  const deadline = Date.now() + STEP_MS;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (err) {
      last = ` (${err.message})`;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`${label}: not within ${STEP_MS / 1000} s${last}`);
}

async function servePage() {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>Start check</title><p id="text">page loaded</p>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  return { url: `http://127.0.0.1:${server.address().port}/`, close };
}

async function use(page, work) {
  const say = (text) => console.log(`ok: ${text}`);
  await page.send('Runtime.enable');
  await until('the window loads', () => page.evaluate(() => Boolean(window.electron?.invoke)));
  say(`the window loads (${await page.evaluate(() => navigator.userAgent)})`);

  await page.invoke('auth_set_local_mode');
  await page.invoke('vault_create', { filePath: path.join(work, 'start.conduit'), masterPassword: crypto.randomUUID() });
  const [{ id: vaultId }] = (await page.invoke('open_vaults_list')).vaults;
  await page.invoke('entry_create', { vaultId, name: 'start-entry', entry_type: 'ssh', host: '127.0.0.1', port: 22, username: 'nobody' });
  say('a vault is created and takes an entry');

  const sessionId = await page.invoke('local_shell_create', {});
  await page.invoke('terminal_write', { sessionId, data: [...Buffer.from(`${SUM}\r`)] });
  await until('the shell answers', async () => JSON.stringify(await page.invoke('terminal_read_buffer', { sessionId })).includes(SUM_ANSWER));
  say('a local shell runs a command');

  const web = await servePage();
  try {
    const webId = await page.invoke('web_session_create', { url: web.url, engine: 'chromium' });
    await page.invoke('web_session_create_webview', { sessionId: webId, x: 300, y: 80, width: 600, height: 400 });
    await until('the web page loads', async () =>
      (await page.invoke('web_session_read_content', { sessionId: webId, selector: '#text', format: 'text' })).includes('page loaded'));
    say('a web tab shows a page');
  } finally {
    web.close();
  }
}

async function main() {
  const exe = process.argv[2];
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
    throw new Error('Refusing: this starts the real packaged app, so it runs only on a GitHub-hosted runner.');
  }
  if (!exe || !fs.existsSync(exe)) throw new Error('Usage: node scripts/packaged-start/check.mjs <path to the packaged program>');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-start-'));
  const log = path.join(work, 'app.log');
  const fd = fs.openSync(log, 'a');
  const port = await freePort();
  const child = spawn(path.resolve(exe), [...(SWITCHES[process.platform] ?? []), `--remote-debugging-port=${port}`], { stdio: ['ignore', fd, fd] });
  const giveUp = setTimeout(() => {
    console.error('FAIL: the check ran out of time');
    child.kill('SIGKILL');
    process.exit(1);
  }, GIVE_UP_MS);
  let page = null;
  try {
    const target = await findPage(port, (url) => url.includes('/dist/index.html'));
    page = await connectPage(target.webSocketDebuggerUrl);
    await use(page, work);
    console.log('PASS: the packaged app starts and works');
  } catch (err) {
    console.error(`FAIL: ${err.message}\n--- app log ---\n${fs.readFileSync(log, 'utf8').slice(-6_000)}`);
    process.exitCode = 1;
  } finally {
    clearTimeout(giveUp);
    page?.close();
    child.kill('SIGKILL');
  }
}

main().then(() => process.exit(process.exitCode ?? 0), (err) => {
  console.error(err.message);
  process.exit(1);
});

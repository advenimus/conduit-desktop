// Saved secrets are write-only in the window: the entry page, the editor, password history, the
// one-time password and secret chips work while a watch on every IPC call, answer and message finds
// no saved secret. Stored values are read in the main process.

import path from 'node:path';
import { TOTP } from 'otpauth';
import { withStores } from './restyle-data.mjs';
import { addSecretProbe, callSecretProbe, removeSecretProbe, SECRET_PROBE_CHANNEL, secretCalls, secretHits, watchForSecrets } from './secret-watch.mjs';
import { storedEntry, storedHistory, storeRawEntry } from './stored-secrets.mjs';

const VAULT_PASSWORD = 'verify-write-only-vault-1';
const S = {
  webOld: 'verify-web-old-pw-4Rt', webPw: 'verify-web-saved-pw-8Lm', seed: 'JBSWY3DPEHPK3PXP',
  credPw: 'verify-cred-saved-pw-2Qa', credKey: 'verify-cred-saved-key-6Hn', credSeed: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  sshPw: 'verify-ssh-saved-pw-1Zc', sshKey: 'verify-ssh-saved-key-5Yv', chip: 'verify-chip-saved-pw-7Xe',
  legacy: 'verify-legacy-plain-pw-3Wb',
};
const TYPED_PW = 'verify-typed-new-pw-9Pd';
const DIALOG = '[data-dialog-content]';

const readClipboard = (ui, d) => ui.mainEval(d, ({ clipboard }) => clipboard.readText(), null, { label: 'read the clipboard' });
const writeClipboard = (ui, d, text) => ui.mainEval(d, ({ clipboard }, t) => clipboard.writeText(t), text, { label: 'set the clipboard' });

function clipboardHolds(ctx, d, value, label) {
  return ctx.waitFor(async () => (await readClipboard(ctx.ui, d)) === value, { timeoutMs: 10_000, label });
}

function openInfo(device, id) {
  return device.page.evaluate(async (entryId) => (await import('/src/lib/openDashboard.ts')).openDashboardForEntry(entryId), id);
}

async function openEditor(ctx, device, id, tab) {
  await ctx.ui.dispatchDocumentEvent(device, 'conduit:edit-entry', id);
  await ctx.waitFor(() => ctx.ui.exists(device, `${DIALOG} nav`), { timeoutMs: 15_000, label: 'the editor opens on the entry' });
  if (tab) await ctx.ui.clickText(device, tab, { exact: true, selector: `${DIALOG} nav button` });
}

async function saveEditor(ctx, device) {
  await ctx.ui.clickText(device, 'Save', { exact: true, selector: `${DIALOG} button` });
  await ctx.waitFor(async () => !(await ctx.ui.exists(device, DIALOG)), { timeoutMs: 15_000, label: 'the editor closes after Save' });
}

/** Codes the seed gives now and one period either side, so a code read at a boundary still matches. */
function codesNear(seed) {
  const totp = new TOTP({ secret: seed, digits: 6, period: 30 });
  return [-30_000, 0, 30_000].map((d) => totp.generate({ timestamp: Date.now() + d }));
}

async function seed(ctx, device) {
  const { flows } = ctx;
  const web = await flows.addEntry(device, { name: 'wo-web', entry_type: 'web', host: 'https://intranet.example', username: 'ana', password: S.webOld, totp_secret: S.seed, config: { totp_digits: 6, totp_issuer: 'Intranet' } });
  await flows.updateEntry(device, web.id, { password: S.webPw, notes: `Admin: !!${S.chip}!!` });
  const cred = await flows.addEntry(device, { name: 'wo-login', entry_type: 'credential', host: null, port: null, username: 'admin', password: S.credPw, private_key: S.credKey, totp_secret: S.credSeed });
  const ssh = await flows.addEntry(device, { name: 'wo-ssh', host: '127.0.0.1', username: 'root', password: S.sshPw, private_key: S.sshKey });
  const legacyId = await storeRawEntry(device, { name: 'wo-legacy', entry_type: 'ssh', host: '127.0.0.2', notes: `db: !!${S.legacy}!!` });
  await flows.refreshEntries(device);
  return { web: web.id, cred: cred.id, ssh: ssh.id, legacy: legacyId };
}

async function entryPage(ctx, device, ids) {
  const { ui } = ctx;
  await openInfo(device, ids.web);
  const code = await ctx.waitFor(async () => {
    const text = await device.page.evaluate(() => document.querySelector('[data-cv-totp-code]')?.textContent?.replace(/\s/g, '') ?? '');
    return /^\d{6}$/.test(text) ? text : null;
  }, { timeoutMs: 15_000, label: 'the entry page shows a one-time password' });
  ctx.check(codesNear(S.seed).includes(code), `the entry page shows the seed's current code (${code}), worked out in the main process`);
  await ctx.shot(device, 'write-only-entry-page');

  await ui.clickSelector(device, 'button[title="Copy password"]');
  await clipboardHolds(ctx, device, S.webPw, 'Copy password puts the saved password on the clipboard');
  await ui.clickSelector(device, 'button[title="Copy code"]');
  await ctx.waitFor(async () => codesNear(S.seed).includes(await readClipboard(ui, device)), { timeoutMs: 10_000, label: 'Copy code puts the current code on the clipboard' });
  await ui.clickSelector(device, `[data-cv-secret-chip] button[title="Copy"]`);
  await clipboardHolds(ctx, device, S.chip, "a secret chip's Copy puts its value on the clipboard");
  ctx.check(!(await ui.exists(device, '[data-cv-secret-chip] button[title="Reveal"]')), 'a secret chip has no Reveal');
  ctx.step('the entry page: the current one-time password, Copy password, Copy code and the chip copy all work from the main process');

  await openInfo(device, ids.legacy);
  await ui.waitForText(device, 'Unencrypted secret', { timeoutMs: 15_000 });
  ctx.step('a plain-text secret an older app left in notes shows as "Unencrypted secret", without its value');
}

async function history(ctx, device, ids) {
  const { ui } = ctx;
  await openInfo(device, ids.web);
  await ui.clickSelector(device, 'button[title="Password history"]');
  await ui.waitForText(device, 'Password history', { timeoutMs: 15_000 });
  ctx.check(!(await ui.exists(device, `${DIALOG} button[title="Show password"]`)), 'password history has no Show password');
  await ctx.shot(device, 'write-only-history');
  await ui.clickSelector(device, `${DIALOG} button[title="Copy password"]`);
  await clipboardHolds(ctx, device, S.webOld, 'history Copy puts the old password on the clipboard');
  await ui.clickSelector(device, `${DIALOG} button[title="Restore this password"]`);
  await ui.clickText(device, 'Restore', { exact: true, selector: `${DIALOG} button` });
  await ctx.waitFor(async () => (await storedEntry(device, ids.web))?.password === S.webOld, { timeoutMs: 10_000, label: 'Restore makes the old password current' });
  ctx.check((await storedHistory(device, ids.web)).some((h) => h.password === S.webPw), 'the replaced password is kept in history');
  await ui.clickText(device, 'Done', { exact: true, selector: `${DIALOG} button` });
  ctx.step('password history: Copy and Restore work through the main process; the old password is current and the replaced one is in history');
}

async function editor(ctx, device, ids) {
  const { ui } = ctx;
  await openEditor(ctx, device, ids.web, 'Credentials');
  ctx.check(await ui.exists(device, '[data-cv-saved-secret="kept"]'), 'the editor says a password is saved');
  const typed = await device.page.evaluate((sel) => document.querySelector(sel)?.value ?? null, `${DIALOG} input[type="password"]`);
  ctx.checkEqual(typed, '', 'the password field is empty: the saved value is never loaded');
  await ctx.shot(device, 'write-only-editor');
  await ui.clickText(device, 'General', { exact: true, selector: `${DIALOG} nav button` });
  await ui.typeInto(device, `${DIALOG} input`, 'wo-web renamed');
  await saveEditor(ctx, device);
  const web = await storedEntry(device, ids.web);
  ctx.checkEqual([web.name, web.password, web.totp_secret], ['wo-web renamed', S.webOld, S.seed], 'a save that types no secret keeps the saved password and one-time password');

  await openEditor(ctx, device, ids.cred, 'Credentials');
  await ui.typeInto(device, `${DIALOG} input[type="password"]`, TYPED_PW);
  await saveEditor(ctx, device);
  const cred = await storedEntry(device, ids.cred);
  ctx.checkEqual([cred.password, cred.private_key, cred.totp_secret], [TYPED_PW, S.credKey, S.credSeed], 'a typed password replaces the saved one; the key and seed are kept');
  ctx.check((await storedHistory(device, ids.cred)).some((h) => h.password === S.credPw), 'the replaced password is in history');

  await openEditor(ctx, device, ids.ssh, 'Credentials');
  await ui.clickText(device, 'Remove', { exact: true, selector: '[data-cv-saved-secret="kept"] button', index: 1 });
  await saveEditor(ctx, device);
  const ssh = await storedEntry(device, ids.ssh);
  ctx.checkEqual([ssh.password, ssh.private_key], [S.sshPw, null], 'Remove clears the saved key; the password is kept');
  ctx.step('the editor: an untouched secret is kept, a typed one replaces it, Remove clears it, and history records the change');
}

export async function secretsWriteOnly(ctx) {
  const { flows, ui } = ctx;
  const device = await ctx.launchDevice('wo');
  const before = await readClipboard(ui, device);
  ctx.run.onCleanup('put the clipboard back', () => writeClipboard(ui, device, before).catch(() => undefined));
  await flows.enterLocalMode(device);
  await flows.createVault(device, path.join(ctx.cloudDir, 'WriteOnly.conduit'), VAULT_PASSWORD);
  const ids = await seed(ctx, device);
  ctx.step('a web entry with a password, an old password in history, a one-time password and a secret chip; a stored login with a password, key and one-time password; an SSH entry with a password and key; an entry an older app left with a plain-text secret in its notes');

  await addSecretProbe(ui, device, S.webPw);
  ctx.run.onCleanup('remove the secret probe', () => removeSecretProbe(ui, device).catch(() => undefined));
  const watching = await watchForSecrets(ui, device, Object.values(S));
  ctx.check(watching.ok, 'the main process IPC can be watched');
  ctx.step(`watching ${watching.channels} IPC channels for ${Object.keys(S).length} saved secrets`);

  await entryPage(ctx, device, ids);
  await history(ctx, device, ids);
  await editor(ctx, device, ids);
  for (const id of Object.values(ids)) {
    await ui.invoke(device, 'entry_get', { id });
    await ui.invoke(device, 'entry_resolve_credential', { id });
    await ui.invoke(device, 'password_history_list', { entry_id: id });
  }
  await ui.invoke(device, 'credential_get', { id: ids.cred });
  await withStores(device, (_, s) => s.entry.getState().loadAll(), null, { label: 'reload every list' });

  const calls = await secretCalls(ui, device);
  for (const channel of ['entry_list', 'entry_get', 'entry_totp_code', 'entry_copy_password', 'entry_copy_field', 'secret_ref_copy', 'password_history_list', 'password_history_copy', 'password_history_restore', 'entry_update', 'credential_get']) {
    ctx.check(calls.includes(channel), `the watch saw ${channel}`);
  }
  ctx.checkEqual(await secretHits(ui, device), [], 'no call from the window, no answer to it and no message to it held a saved secret');

  await callSecretProbe(ui, device);
  ctx.checkEqual(await secretHits(ui, device), [`answer to ${SECRET_PROBE_CHANNEL} (secret 2)`], 'the watch sees a saved secret in an answer that holds it');
  ctx.step('the window never received a saved secret while showing, copying, restoring and editing them');
}

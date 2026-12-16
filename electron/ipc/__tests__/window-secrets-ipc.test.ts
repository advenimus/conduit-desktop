// @vitest-environment node
/**
 * Saved secrets are write-only in the window: no answer to any call the window makes holds a
 * password, key, one-time password seed, a secret in notes or an old password, for any entry
 * type. Edits keep, replace or clear a secret; copying, typing and the current one-time password
 * happen in the main process. Runs on a real vault.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
const clipboard: string[] = [];
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  clipboard: { write: async ([item]: Array<{ items: Record<string, string> }>) => void clipboard.push(item.items['text/plain']), readText: async () => '', clear: () => undefined },
  ClipboardItem: class { constructor(readonly items: Record<string, unknown>) {} },
  shell: { openExternal: async () => undefined, openPath: async () => '' },
  app: { getPath: () => os.tmpdir() },
}));

const typed: string[] = [];
vi.mock('../../services/autotype/global-type.js', () => ({
  globalTypeText: async (t: string) => void typed.push(`global:${t}`),
  globalSendTab: async () => void typed.push('global:Tab'),
}));

let state: ReturnType<typeof fakeState>;
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));

const { ConduitVault } = await import('../../services/vault/vault.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { DestinationPins, memoryPinStorage } = await import('../../services/secrets/destination-pin.js');
const { createEmbeddedSecret } = await import('../../services/secrets/embedded-secrets.js');
const { registerEntryHandlers } = await import('../entry.js');
const { registerEntryLoginHandlers } = await import('../entry-login.js');
const { registerEntrySecretHandlers } = await import('../entry-secrets.js');
const { registerCredentialHandlers } = await import('../credential.js');
const { registerPasswordHistoryHandlers } = await import('../password-history.js');
const { registerSecretHandlers } = await import('../secrets.js');
const { registerKnowledgeHandlers } = await import('../knowledge.js');

type Vault = InstanceType<typeof ConduitVault>;

// RFC 6238 test seed.
const SEED = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const S = {
  sshPw: 'ssh-saved-pw-11', sshKey: 'ssh-saved-key-12', rdpPw: 'rdp-saved-pw-13', vncPw: 'vnc-saved-pw-14',
  webPw: 'web-saved-pw-15', webOld: 'web-old-pw-16', credPw: 'cred-saved-pw-17', credKey: 'cred-saved-key-18',
  credSeed: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', keyOnly: 'sshkey-saved-key-19', gwPw: 'gateway-saved-pw-20',
  cmdPw: 'command-saved-pw-21', notesPw: 'notes-plain-pw-22', docPw: 'doc-plain-pw-23', chip: 'chip-saved-pw-24',
  seed: SEED,
};
const SECRETS = Object.values(S);

function fakeState(vault: Vault) {
  const openVaults = new OpenVaultRegistry<Vault>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault });
  const sent: string[] = [];
  return {
    sent,
    openVaults,
    destinationPins: new DestinationPins(memoryPinStorage()),
    authService: { getAuthState: () => ({ authMode: 'local', user: { email: 'me@example.test' } }) },
    sessionDrivers: { userInputRefusal: () => null },
    chatSessionIdle: { touched: () => undefined },
    terminalManager: { write: (id: string, data: Uint8Array) => void sent.push(`${id}:${new TextDecoder().decode(data)}`) },
    webManager: {
      typeText: async (id: string, t: string) => void sent.push(`${id}:${t}`),
      sendKey: (id: string, k: string) => void sent.push(`${id}:<${k}>`),
    },
  };
}

let dir: string;
let vault: Vault;
let ids: Record<string, string>;

const invoke = async (channel: string, args: Record<string, unknown> = {}) => {
  const fn = handlers.get(channel);
  if (!fn) throw new Error(`no handler for ${channel}`);
  return fn({}, { vaultId: 'lin-A', ...args });
};
const leaks = (value: unknown) => SECRETS.filter((s) => (JSON.stringify(value) ?? '').includes(s));

function seed(v: Vault): Record<string, string> {
  const ssh = v.createEntry({ name: 'ssh', entry_type: 'ssh', host: 'h', username: 'u', password: S.sshPw, private_key: S.sshKey, notes: `db !!${S.notesPw}!!` });
  const rdp = v.createEntry({ name: 'rdp', entry_type: 'rdp', host: 'h', username: 'u', password: S.rdpPw });
  const vnc = v.createEntry({ name: 'vnc', entry_type: 'vnc', host: 'h', password: S.vncPw });
  const web = v.createEntry({
    name: 'web', entry_type: 'web', host: 'https://w', username: 'u', password: S.webOld, totp_secret: S.seed,
    config: { totp_digits: 8 },
  });
  v.recordPasswordHistory(web.id, 'u', S.webOld, null);
  v.updateEntry(web.id, { password: S.webPw });
  const cred = v.createEntry({ name: 'cred', entry_type: 'credential', username: 'c', password: S.credPw, private_key: S.credKey, totp_secret: S.credSeed });
  const key = v.createEntry({ name: 'key', entry_type: 'credential', credential_type: 'ssh_key', private_key: S.keyOnly, config: { public_key: 'ssh-ed25519 AAA' } });
  const gw = v.createEntry({ name: 'gw', entry_type: 'credential', credential_type: 'rd_gateway', username: 'g', password: S.gwPw, config: { gatewayHostname: 'gw' } });
  const cmd = v.createEntry({ name: 'cmd', entry_type: 'command', username: 'c', password: S.cmdPw, config: { command: 'ls', runAsMode: 'credential' } });
  const doc = v.createEntry({ name: 'doc', entry_type: 'document', config: { content: `doc !!${S.docPw}!!` } });
  const linked = v.createEntry({ name: 'linked', entry_type: 'ssh', host: 'h', credential_id: cred.id });
  const chip = createEmbeddedSecret(v, web.id, 'Admin', S.chip);
  return { ssh: ssh.id, rdp: rdp.id, vnc: vnc.id, web: web.id, cred: cred.id, key: key.id, gw: gw.id, cmd: cmd.id, doc: doc.id, linked: linked.id, chip: chip.id };
}

beforeEach(() => {
  handlers.clear();
  clipboard.length = 0;
  typed.length = 0;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-window-secrets-'));
  vault = new ConduitVault(path.join(dir, 'v.conduit'));
  vault.initialize('pw-for-tests');
  ids = seed(vault);
  state = fakeState(vault);
  registerEntryHandlers();
  registerEntryLoginHandlers();
  registerEntrySecretHandlers();
  registerCredentialHandlers(state as never);
  registerPasswordHistoryHandlers();
  registerSecretHandlers();
  registerKnowledgeHandlers();
});

afterEach(() => {
  vault.lock();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('no answer to the window holds a saved secret, for any entry type', () => {
  it('lists, reads and resolves every entry without a secret', async () => {
    const answers: unknown[] = [await invoke('entry_list'), await invoke('credential_list')];
    for (const id of Object.values(ids)) {
      answers.push(await invoke('entry_get', { id }));
      answers.push(await invoke('entry_resolve_credential', { id }));
      answers.push(await invoke('password_history_list', { entry_id: id }));
      answers.push(await invoke('entry_totp_code', { id }));
      answers.push(await invoke('secret_list_owned', { owner_id: id }));
    }
    for (const id of [ids.cred, ids.key, ids.gw, ids.chip]) answers.push(await invoke('credential_get', { id }));

    expect(leaks(answers)).toEqual([]);
  });

  it('says which secrets each entry has saved', async () => {
    expect(await invoke('entry_get', { id: ids.ssh })).toMatchObject({ has_password: true, has_private_key: true, has_totp: false, username: 'u' });
    expect(await invoke('entry_get', { id: ids.web })).toMatchObject({ has_password: true, has_private_key: false, has_totp: true });
    expect(await invoke('entry_get', { id: ids.doc })).toMatchObject({ has_password: false, config: { content: 'doc [SECRET_1]' } });
    expect(await invoke('credential_get', { id: ids.cred })).toMatchObject({ has_password: true, has_private_key: true, has_totp: true, username: 'c' });
    expect(await invoke('entry_resolve_credential', { id: ids.linked })).toMatchObject({ username: 'c', has_password: true, has_private_key: true });
  });

  it('shows plain-text secrets in notes as tokens in every list and answer', async () => {
    const listed = (await invoke('entry_list')) as { id: string; notes: string | null }[];
    expect(listed.find((e) => e.id === ids.ssh)?.notes).toBe('db [SECRET_1]');
    expect(((await invoke('entry_get', { id: ids.ssh })) as { notes: string }).notes).toBe('db [SECRET_1]');
  });

  it('answers writes, moves and copies without a secret', async () => {
    const answers: unknown[] = [];
    answers.push(await invoke('entry_update', { id: ids.ssh, name: 'ssh renamed' }));
    answers.push(await invoke('entry_update', { id: ids.ssh, notes: 'db [SECRET_1] and more' }));
    answers.push(await invoke('entry_duplicate', { id: ids.web }));
    answers.push(await invoke('entry_move', { id: ids.web, folder_id: null }));
    answers.push(await invoke('credential_update', { id: ids.cred, name: 'cred 2' }));
    answers.push(await invoke('entry_copy_password', { id: ids.web }));
    answers.push(await invoke('entry_copy_field', { id: ids.cred, field: 'private_key' }));
    const history = (await invoke('password_history_list', { entry_id: ids.web })) as { id: string }[];
    answers.push(await invoke('password_history_copy', { id: history[0].id }));
    answers.push(await invoke('password_history_restore', { id: history[0].id }));
    answers.push(await invoke('secret_ref_copy', { ref: { kind: 'secret', id: ids.chip, field: null, pending: false } }));

    expect(leaks(answers)).toEqual([]);
  });
});

describe('editing a saved secret from the window', () => {
  const stored = () => vault.getEntry(ids.web);

  it('keeps an unchanged secret, records no history and changes nothing else', async () => {
    const before = vault.listPasswordHistory(ids.web).length;
    await invoke('entry_update', { id: ids.web, name: 'web 2' });

    expect(stored()).toMatchObject({ name: 'web 2', password: S.webPw, totp_secret: S.seed });
    expect(vault.listPasswordHistory(ids.web)).toHaveLength(before);
  });

  it('replaces a typed one and records the old one in history', async () => {
    const before = vault.listPasswordHistory(ids.web).length;
    await invoke('entry_update', { id: ids.web, password: 'brand-new-pw' });

    expect(stored().password).toBe('brand-new-pw');
    const history = vault.listPasswordHistory(ids.web);
    expect(history).toHaveLength(before + 1);
    expect(history[0].password).toBe(S.webPw);
  });

  it('clears on request and records the old one in history', async () => {
    await invoke('entry_update', { id: ids.web, password: null, totp_secret: null });

    expect(stored()).toMatchObject({ password: null, totp_secret: null });
    expect(vault.listPasswordHistory(ids.web)[0].password).toBe(S.webPw);
  });

  it('keeps, replaces and clears a stored login the same way', async () => {
    await invoke('credential_update', { id: ids.cred, name: 'renamed' });
    expect(vault.getCredential(ids.cred)).toMatchObject({ password: S.credPw, private_key: S.credKey, totp_secret: S.credSeed });
    await invoke('credential_update', { id: ids.cred, password: 'typed-pw', private_key: null });
    expect(vault.getCredential(ids.cred)).toMatchObject({ password: 'typed-pw', private_key: null, totp_secret: S.credSeed });
  });

  it('puts plain-text secrets back where the window kept their tokens', async () => {
    await invoke('entry_update', { id: ids.doc, config: { content: 'moved [SECRET_1]' } });

    const doc = vault.getEntryMeta(ids.doc);
    expect(JSON.stringify(doc.config)).not.toContain('[SECRET_1]');
    expect(JSON.stringify(doc.config)).toMatch(/\{\{secret:/);
    const secrets = vault.listEntries().filter((e) => (e.config as { embedded?: { owner_id: string } }).embedded?.owner_id === ids.doc);
    expect(secrets.map((e) => vault.getEntry(e.id).password)).toEqual([S.docPw]);
  });

  it('refuses a token the stored text does not have, saving nothing', async () => {
    await expect(invoke('entry_update', { id: ids.ssh, notes: '[SECRET_2]', name: 'x' })).rejects.toThrow('[SECRET_2] is not a secret');
    expect(vault.getEntryMeta(ids.ssh)).toMatchObject({ name: 'ssh', notes: `db !!${S.notesPw}!!` });
  });
});

describe('the one-time password on the entry page', () => {
  it('is the current code and its time left, never the seed', async () => {
    vi.useFakeTimers({ now: 59_000, toFake: ['Date'] });
    try {
      expect(await invoke('entry_totp_code', { id: ids.web })).toStrictEqual({ code: '94287082', remainingSeconds: 1, period: 30 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('is null for an entry with no one-time password', async () => {
    expect(await invoke('entry_totp_code', { id: ids.ssh })).toBeNull();
  });
});

describe('copying a saved secret', () => {
  it('puts the value on the clipboard in the main process and tells the window only whether there was one', async () => {
    expect(await invoke('entry_copy_field', { id: ids.cred, field: 'password' })).toBe(true);
    expect(await invoke('entry_copy_field', { id: ids.key, field: 'private_key' })).toBe(true);
    expect(await invoke('entry_copy_field', { id: ids.rdp, field: 'private_key' })).toBe(false);
    expect(clipboard).toEqual([S.credPw, S.keyOnly]);
  });

  it('copies the current one-time password, not the seed', async () => {
    expect(await invoke('entry_copy_field', { id: ids.web, field: 'totp' })).toBe(true);
    expect(clipboard[0]).toMatch(/^\d{8}$/);
  });

  it('refuses a field that is not a saved secret', async () => {
    await expect(invoke('entry_copy_field', { id: ids.web, field: 'totp_secret' })).rejects.toThrow('Unknown secret field');
  });
});

describe('password history in the window', () => {
  const rows = async () => (await invoke('password_history_list', { entry_id: ids.web })) as { id: string; has_password: boolean; username: string }[];

  it('lists when and who, and whether there was a password', async () => {
    expect((await rows())[0]).toMatchObject({ entry_id: ids.web, username: 'u', has_password: true });
  });

  it('copies an old password in the main process', async () => {
    expect(await invoke('password_history_copy', { id: (await rows())[0].id })).toBe(true);
    expect(clipboard).toEqual([S.webOld]);
  });

  it('restores an old password, keeping the current one in history', async () => {
    const before = vault.listPasswordHistory(ids.web).length;
    await invoke('password_history_restore', { id: (await rows())[0].id });

    expect(vault.getEntry(ids.web).password).toBe(S.webOld);
    expect(vault.listPasswordHistory(ids.web)).toHaveLength(before + 1);
    expect(vault.listPasswordHistory(ids.web)[0].password).toBe(S.webPw);
  });

  it('refuses a history row of another vault', async () => {
    await expect(invoke('password_history_copy', { id: 'not-a-row' })).rejects.toThrow('That password history entry is gone.');
    await expect(invoke('password_history_restore', { id: 'not-a-row' })).rejects.toThrow('That password history entry is gone.');
  });
});

describe('a secret the window already shows', () => {
  it('is copied by the main process, the same way as saved secrets', async () => {
    await invoke('secret_copy', { text: 'generated-password-1' });
    expect(clipboard).toEqual(['generated-password-1']);
  });

  it('refuses nothing to copy, or more than any secret holds', async () => {
    await expect(invoke('secret_copy', { text: '' })).rejects.toThrow('Nothing to copy.');
    await expect(invoke('secret_copy', { text: 42 })).rejects.toThrow('Nothing to copy.');
    await expect(invoke('secret_copy', { text: 'x'.repeat(64 * 1024 + 1) })).rejects.toThrow('Nothing to copy.');
    expect(clipboard).toEqual([]);
  });
});

describe('secret chips in notes', () => {
  const ref = () => ({ kind: 'secret', id: ids.chip, field: null, pending: false });

  it('copy the value in the main process', async () => {
    expect(await invoke('secret_ref_copy', { ref: ref() })).toBe(true);
    expect(clipboard).toEqual([S.chip]);
  });

  it('type the value from the main process, into a session or the focused app', async () => {
    await invoke('secret_ref_type', { ref: ref(), sessionId: 's1', sessionType: 'ssh' });
    await invoke('secret_ref_type', { ref: { kind: 'cred', id: ids.cred, field: 'username', pending: false } });

    expect(state.sent).toEqual([`s1:${S.chip}`]);
    expect(typed).toEqual(['global:c']);
  });

  it('refuse a ref of the wrong shape', async () => {
    await expect(invoke('secret_ref_copy', { ref: { kind: 'other', id: ids.chip } })).rejects.toThrow('Not a secret ref');
    await expect(invoke('secret_ref_copy', { ref: { kind: 'cred', id: ids.cred, field: 'private_key', pending: false } })).rejects.toThrow('Not a secret ref');
    await expect(invoke('secret_ref_copy', { ref: { kind: 'secret', id: '', field: null, pending: false } })).rejects.toThrow('Not a secret ref');
  });
});

describe('destination pins from the window', () => {
  const REF = { kind: 'personal', vaultId: 'lin-A' } as const;

  it('pins an entry the user creates, and again when the user changes its address', async () => {
    const created = (await invoke('entry_create', { name: 'db', entry_type: 'ssh', host: '10.0.0.7' })) as { id: string };
    expect(state.destinationPins.matches(REF, vault, created.id)).toBe(true);
    vault.updateEntry(created.id, { host: '203.0.113.9' });
    expect(state.destinationPins.matches(REF, vault, created.id)).toBe(false);
    await invoke('entry_update', { id: created.id, host: '10.0.0.8' });
    expect(state.destinationPins.matches(REF, vault, created.id)).toBe(true);
  });

  it('does not pin an entry for a rename', async () => {
    await invoke('entry_update', { id: ids.ssh, name: 'ssh renamed' });
    expect(state.destinationPins.matches(REF, vault, ids.ssh)).toBe(false);
  });
});

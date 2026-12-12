// Memory on disk and on the server (spec Part 3, ticket 117): after saving, editing and syncing
// memories in a personal vault and in a team vault, the raw personal vault file and the raw team
// rows hold no memory text and no earlier revision of it.

import fs from 'node:fs';
import { openVaultHere, vaultAt } from './scenario-helpers.mjs';
import { createTeamVault, ensureIdentityKey } from './team.mjs';
import { openTeamVaultInUi } from './team-flows.mjs';
import { chatAgent, chatRecordings, newChat } from './memory-scenarios.mjs';

const PERSONAL = ['I like quokka facts in my examples', 'I like marmalade jokes in my examples', 'I like zeppelin analogies in my examples'];
const TEAM = ['Restart the Acme servers only after the sandcastle review', 'Restart the Acme servers only after the origami review', 'Restart the Acme servers only after the bluebird review'];
const WORDS = ['quokka', 'marmalade', 'zeppelin', 'sandcastle', 'origami', 'bluebird'];
const SIDE_FILES = ['', '-wal', '-shm', '-journal'];

/** The raw bytes of a vault file and its side files as one lower-case string. */
const rawFile = (file) => SIDE_FILES.map((s) => (fs.existsSync(`${file}${s}`) ? fs.readFileSync(`${file}${s}`).toString('latin1') : '')).join('\n').toLowerCase();

const leaked = (raw) => WORDS.filter((w) => raw.includes(w));

async function teamDevice(ctx, user, name, chats) {
  const standIns = ctx.providerStandIns({ claude: chatRecordings(chats), claudeExposeMcpConfig: true });
  const device = await ctx.launchDevice(name, { env: standIns.env });
  await ctx.flows.waitForScreen(device, 'auth');
  await ctx.flows.signIn(device, user);
  return { device, standIns };
}

const memoryOn = async (ctx, device, id) => {
  const overview = await ctx.ui.invoke(device, 'memory_overview');
  for (const vault of overview.vaults) {
    const found = vault.memories.find((m) => m.id === id);
    if (found) return { vault: vault.id, text: found.text };
  }
  return null;
};

const waitForText = (ctx, device, id, text, label) =>
  ctx.ui.waitFor(async () => (await memoryOn(ctx, device, id))?.text === text, { timeoutMs: 90_000, label });

async function teamRowsText(ctx, team, vault) {
  const entries = await ctx.rows('vault_entries', { vault_id: vault.id });
  const audit = await ctx.rows('vault_audit_log', { team_id: team.id });
  const folders = await ctx.rows('vault_folders', { vault_id: vault.id });
  return { entries, text: JSON.stringify({ entries, audit, folders }).toLowerCase() };
}

/**
 * A memory is saved, corrected by its agent and then edited by a person on a second computer, in a
 * personal vault and in a team vault. At the end the personal vault file (open, and again after
 * both computers locked it) and every team row on the server hold none of the texts.
 */
export async function rawData(ctx) {
  const { ui } = ctx;
  const admin = await ctx.createUser('team');
  const editor = await ctx.createUser('team');
  const team = await ctx.createTeam(admin, { members: [{ user: editor, role: 'member' }] });
  const a = await teamDevice(ctx, admin, 'memraw1a', 1);
  const b = (await teamDevice(ctx, admin, 'memraw1b', 1)).device;
  const e = await teamDevice(ctx, editor, 'memraw1e', 1);

  const file = vaultAt(ctx, 'memraw1');
  await ctx.flows.createVault(a.device, file, 'verify-memory-raw-a');
  await openVaultHere(ctx, b, file, 'verify-memory-raw-a');
  await ctx.flows.createVault(e.device, vaultAt(ctx, 'memraw1e'), 'verify-memory-raw-e');
  await ensureIdentityKey(e.device);
  const vault = await createTeamVault(a.device, team, `Memory raw ${ctx.run.shortId}`);
  await openTeamVaultInUi(a.device, vault);
  await ui.invoke(a.device, 'team_vault_add_member', { teamVaultId: vault.id, userId: editor.id, role: 'editor' }, { timeoutMs: 60_000 });
  await ui.invoke(e.device, 'auth_refresh').catch(() => null);
  await openTeamVaultInUi(e.device, vault);
  await ui.invoke(e.device, 'team_trust_allowed_vaults');
  ctx.step('the admin has a personal vault open on two computers and a team vault; an editor has the team vault open');

  await newChat(ctx, a.device, 'Remember a few things.', { first: true });
  const agent = await chatAgent(ctx, a.device, a.standIns);
  const mine = await agent.callTool('memory_save', { text: PERSONAL[0], about: 'you' });
  ctx.checkEqual(mine.status, 'saved', 'the agent saved a personal memory');
  const fixed = await agent.callTool('memory_save', { text: PERSONAL[1], about: 'you', replaces: [mine.id] });
  ctx.checkEqual(fixed.id, mine.id, 'its correction is a new revision of the same memory');
  const shared = await agent.callTool('memory_save', { text: TEAM[0], about: 'vault', vault: vault.id });
  ctx.checkEqual(shared.vault.id, vault.id, 'the agent saved a team memory');
  const reshared = await agent.callTool('memory_save', { text: TEAM[1], about: 'vault', vault: vault.id, replaces: [shared.id] });
  ctx.checkEqual(reshared.id, shared.id, 'its correction of the team memory is a new revision of the same memory');
  ctx.step('the agent saved and corrected one personal and one team memory');

  await waitForText(ctx, b, mine.id, PERSONAL[1], 'the personal memory on the second computer');
  const personalHome = (await memoryOn(ctx, b, mine.id)).vault;
  await ui.invoke(b, 'memory_edit', { vaultId: personalHome, memoryId: mine.id, text: PERSONAL[2] });
  await waitForText(ctx, a.device, mine.id, PERSONAL[2], "the second computer's edit on the first");
  await waitForText(ctx, e.device, shared.id, TEAM[1], 'the team memory on the editor\'s computer');
  await ui.invoke(e.device, 'memory_edit', { vaultId: vault.id, memoryId: shared.id, text: TEAM[2] });
  await waitForText(ctx, a.device, shared.id, TEAM[2], "the editor's edit on the admin's computer");
  ctx.step("a person edited the personal memory on the second computer and the team memory as the editor; each edit reached the first computer");

  const raw = rawFile(file);
  ctx.check(raw.includes('memory_text'), "the raw personal vault file shows the memory's own row (the key of its sealed field is plain)");
  ctx.checkEqual(leaked(raw), [], 'the raw personal vault file holds none of the memory texts or earlier revisions');
  const server = await teamRowsText(ctx, team, vault);
  const memoryRow = server.entries.find((r) => r.id === shared.id);
  ctx.check(memoryRow?.name === 'Memory' && Boolean(memoryRow.config_encrypted), 'the server has the team memory as a row named "Memory" with a sealed config');
  ctx.checkEqual(leaked(server.text), [], 'the raw team rows on the server hold none of the memory texts or earlier revisions');
  ctx.step('the raw personal vault file and the raw team rows hold no memory text and no earlier revision');

  await ctx.flows.lockVault(a.device);
  await ctx.flows.lockVault(b);
  ctx.checkEqual(leaked(rawFile(file)), [], 'the personal vault file holds none of them after both computers locked it');
  ctx.step('still none once the vault is locked');
}

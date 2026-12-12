// Team memories (spec M4.6, decisions 11 to 13) on the live app, the provider stand-ins and the
// local Appwrite: a team admin, a vault editor and a vault viewer, each on their own device with a
// personal vault (their memory home) and the team vault open.

import { updateRows } from './backend.mjs';
import { cancelSettings, openSettings } from './settings-flows.mjs';
import { openTeamVaultInUi } from './team-flows.mjs';
import { createTeamVault, ensureIdentityKey } from './team.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { chatAgent, chatRecordings, firstLoad, memoryView, newChat } from './memory-scenarios.mjs';

const TEAM_MEMORY = 'Restart the Acme servers only after 6 pm';
const MEMORY_SWITCH = '[data-cv-team-agent-memory] [role="switch"]';
const NOT_ADMIN = 'Only a team admin can change whether agents save team memories.';
const EDITOR_NAME = 'Sam Editor';

async function teamDevice(ctx, user, name, chats) {
  const standIns = ctx.providerStandIns({ claude: chatRecordings(chats), claudeExposeMcpConfig: true });
  const device = await ctx.launchDevice(name, { env: standIns.env });
  await ctx.flows.waitForScreen(device, 'auth');
  await ctx.flows.signIn(device, user);
  return { device, standIns };
}

/** The team audit log's rows for memory: the switch, and agent changes to entries named "Memory". */
async function memoryAudit(ctx, team) {
  const rows = await ctx.rows('vault_audit_log', { team_id: team.id }, { order: { column: 'created_at' } });
  return rows.filter((r) => /agent_memory/.test(r.action) || r.target_name === 'Memory');
}

async function switchState(device) {
  return device.page.evaluate((sel) => document.querySelector(sel)?.getAttribute('aria-checked') ?? null, MEMORY_SWITCH);
}

/**
 * An editor's agent saves a team memory, which a viewer's new chat loads with who saved it. A viewer's
 * agent save goes to the viewer's memory home. The admin turns "Agents can save team memories" off in
 * Settings, Team; the editor's next agent save goes home with the message, and its forget is refused.
 * Members cannot change the switch, and nobody can set it with a row update.
 */
export async function teamMemories(ctx) {
  const { ui } = ctx;
  const admin = await ctx.createUser('team');
  const editor = await ctx.createUser('team');
  const viewer = await ctx.createUser('team');
  await updateRows('user_profiles', { display_name: EDITOR_NAME }, { id: editor.id });
  const team = await ctx.createTeam(admin, { members: [{ user: editor, role: 'member' }, { user: viewer, role: 'member' }] });
  // The admin starts no chat; a stand-in still needs a recording.
  const a = (await teamDevice(ctx, admin, 'memt1a', 1)).device;
  const e = await teamDevice(ctx, editor, 'memt1e', 1);
  const v = await teamDevice(ctx, viewer, 'memt1v', 1);
  await ctx.flows.createVault(e.device, vaultAt(ctx, 'memt1e'), 'verify-memory-team-e');
  await ctx.flows.createVault(v.device, vaultAt(ctx, 'memt1v'), 'verify-memory-team-v');
  await ensureIdentityKey(e.device);
  await ensureIdentityKey(v.device);
  const vault = await createTeamVault(a, team, `Memory team ${ctx.run.shortId}`);
  await openTeamVaultInUi(a, vault);
  await ui.invoke(a, 'team_vault_add_member', { teamVaultId: vault.id, userId: editor.id, role: 'editor' }, { timeoutMs: 60_000 });
  await ui.invoke(a, 'team_vault_add_member', { teamVaultId: vault.id, userId: viewer.id, role: 'viewer' }, { timeoutMs: 60_000 });
  for (const d of [e.device, v.device]) {
    await ui.invoke(d, 'auth_refresh').catch(() => null);
    await openTeamVaultInUi(d, vault);
    // Opening the vault starts a read of the team switch and the vault role; until it ends, agent saves go home.
    await ui.invoke(d, 'team_trust_allowed_vaults');
  }
  const [teamRow] = await ctx.rows('teams', { id: team.id }, { columns: 'agent_memory_allowed' });
  ctx.check(teamRow?.agent_memory_allowed !== false, `a new team lets agents save team memories: ${JSON.stringify(teamRow)}`);
  ctx.step(`team vault "${vault.name}": the admin, an editor and a viewer have it open beside their own personal vault`);

  await newChat(ctx, e.device, 'Remember the Acme restart rule for the team.', { first: true });
  const editorAgent = await chatAgent(ctx, e.device, e.standIns);
  const saved = await editorAgent.callTool('memory_save', { text: TEAM_MEMORY, about: 'vault', vault: vault.id });
  ctx.checkEqual([saved.status, saved.vault.id], ['waiting_for_review', vault.id], "the editor's agent saved the memory in the team vault, waiting for review");
  await ui.waitFor(async () => (await ctx.rows('vault_entries', { id: saved.id })).length === 1, { timeoutMs: 60_000, label: 'the team memory on the server' });
  const [row] = await ctx.rows('vault_entries', { id: saved.id });
  ctx.checkEqual(row.name, 'Memory', 'the server row is named "Memory"');
  ctx.check(!JSON.stringify(row).includes('6 pm') && !JSON.stringify(row).includes(EDITOR_NAME), 'the server row holds neither the memory text nor who saved it in plain text');
  await ui.waitFor(async () => (await memoryAudit(ctx, team)).length === 1, { timeoutMs: 30_000, label: "the agent's save in the team audit log" });
  const [audit] = await memoryAudit(ctx, team);
  ctx.checkEqual([audit.action, audit.actor_email, audit.target_name, audit.details?.via, audit.details?.tool], ['entry_create', editor.email, 'Memory', 'agent', 'memory_save'], 'the team audit log has the save as an agent change named "Memory"');
  ctx.check(!JSON.stringify(audit).includes('6 pm'), 'the audit row holds no memory text');
  ctx.step("the editor's agent saved a team memory; the server row and the audit row hold no memory text");

  await ui.invoke(e.device, 'memory_keep', { vaultId: vault.id, memoryId: saved.id });
  await ui.waitFor(async () => (await ui.invoke(v.device, 'memory_home_list', { limit: 10 })).some((m) => m.id === saved.id && !m.waitingForReview), { timeoutMs: 60_000, label: "the kept team memory synced to the viewer's computer" });
  const viewerChat = await newChat(ctx, v.device, 'Hi.', { first: true });
  ctx.checkEqual((await firstLoad(ctx, v.device, viewerChat))?.count, 1, "the viewer's new chat loaded the team memory");
  const viewerAgent = await chatAgent(ctx, v.device, v.standIns);
  const listed = (await viewerAgent.callTool('memory_list', {})).memories;
  ctx.checkEqual(listed.map((m) => [m.id, m.text, m.saved_by?.person]), [[saved.id, TEAM_MEMORY, EDITOR_NAME]], "the viewer's agent sees the team memory and who saved it");
  ctx.step("a second member's new chat loaded the team memory with who saved it");

  const fromViewer = await viewerAgent.callTool('memory_save', { text: 'Patch the Acme servers on Tuesdays', about: 'vault', vault: vault.id });
  ctx.checkEqual([fromViewer.status, fromViewer.about], ['saved_to_home_instead', 'you'], "the viewer's agent save went to the viewer's memory home");
  ctx.check(fromViewer.vault.id !== vault.id && /can only view that vault.*Tell the user the team did not get it/.test(fromViewer.message ?? ''), `the agent is told the team did not get it: ${fromViewer.message}`);
  ctx.step("a viewer's agent save went to the viewer's memory home, and the agent was told the team did not get it");

  const memberSet = await ui.invokeResult(e.device, 'team_agent_memory_set', { teamId: team.id, allowed: false });
  ctx.check(!memberSet.ok && String(memberSet.error).includes(NOT_ADMIN), `a member cannot turn it off: ${memberSet.error}`);
  const direct = await (await ctx.userDb(admin)).from('teams').update({ agent_memory_allowed: false }).eq('id', team.id);
  ctx.check(direct.error?.code === '42501', `even the admin cannot set it with a row update: ${JSON.stringify(direct.error)}`);
  ctx.step('a member cannot change the switch, and nobody can set it with a row update');

  await openSettings(a, 'team');
  await ui.waitFor(async () => (await switchState(a)) === 'true', { label: '"Agents can save team memories" on in Settings, Team' });
  await ui.clickSelector(a, MEMORY_SWITCH);
  await ui.waitFor(async () => (await switchState(a)) === 'false', { label: 'the switch off' });
  await ctx.shot(a, 'team-memory-switch-off');
  await cancelSettings(a);
  const [after] = await ctx.rows('teams', { id: team.id }, { columns: 'agent_memory_allowed' });
  ctx.checkEqual(after?.agent_memory_allowed, false, 'the server has the switch off');
  await ui.waitFor(async () => (await memoryAudit(ctx, team)).some((r) => r.action === 'agent_memory_blocked'), { timeoutMs: 30_000, label: 'the switch in the team audit log' });
  ctx.checkEqual((await memoryAudit(ctx, team)).filter((r) => /agent_memory/.test(r.action)).map((r) => [r.action, r.actor_email]), [['agent_memory_blocked', admin.email]], 'the team audit log has the switch off with the admin');
  ctx.step('the admin turned "Agents can save team memories" off in Settings, Team');

  await ui.invoke(e.device, 'team_trust_allowed_vaults');
  const afterOff = await editorAgent.callTool('memory_save', { text: 'Tell the Acme team before a restart', about: 'vault', vault: vault.id });
  ctx.checkEqual(afterOff.status, 'saved_to_home_instead', "the editor's next agent save went to the editor's memory home");
  ctx.check(/turned off "Agents can save team memories".*Tell the user the team did not get it/.test(afterOff.message ?? ''), `the agent is told the team did not get it: ${afterOff.message}`);
  const forget = await editorAgent.callToolRaw('memory_forget', { ids: [saved.id] });
  ctx.checkEqual(forget.data?.code, 'TEAM_MEMORY_READ_ONLY', `the agent cannot forget the team memory: ${forget.text}`);
  ctx.checkEqual((await ctx.rows('vault_entries', { id: saved.id })).length, 1, 'the team memory is still on the server');
  ctx.checkEqual([e.standIns.claude.state().diverged, v.standIns.claude.state().diverged], [null, null], 'every chat matched its recording');
  ctx.step("with the switch off, the editor's agent save went home with the message, and its forget was refused");
}

const REVIEW = '[data-cv-memory-review]';
const REVIEW_ITEM = '[data-cv-review-item]';
const REVIEWED_MEMORY = 'Page the Acme on-call before any restart';

const reviewRows = (device) =>
  device.page.evaluate(({ item }) => [...document.querySelectorAll(item)].map((el) => ({ text: el.querySelector('p')?.textContent ?? '', buttons: [...el.querySelectorAll('button')].map((b) => b.textContent.trim()) })), { item: REVIEW_ITEM });

async function clickReviewButton(ctx, device, label) {
  await ctx.ui.waitFor(() => device.page.evaluate(({ item, label }) => {
    const button = [...(document.querySelector(item)?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === label);
    button?.click();
    return Boolean(button);
  }, { item: REVIEW_ITEM, label }), { label: `${label} in the To review list` });
}

/**
 * An editor's agent saves a team memory: it waits for review, so no member's chat loads it. A second
 * member, an admin, sees it in Settings, Memory, To review, keeps it, and their next chat loads it;
 * after sync the editor's next chat loads it too. A viewer's Settings shows no To review list.
 */
export async function teamReview(ctx) {
  const { ui } = ctx;
  const admin = await ctx.createUser('team');
  const editor = await ctx.createUser('team');
  const viewer = await ctx.createUser('team');
  const team = await ctx.createTeam(admin, { members: [{ user: editor, role: 'member' }, { user: viewer, role: 'member' }] });
  const a = await teamDevice(ctx, admin, 'memrva', 2);
  const e = await teamDevice(ctx, editor, 'memrve', 2);
  const v = await teamDevice(ctx, viewer, 'memrvv', 1);
  for (const [d, name] of [[a, 'a'], [e, 'e'], [v, 'v']]) {
    await ctx.flows.createVault(d.device, vaultAt(ctx, `memrv${name}`), `verify-memory-review-${name}`);
    await ensureIdentityKey(d.device);
  }
  const vault = await createTeamVault(a.device, team, `Memory review ${ctx.run.shortId}`);
  await openTeamVaultInUi(a.device, vault);
  await ui.invoke(a.device, 'team_vault_add_member', { teamVaultId: vault.id, userId: editor.id, role: 'editor' }, { timeoutMs: 60_000 });
  await ui.invoke(a.device, 'team_vault_add_member', { teamVaultId: vault.id, userId: viewer.id, role: 'viewer' }, { timeoutMs: 60_000 });
  for (const d of [e.device, v.device]) {
    await ui.invoke(d, 'auth_refresh').catch(() => null);
    await openTeamVaultInUi(d, vault);
    await ui.invoke(d, 'team_trust_allowed_vaults');
  }
  ctx.step('team vault: an admin, an editor and a viewer have it open');

  const editorChat = await newChat(ctx, e.device, 'Remember the Acme on-call rule.', { first: true });
  const editorAgent = await chatAgent(ctx, e.device, e.standIns);
  const saved = await editorAgent.callTool('memory_save', { text: REVIEWED_MEMORY, about: 'vault', vault: vault.id });
  ctx.checkEqual([saved.status, saved.vault.id], ['waiting_for_review', vault.id], "the editor's agent save waits for review");
  await ui.waitFor(async () => (await memoryView(e.device)).notes.length === 1, { label: "the editor's note" });
  const note = (await memoryView(e.device)).notes[0];
  ctx.check(note.text.includes('Waiting for review') && note.undo, `the editor's note says it waits for review and offers Undo: ${note.text}`);
  ctx.check(await e.device.page.evaluate(() => [...document.querySelectorAll('[data-cv-chat-memory] button')].some((b) => b.textContent.trim() === 'Keep')), "the editor's note offers Keep");
  ctx.checkEqual((await firstLoad(ctx, e.device, editorChat))?.count ?? 0, 0, "the editor's own chat loaded nothing");
  await ui.dispatchDocumentEvent(e.device, 'conduit:theme-change', { theme: 'dark' });
  await ui.waitFor(() => e.device.page.evaluate(() => document.documentElement.classList.contains('dark') && document.getAnimations().length === 0), { label: 'the dark theme settled' });
  await ctx.shot(e.device, 'memory-review-note');
  ctx.step("the editor's agent saved a team memory: the note says it waits for review, with Keep and Undo");

  await ui.waitFor(async () => (await ui.invoke(a.device, 'memory_overview')).vaults.some((g) => g.memories.some((m) => m.id === saved.id)), { timeoutMs: 60_000, label: "the team memory on the admin's computer" });
  const adminChat = await newChat(ctx, a.device, 'Hi.', { first: true });
  ctx.checkEqual((await firstLoad(ctx, a.device, adminChat))?.count ?? 0, 0, "the second member's chat did not load the memory waiting for review");
  const adminAgent = await chatAgent(ctx, a.device, a.standIns);
  const listed = (await adminAgent.callTool('memory_list', {})).memories;
  ctx.checkEqual(listed.map((m) => [m.id, m.waiting_for_review, m.loaded]), [[saved.id, true, false]], 'their agent sees it as waiting for review and not loaded');
  ctx.step("a second member's chat did not load the memory");

  await openSettings(a.device, 'memory');
  await ui.waitFor(async () => (await reviewRows(a.device)).length === 1, { label: 'the To review list' });
  const [row] = await reviewRows(a.device);
  ctx.check(row.text === REVIEWED_MEMORY && row.buttons.join() === 'Keep,Delete', `the list has the memory with Keep and Delete: ${JSON.stringify(row)}`);
  await ui.dispatchDocumentEvent(a.device, 'conduit:theme-change', { theme: 'dark' });
  await ui.waitFor(() => a.device.page.evaluate(() => document.documentElement.classList.contains('dark') && document.getAnimations().length === 0), { label: 'the dark theme settled' });
  await ctx.shot(a.device, 'memory-review-list');
  await clickReviewButton(ctx, a.device, 'Keep');
  await ui.waitFor(async () => (await reviewRows(a.device)).length === 0, { label: 'the list empty after Keep' });
  await cancelSettings(a.device);
  const afterKeep = await newChat(ctx, a.device, 'Hi again.');
  ctx.checkEqual((await firstLoad(ctx, a.device, afterKeep))?.count, 1, "the second member's next chat loaded the kept memory");
  ctx.step('the second member kept it from To review, and their next chat loaded it');

  await ui.waitFor(async () => (await ui.invoke(e.device, 'memory_overview')).vaults.some((g) => g.memories.some((m) => m.id === saved.id && !m.waitingForReview)), { timeoutMs: 60_000, label: 'the Keep on the editor\'s computer' });
  const editorNext = await newChat(ctx, e.device, 'Hi from the editor.');
  ctx.checkEqual((await firstLoad(ctx, e.device, editorNext))?.count, 1, "the editor's next chat loaded it too: Keep is for the whole team");
  ctx.step("Keep reached the editor: their next chat loaded it");

  await openSettings(v.device, 'memory');
  await ui.waitFor(async () => (await ui.invoke(v.device, 'memory_overview')).vaults.some((g) => g.memories.some((m) => m.id === saved.id)), { timeoutMs: 60_000, label: 'the memory on the viewer\'s computer' });
  ctx.checkEqual((await reviewRows(v.device)).length, 0, "a viewer's Settings shows no To review list");
  await cancelSettings(v.device);
  ctx.checkEqual([a, e].map((d) => d.standIns.claude.state().diverged), [null, null], 'every chat matched its recording');
}

// The film's other desktop scenes: the side chats and the scheduled chat, Take over and Hand back,
// the Scheduled pane, the pairing dialog, and the end of the story.

import { startRecording } from './film-recorder.mjs';
import { CHAT, SESSION_CARD, boxOf, click, moveTo, rest, still, typeLikeAPerson } from './film-kit.mjs';
import { PATCH_PROMPT, RUNBOOK_PROMPT } from './film-tapes.mjs';
import { expandFolderInPage } from '../lib/restyle-data.mjs';
import { SELECTORS } from '../lib/selectors.mjs';
import { openSettings } from '../lib/settings-flows.mjs';

const frames = (out, name) => `${out}/.frames-${name}`;
const size = (t) => ({ width: t.WIDTH * t.SCALE, height: t.HEIGHT * t.SCALE });

/** Two earlier chats (one finished, one still working), a scheduled chat, and Production open in the tree. */
export async function sideChats(t) {
  const { ctx, d } = t;
  const a = await ctx.ui.invoke(d, 'chat_start', { provider: 'claude', approvalMode: 'ask_for_changes' });
  await ctx.ui.invoke(d, 'chat_send', { chatId: a.chatId, text: RUNBOOK_PROMPT });
  await t.waitFor(async () => (t.standIns.claude.state().log.filter((e) => e.kind === 'prompt').length >= 1), { label: 'runbook chat ran' });
  await t.sleep(9000);
  const b = await ctx.ui.invoke(d, 'chat_start', { provider: 'claude', approvalMode: 'ask_for_changes' });
  await ctx.ui.invoke(d, 'chat_send', { chatId: b.chatId, text: PATCH_PROMPT });
  await t.sleep(5000);
  await ctx.ui.invoke(d, 'scheduled_create', {
    name: 'Nightly backup check',
    instructions: "Check last night's backups on db-01 and the Synology NAS. Tell me only if something failed.",
    provider: 'claude', model: null, approvalMode: 'ask_for_changes', reach: 'all', timing: { kind: 'daily', hour: 6, minute: 0 },
  });
  await t.waitFor(async () => {
    const res = await d.page.evaluate(expandFolderInPage, { folder: 'Production', child: 'web-01', twistie: SELECTORS.treeTwistie.hook });
    return res === 'expanded';
  }, { timeoutMs: 10_000, label: 'Production open' });
  await rest(d, 200);
  return { runbook: a.chatId, patches: b.chatId };
}

/** Settings > Remotes, Pair your phone, the QR code. Returns {qr, video}. */
export async function pairingQr(t, out) {
  const { d } = t;
  await openSettings(d, 'remotes');
  await t.sleep(800);
  const rec = await startRecording(d, frames(out, 'desk-pairing-qr'), size(t));
  await t.sleep(1500);
  await click(t, d.page.getByRole('button', { name: 'Pair your phone' }), { rec, label: 'Pair your phone clicked' });
  await t.pairing.waitForPairPhase(d, 'showing');
  rec.mark('QR code shows');
  await t.sleep(3500);
  const qrStill = { file: await still(t, 'desk-pairing-qr', out), qr: await boxOf(t, d.page.locator('img[data-cv-pairing-qr]')) };
  const video = await rec.stop(`${out}/desk-pairing-qr.mp4`);
  const qr = await t.pairing.scanQr(d);
  return { qr, video, still: qrStill };
}

/** From the phone's Use to Paired: the code on both, Codes match at the computer. */
export async function pairingCode(t, out, { phoneCode }) {
  const { d } = t;
  const rec = await startRecording(d, frames(out, 'desk-pairing-code'), size(t));
  const shown = await t.pairing.waitForPairPhase(d, 'comparing', { timeoutMs: 120_000 });
  rec.mark('code shows', { code: shown.code });
  const stillCode = { file: await still(t, 'desk-pairing-code', out) };
  const code = await t.waitFor(phoneCode, { timeoutMs: 120_000, label: "the phone's code" });
  const host = (shown.code ?? '').replace(/\D/g, '');
  if (code !== host) throw new Error(`the phone shows ${code}, the computer ${host}`);
  await t.sleep(1800);
  stillCode.match = await boxOf(t, d.page.getByRole('button', { name: 'Codes match' }));
  await click(t, d.page.getByRole('button', { name: 'Codes match' }), { rec, label: 'Codes match clicked' });
  await t.pairing.waitForPairPhase(d, 'paired', { timeoutMs: 60_000 });
  rec.mark('paired');
  await t.sleep(2500);
  const pairedStill = await still(t, 'desk-pairing-paired', out);
  return {
    stills: { code: stillCode, paired: pairedStill },
    async finish() {
      const video = await rec.stop(`${out}/desk-pairing-code.mp4`);
      await t.pairing.closePairDialog(d, 'Done');
      const { cancelSettings } = await import('../lib/settings-flows.mjs');
      await cancelSettings(d);
      return video;
    },
  };
}

async function scrollChat(t, where) {
  await t.d.page.evaluate(({ sel, where }) => {
    const card = document.querySelector(sel);
    let el = card?.parentElement;
    while (el && !(el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    if (!el) return;
    if (where === 'bottom') el.scrollTop = el.scrollHeight;
    else el.scrollTop += card.getBoundingClientRect().top - el.getBoundingClientRect().top - 120;
  }, { sel: SESSION_CARD, where });
  await t.sleep(600);
}

/** The session card's Take over, the person typing in the session, then Hand back. Recorded. */
export async function takeOver(t, out) {
  const { d } = t;
  await scrollChat(t, 'card');
  const rec = await startRecording(d, frames(out, 'desk-takeover'), size(t));
  await t.sleep(1800);
  const card = d.page.locator(SESSION_CARD).last();
  await click(t, card.getByRole('button', { name: 'Take over' }), { rec, label: 'Take over clicked (session card)' });
  await t.sleep(2200);
  const takenStill = { file: await still(t, 'desk-takeover', out), handBack: await boxOf(t, d.page.getByRole('button', { name: 'Hand back' }).last()), card: await boxOf(t, card) };
  const term = d.page.locator('.xterm-screen').last();
  await click(t, term, { rec, label: 'terminal clicked' });
  await t.sleep(500);
  rec.mark('typing uptime');
  await typeLikeAPerson(d, 'uptime');
  await t.sleep(300);
  await d.page.keyboard.press('Enter');
  await t.sleep(2600);
  await click(t, d.page.getByRole('button', { name: 'Hand back' }).last(), { rec, label: 'Hand back clicked (session pane)' });
  await t.sleep(2500);
  const video = await rec.stop(`${out}/desk-takeover.mp4`);
  await scrollChat(t, 'bottom');
  return { video, stills: { taken: takenStill } };
}

/** The chat list as it stands (one chat needs you, one is working, one done) and the Scheduled pane. */
export async function listStills(t, out) {
  const { d } = t;
  await rest(d, 200);
  const list = { file: await still(t, 'desk-chat-list', out), list: await boxOf(t, d.page.locator('[data-cv-shell-chats]')) };
  let scheduled = null;
  try {
    await click(t, d.page.getByText('Scheduled', { exact: true }).first());
    await t.sleep(1500);
    scheduled = { file: await still(t, 'desk-scheduled', out) };
    await click(t, d.page.getByText('Scheduled', { exact: true }).last());
    await t.sleep(1200);
  } catch (e) {
    t.log(`scheduled still: ${e.message}`);
  }
  await rest(d, 300);
  return { list, scheduled };
}

/** Cancels any dialog left open, so the phone's part plays on the plain window. */
export async function closeDialogs(t) {
  for (let i = 0; i < 3; i++) {
    const dialog = t.d.page.locator('[role="dialog"]').last();
    if ((await dialog.count()) === 0 || !(await dialog.isVisible())) return;
    t.log('a dialog was open; cancelling it');
    await dialog.getByRole('button', { name: 'Cancel' }).click().catch(() => t.d.page.keyboard.press('Escape'));
    await t.sleep(500);
  }
}

/** While the phone answers: the desktop card goes and the agent finishes. Returns a stopper. */
export async function deskDuringPhone(t, out) {
  await closeDialogs(t);
  const rec = await startRecording(t.d, frames(out, 'desk-phone-answers'), size(t));
  rec.mark('phone part starts');
  return {
    rec,
    async stop() {
      await t.waitFor(async () => (await t.d.page.getByText('Freed 18 GB', { exact: false }).count()) > 0, { timeoutMs: 120_000, label: 'the summary' });
      rec.mark('summary shows');
      await t.sleep(3000);
      const video = await rec.stop(`${out}/desk-phone-answers.mp4`);
      const done = { file: await still(t, 'desk-chat-done', out) };
      return { video, done };
    },
  };
}

export { CHAT };

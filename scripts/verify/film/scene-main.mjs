// The main story on the desktop: Ask mode, the prompt typed, the first two approvals allowed at the
// computer, the session card, ending once the third question (the cleanup) waits. Recorded.
import { pendingQuestions } from '../lib/approval-flows.mjs';
import { refreshEntries } from '../lib/flows.mjs';
import { startRecording } from './film-recorder.mjs';
import { CHAT, SESSION_CARD, boxOf, click, moveTo, rest, still, typeLikeAPerson } from './film-kit.mjs';
import { MAIN_PROMPT } from './film-tapes.mjs';

export async function nextQuestion(t, seen, timeoutMs = 90_000) {
  return t.waitFor(async () => (await pendingQuestions(t.d)).find((q) => !seen.has(q.request_id)) ?? null, { timeoutMs, label: 'the next question' });
}

export async function cardShown(t, q) {
  const card = t.d.page.locator(`${CHAT} [data-cv-chat-question="${q.request_id}"]`).last();
  await card.waitFor({ state: 'visible', timeout: 30_000 });
  return card;
}

export default async function mainStory(t, { out, name = 'desk-chat-approve' }) {
  const { d } = t;
  await d.page.evaluate(() => localStorage.setItem('conduit.chat.rewindTipSeen', '1'));
  const seen = new Set((await pendingQuestions(d)).map((q) => q.request_id));
  await rest(d, 200);
  const rec = await startRecording(d, `${out}/.frames-${name}`, { width: t.WIDTH * t.SCALE, height: t.HEIGHT * t.SCALE });
  await t.sleep(1500);
  await click(t, d.page.locator(`${CHAT} button[data-cv-chat-mode-button]`), { rec, label: 'mode button clicked' });
  await t.sleep(900);
  const modeMenu = { file: await still(t, 'desk-mode-picker', out), menu: await boxOf(t, d.page.locator('[data-cv-chat-mode-menu]')), ask: await boxOf(t, d.page.locator('[data-cv-chat-mode-menu] [data-cv-chat-mode-option="ask"]')) };
  await t.sleep(500);
  await click(t, d.page.locator('[data-cv-chat-mode-menu] [data-cv-chat-mode-option="ask"]'), { rec, label: 'Ask chosen' });
  await t.sleep(600);
  await click(t, d.page.locator(`${CHAT} textarea[aria-label="Message"]`), { rec, label: 'message box clicked' });
  rec.mark('typing starts');
  await typeLikeAPerson(d, MAIN_PROMPT);
  rec.mark('typing ends');
  await t.sleep(500);
  await click(t, d.page.locator(`${CHAT} button[aria-label="Send"]`), { rec, label: 'Send clicked' });

  const stills = { modeMenu };
  const allows = [];
  for (let i = 1; i <= 2; i++) {
    const q = await nextQuestion(t, seen);
    seen.add(q.request_id);
    const card = await cardShown(t, q);
    rec.mark(`approval ${i} card appears`, { card: await boxOf(t, card) });
    await t.sleep(i === 1 ? 2600 : 2200);
    if (i === 1) {
      await rest(d, 300);
      await t.sleep(300);
      const allow = card.getByRole('button', { name: 'Allow once' });
      stills.approval1 = { file: await still(t, 'desk-approval-card', out), allow: await boxOf(t, allow), card: await boxOf(t, card) };
    }
    allows.push(await click(t, card.getByRole('button', { name: 'Allow once' }), { rec, label: `Allow once clicked (approval ${i})` }));
    await rest(d, 500);
    if (i === 1) {
      await t.waitFor(async () => (await d.page.locator(SESSION_CARD).count()) > 0, { timeoutMs: 60_000, label: 'the session card' });
      rec.mark('session card appears', { card: await boxOf(t, d.page.locator(SESSION_CARD).last()) });
      await t.invoke(d, 'entry_update', { id: t.ids.web, host: '10.0.10.11', port: 22 });
      await refreshEntries(d);
    }
  }
  const q3 = await nextQuestion(t, seen);
  const card3 = await cardShown(t, q3);
  rec.mark('approval 3 card appears (cleanup)', { card: await boxOf(t, card3) });
  await t.sleep(4000);
  const result = await rec.stop(`${out}/${name}.mp4`);
  stills.approval3 = { file: await still(t, 'desk-approval-cleanup', out), allow: await boxOf(t, card3.getByRole('button', { name: 'Allow once' })), card: await boxOf(t, card3), session: await boxOf(t, d.page.locator(SESSION_CARD).last()) };
  return { ...result, stills, question3: q3.request_id };
}

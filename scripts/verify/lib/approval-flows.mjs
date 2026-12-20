// Questions the app asks the user before an agent may go on: read from the main process's approval
// queue and answered by clicking in the app's own dialog, as the user would.

import { dialogDetails } from './sync-flows.mjs';
import { clickInDialog } from './ui-forms.mjs';
import { invoke, waitFor } from './ui.mjs';

/** The aria-label of the app's approval dialog (`harnessLabel`). */
export const QUESTION_DIALOG = 'Agent question';
const QUESTION_TIMEOUT_MS = 15_000;
const ANSWER_TIMEOUT_MS = 10_000;

/** The questions waiting for an answer in the main process: `[{request_id, kind, choices, vault, agent_name, detail}]`. */
export function pendingQuestions(device) {
  return invoke(device, 'approval_list_pending', {});
}

async function shownQuestion(device, match) {
  const request = (await pendingQuestions(device)).find(match);
  if (!request) return null;
  const dialog = (await dialogDetails(device)).find((d) => d.title === QUESTION_DIALOG);
  return dialog ? { request, text: dialog.text } : null;
}

/** Waits until a question matching `match` is waiting and its dialog shows; returns `{request, text}`. */
export function waitForQuestion(device, { match = () => true, timeoutMs = QUESTION_TIMEOUT_MS } = {}) {
  return waitFor(() => shownQuestion(device, match), { timeoutMs, label: `${device.name}: a question in the app` });
}

/** Clicks `label` in the question's dialog and waits until the main process has taken the answer. */
export async function answerQuestion(device, question, label) {
  await clickInDialog(device, QUESTION_DIALOG, label);
  const id = question.request.request_id;
  await waitFor(async () => !(await pendingQuestions(device)).some((r) => r.request_id === id), {
    timeoutMs: ANSWER_TIMEOUT_MS,
    label: `${device.name}: answer "${label}" taken`,
  });
}

/**
 * Starts `call` (an agent's tool call), answers the first new question it raises with `label` and
 * returns `{question, result}`. When the call ends without asking, `question` is null, so a caller
 * can also check that an action asks nothing.
 */
export async function askAndAnswer(device, call, label, { timeoutMs = QUESTION_TIMEOUT_MS } = {}) {
  const before = new Set((await pendingQuestions(device)).map((r) => r.request_id));
  let done = false;
  const running = Promise.resolve().then(call).finally(() => {
    done = true;
  });
  running.catch(() => {});
  const seen = await waitFor(async () => {
    if (done) return { question: null };
    const question = await shownQuestion(device, (r) => !before.has(r.request_id));
    return question ? { question } : null;
  }, { timeoutMs, label: `${device.name}: a question, or the call ending without one` });
  if (seen.question) await answerQuestion(device, seen.question, label);
  return { question: seen.question, result: await running };
}

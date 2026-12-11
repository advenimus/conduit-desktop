// The Desktop notifications switch in Settings, General: with it off, nothing is shown outside the
// window, and the tray icon still counts what waits.

import type { QuestionNoticeDeps } from './question-notices.js';

const SILENT = { close: () => {} };

export function switchable(show: QuestionNoticeDeps['show'], enabled: () => boolean): QuestionNoticeDeps['show'] {
  return (spec, on) => (enabled() ? show(spec, on) : SILENT);
}

// How long Codex gets. It answers in milliseconds, and one app-server serves every chat, so a chat never
// waits longer than this for an answer the user waits for.

/** How long after a Stop the reply gets to end before the chat goes on without it. */
export const CODEX_STOP_LIMIT_MS = 4000;
/** How long Codex gets to answer. */
export const CODEX_ANSWER_LIMIT_MS = 3000;
/** The same where a new app-server has to start first. */
export const CODEX_START_LIMIT_MS = 10_000;
/** How long an app-server whose input closed gets to go by itself; it takes about 50 ms. */
export const CODEX_CLOSE_LIMIT_MS = 2000;

// Opt-in: a few chats on the owner's real Claude Code and Codex instead of the provider stand-ins.
// Every scenario here uses the owner's own sign-in and a little of their plan, so the suite runs only
// when named (`node scripts/verify/run.mjs real-providers`), never as part of `all`.

import { realReplyStreams, realSavedAndReopens, realToolCallAsks } from '../lib/real-provider-scenarios.mjs';

const scenarios = [
  ['claude', 'Claude', 'rp1', 'rp2', 'rp3'],
  ['codex', 'Codex', 'rp4', 'rp5', 'rp6'],
].flatMap(([program, name, reply, tool, saved]) => [
  {
    id: `${program}-reply`,
    title: `A ${name} chat on the real ${name} replies, streamed in parts`,
    needsBackend: false,
    run: (ctx) => realReplyStreams(ctx, program, reply),
  },
  {
    id: `${program}-tool-call`,
    title: `A tool call of the real ${name} asks in the chat, and Once lets it run`,
    needsBackend: false,
    run: (ctx) => realToolCallAsks(ctx, program, tool),
  },
  {
    id: `${program}-saved`,
    title: `A chat on the real ${name} is saved, back after a restart, and Continue carries it on`,
    needsBackend: false,
    run: (ctx) => realSavedAndReopens(ctx, program, saved),
  },
]);

export default {
  id: 'real-providers',
  title: "Chats on the owner's real Claude Code and Codex (uses their sign-in and plan)",
  optIn: true,
  scenarios,
};

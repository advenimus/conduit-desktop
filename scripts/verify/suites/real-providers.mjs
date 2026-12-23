// Opt-in: a few chats on the owner's real Claude Code and Codex instead of the provider stand-ins.
// Every scenario here uses the owner's own sign-in and a little of their plan, so the suite runs only
// when named (`node scripts/verify/run.mjs real-providers`), never as part of `all`.

import { realCrashThenContinue, realSuspendedQuestion, realVersionRule } from '../lib/real-provider-claude-scenarios.mjs';
import { realMemory } from '../lib/real-provider-memory-scenario.mjs';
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
]).concat([
  {
    id: 'claude-crash-continue',
    title: 'Conduit is killed while a real Claude chat waits on a question; after Continue the agent calls again and it runs',
    needsBackend: false,
    run: (ctx) => realCrashThenContinue(ctx, 'rp7'),
  },
  {
    id: 'claude-version',
    title: 'A Claude Code older than the tested one starts no chat; a newer one starts with a note shown once',
    needsBackend: false,
    run: (ctx) => realVersionRule(ctx, 'rp8'),
  },
  {
    id: 'claude-suspended-question',
    title: 'A question waits while the real Claude process is stopped and resumed, and runs after',
    needsBackend: false,
    run: (ctx) => realSuspendedQuestion(ctx, 'rp9'),
  },
]).concat(
  [
    ['claude', 'Claude', 'rp10'],
    ['codex', 'Codex', 'rp11'],
  ].map(([program, name, device]) => ({
    id: `${program}-memory`,
    title: `On the real ${name}, "Remember that" saves a memory a new chat loads, "Forget that" removes it, and a one-time task is not saved`,
    needsBackend: false,
    run: (ctx) => realMemory(ctx, program, device),
  })),
);

export default {
  id: 'real-providers',
  title: "Chats on the owner's real Claude Code and Codex (uses their sign-in and plan)",
  optIn: true,
  scenarios,
};

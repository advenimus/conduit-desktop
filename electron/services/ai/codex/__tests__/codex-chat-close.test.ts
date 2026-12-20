// @vitest-environment node
// A Codex chat closed while Codex is still starting its reply stops that reply once Codex names it,
// so the shared app-server does not go on answering a chat nobody holds.
import { describe, expect, it } from 'vitest';
import { CodexChat } from '../codex-chats.js';
import type { CodexAppServer } from '../codex-app-server.js';

function fakeServer() {
  const interrupted: string[] = [];
  let named!: (turnId: string) => void;
  const server = {
    listen: () => () => {},
    startTurn: () => new Promise<string>((resolve) => (named = resolve)),
    interruptTurn: async (_threadId: string, turnId: string) => {
      interrupted.push(turnId);
    },
  };
  return { server: server as unknown as CodexAppServer, interrupted, name: (turnId: string) => named(turnId) };
}

describe('closing a Codex chat', () => {
  it('stops a reply Codex had not named yet, once it is named', async () => {
    const { server, interrupted, name } = fakeServer();
    const chat = new CodexChat(server, 'thread-1', () => {}, () => {});
    const sent = chat.send('hello');
    chat.close();
    name('turn-1');
    await sent;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(interrupted).toEqual(['turn-1']);
  });
});

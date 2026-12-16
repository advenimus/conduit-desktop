import { afterEach, describe, expect, it } from 'vitest';
import { chatTitleNow, setChatTitleSource } from '../chat-title-now.js';

afterEach(() => setChatTitleSource(null));

describe("a chat's one name, read where it is shown", () => {
  it('is the name the caller had while no saved chats are open', () => {
    expect(chatTitleNow('chat-1', 'Restart the web server')).toBe('Restart the web server');
  });

  it("is the saved chats' title now once they are open, else the caller's name", () => {
    setChatTitleSource((id) => (id === 'chat-1' ? 'Web server restart' : null));
    expect(chatTitleNow('chat-1', 'Restart the web server')).toBe('Web server restart');
    expect(chatTitleNow('chat-2', 'Another chat')).toBe('Another chat');
  });
});

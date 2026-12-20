// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { MANUAL, type SessionOpener, type SessionRecord } from '../../services/session-record.js';
import { createSessionPictures } from '../remote-session-pictures.js';

const CHAT = 'chat-1';
const ownedBy = (chatId: string): SessionOpener => ({ kind: 'chat', chat: { id: chatId, name: 'Fix it' }, agent: null });

function record(sessionId: string, connectionType: string, openedBy: SessionOpener, name = sessionId): SessionRecord {
  return {
    session_id: sessionId,
    name,
    connection_type: connectionType,
    host: null,
    port: null,
    status: 'connected',
    created_at: 1,
    origin: { vault: null, entryId: null, openedBy },
  };
}

function setup() {
  const records = new Map<string, SessionRecord>(
    [
      record('ssh-1', 'ssh', ownedBy(CHAT), 'web-01'),
      record('sh-1', 'local_shell', ownedBy(CHAT), 'Local Shell'),
      record('pty-1', 'local', ownedBy(CHAT), 'Terminal'),
      record('rdp-1', 'rdp', ownedBy(CHAT), 'desk'),
      record('vnc-1', 'vnc', ownedBy(CHAT), 'pi'),
      record('web-1', 'web', ownedBy(CHAT), 'Web example.com'),
      record('cmd-1', 'command', ownedBy(CHAT), 'Command'),
      record('other-chat', 'ssh', ownedBy('chat-2')),
      record('manual', 'ssh', MANUAL),
      record('agent', 'ssh', { kind: 'external_agent', agent: null }),
    ].map((r) => [r.session_id, r]),
  );
  const rdpSession = { isConnected: vi.fn(() => true), screenshot: vi.fn(async () => ({ buffer: Buffer.from('rdp-jpeg'), width: 640, height: 400 })) };
  const vncConnection = { picture: vi.fn(async () => ({ rgba: Buffer.alloc(4), width: 1, height: 1 })) };
  const vncSession = { isConnected: true, connection: vncConnection as unknown };
  const deps = {
    records: { get: (id: string) => records.get(id), values: () => records.values() },
    terminal: { readScreen: vi.fn(async () => ({ lines: ['$ echo hunter2', 'hunter2'], totalLines: 2, alternateScreen: false })) },
    rdp: { get: vi.fn((id: string) => (id === 'rdp-1' ? rdpSession : undefined)) },
    vnc: { get: vi.fn((id: string) => (id === 'vnc-1' ? vncSession : undefined)) },
    web: { screenshot: vi.fn(async () => ({ image: 'd2ViLWpwZWc=', imageWidth: 800, imageHeight: 500 })) },
    encode: vi.fn(async () => ({ buffer: Buffer.from('vnc-jpeg'), width: 1, height: 1 })),
    scrub: vi.fn(() => (text: string) => text.replaceAll('hunter2', '[secret]')),
  };
  return { records, deps, pictures: createSessionPictures(deps as never), rdpSession, vncConnection, vncSession };
}

describe("a chat's sessions and their pictures for a paired phone", () => {
  it('lists only the sessions the chat owns that have a picture, each with its kind', () => {
    const { pictures } = setup();
    expect(pictures.owned(CHAT)).toEqual([
      { sessionId: 'ssh-1', name: 'web-01', kind: 'terminal' },
      { sessionId: 'sh-1', name: 'Local Shell', kind: 'terminal' },
      { sessionId: 'pty-1', name: 'Terminal', kind: 'terminal' },
      { sessionId: 'rdp-1', name: 'desk', kind: 'screen' },
      { sessionId: 'vnc-1', name: 'pi', kind: 'screen' },
      { sessionId: 'web-1', name: 'Web example.com', kind: 'web' },
    ]);
    expect(pictures.owned('nobody')).toEqual([]);
  });

  it('names an open session, and nothing once it closed', () => {
    const { pictures } = setup();
    expect(pictures.openName('manual')).toBe('manual');
    expect(pictures.openName('closed')).toBeNull();
  });

  it("takes no picture of a session the chat does not own: another chat's, the user's, an outside agent's, or a closed one", async () => {
    const { pictures, deps } = setup();
    for (const id of ['other-chat', 'manual', 'agent', 'closed', 'cmd-1']) expect(await pictures.take(CHAT, id, 800)).toBe('gone');
    expect(deps.terminal.readScreen).not.toHaveBeenCalled();
  });

  it("takes no picture of a terminal chat's terminal, which has no session record, whichever chat or id asks", async () => {
    const { pictures, deps } = setup();
    const terminalChat = '5c1d2e3f-4a5b-4c6d-8e7f-901234567890';
    for (const chat of [CHAT, terminalChat]) expect(await pictures.take(chat, terminalChat, 800)).toBe('gone');
    expect(pictures.owned(terminalChat)).toEqual([]);
    expect(deps.terminal.readScreen).not.toHaveBeenCalled();
  });

  it("shows a terminal's screen as text with every secret scrubbed", async () => {
    const { pictures, deps } = setup();
    expect(await pictures.take(CHAT, 'ssh-1', 800)).toEqual({ kind: 'text', lines: ['$ echo [secret]', '[secret]'] });
    expect(deps.terminal.readScreen).toHaveBeenCalledWith('ssh-1', 24);
    deps.scrub.mockReturnValueOnce(null as never);
    expect(await pictures.take(CHAT, 'sh-1', 800)).toEqual({ kind: 'text', lines: ['$ echo hunter2', 'hunter2'] });
  });

  it('takes a remote desktop, VNC screen or page as a JPEG no wider than asked', async () => {
    const { pictures, deps, rdpSession, vncConnection } = setup();
    expect(await pictures.take(CHAT, 'rdp-1', 640)).toEqual({ kind: 'image', mediaType: 'image/jpeg', data: Buffer.from('rdp-jpeg').toString('base64'), width: 640, height: 400 });
    expect(rdpSession.screenshot).toHaveBeenCalledWith({ type: 'jpeg', quality: 70 }, 640);
    expect(await pictures.take(CHAT, 'vnc-1', 900)).toMatchObject({ kind: 'image', mediaType: 'image/jpeg', data: Buffer.from('vnc-jpeg').toString('base64') });
    expect(vncConnection.picture).toHaveBeenCalledWith(0);
    expect(deps.encode).toHaveBeenCalledWith(Buffer.alloc(4), 1, 1, { type: 'jpeg', quality: 70 }, 900);
    expect(await pictures.take(CHAT, 'web-1', 1024)).toEqual({ kind: 'image', mediaType: 'image/jpeg', data: 'd2ViLWpwZWc=', width: 800, height: 500 });
    expect(deps.web.screenshot).toHaveBeenCalledWith('web-1', 'jpeg', 70, 1024);
  });

  it('has nothing to show for a screen not connected yet, with no picture yet, or already gone from its manager', async () => {
    const { pictures, deps, rdpSession, vncSession, vncConnection } = setup();
    rdpSession.isConnected.mockReturnValueOnce(false);
    expect(await pictures.take(CHAT, 'rdp-1', 640)).toBeNull();
    vncConnection.picture.mockResolvedValueOnce(null as never);
    expect(await pictures.take(CHAT, 'vnc-1', 640)).toBeNull();
    vncSession.isConnected = false;
    expect(await pictures.take(CHAT, 'vnc-1', 640)).toBeNull();
    deps.rdp.get.mockReturnValueOnce(undefined);
    expect(await pictures.take(CHAT, 'rdp-1', 640)).toBeNull();
    deps.vnc.get.mockReturnValueOnce(undefined);
    expect(await pictures.take(CHAT, 'vnc-1', 640)).toBeNull();
  });
});

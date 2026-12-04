/**
 * The sessions a chat owns and their pictures, for a paired phone that shows the chat's session
 * cards. Only a session the chat owns now is shown: never another chat's, the user's own, an outside
 * agent's, or one the user took over. A picture is taken from the session when asked and never kept:
 * a terminal's screen as text with every secret scrubbed, a remote desktop, VNC screen or page as a
 * JPEG no wider than the phone asked for.
 */

import type { Scrub } from '../services/action-log/action-redaction.js';
import type { RemoteSessionKind, RemoteSessionPicture, RemoteSessionRow } from '../services/remote/remote-chats.js';
import { owningChat, type SessionRecord } from '../services/session-record.js';
import type { EncodedImage, ImageFormat } from '../services/screen-image.js';
import type { ScreenSnapshot } from '../services/terminal/screen-mirror.js';
import type { VncFrame } from '../services/vnc/connection.js';
import { remoteText, type ChatSessionPictures } from './remote-chats.js';

/** As many rows as a phone shows of a terminal; the desktop's card shows fewer. */
export const TERMINAL_ROWS = 24;
const JPEG = { type: 'jpeg', quality: 70 } as const satisfies ImageFormat;
/** A VNC picture is the one the session holds now; the phone asks again in a moment when there is none. */
const NO_WAIT_MS = 0;

const KINDS: Readonly<Record<string, RemoteSessionKind>> = {
  ssh: 'terminal',
  local_shell: 'terminal',
  local: 'terminal',
  rdp: 'screen',
  vnc: 'screen',
  web: 'web',
};

export interface SessionPictureDeps {
  records: { get(sessionId: string): SessionRecord | undefined; values(): Iterable<SessionRecord> };
  terminal: { readScreen(sessionId: string, lines: number): Promise<ScreenSnapshot> };
  rdp: { get(sessionId: string): { isConnected(): boolean; screenshot(format: ImageFormat, maxWidth?: number): Promise<EncodedImage> } | undefined };
  vnc: { get(sessionId: string): { readonly isConnected: boolean; readonly connection: { picture(timeoutMs: number): Promise<VncFrame | null> } | null } | undefined };
  web: { screenshot(sessionId: string, format: 'jpeg', quality: number, maxWidth: number): Promise<{ image: string; imageWidth: number; imageHeight: number }> };
  encode(rgba: Buffer, width: number, height: number, format: ImageFormat, maxWidth: number): Promise<EncodedImage>;
  scrub(): Scrub | null;
}

const kindOf = (record: SessionRecord): RemoteSessionKind | null => (Object.hasOwn(KINDS, record.connection_type) ? KINDS[record.connection_type] : null);
const ownedBy = (record: SessionRecord | undefined, chatId: string): record is SessionRecord => record !== undefined && owningChat(record)?.id === chatId;

const jpeg = (image: EncodedImage): RemoteSessionPicture => ({ kind: 'image', mediaType: 'image/jpeg', data: image.buffer.toString('base64'), width: image.width, height: image.height });

export function createSessionPictures(deps: SessionPictureDeps): ChatSessionPictures {
  async function screen(sessionId: string, connectionType: string, maxWidth: number): Promise<RemoteSessionPicture | null> {
    if (connectionType === 'rdp') {
      const session = deps.rdp.get(sessionId);
      return session?.isConnected() ? jpeg(await session.screenshot(JPEG, maxWidth)) : null;
    }
    const session = deps.vnc.get(sessionId);
    const frame = session?.isConnected && session.connection ? await session.connection.picture(NO_WAIT_MS) : null;
    return frame ? jpeg(await deps.encode(frame.rgba, frame.width, frame.height, JPEG, maxWidth)) : null;
  }

  return {
    owned: (chatId) =>
      [...deps.records.values()].flatMap((record): RemoteSessionRow[] => {
        const kind = kindOf(record);
        return kind !== null && ownedBy(record, chatId) ? [{ sessionId: record.session_id, name: record.name, kind }] : [];
      }),

    openName: (sessionId) => deps.records.get(sessionId)?.name ?? null,

    async take(chatId, sessionId, maxWidth) {
      const record = deps.records.get(sessionId);
      const kind = ownedBy(record, chatId) ? kindOf(record) : null;
      if (!record || kind === null) return 'gone';
      if (kind === 'terminal') {
        const clean = remoteText(deps.scrub());
        return { kind: 'text', lines: (await deps.terminal.readScreen(sessionId, TERMINAL_ROWS)).lines.map(clean) };
      }
      if (kind === 'web') {
        const shot = await deps.web.screenshot(sessionId, 'jpeg', JPEG.quality, maxWidth);
        return { kind: 'image', mediaType: 'image/jpeg', data: shot.image, width: shot.imageWidth, height: shot.imageHeight };
      }
      return screen(sessionId, record.connection_type, maxWidth);
    },
  };
}

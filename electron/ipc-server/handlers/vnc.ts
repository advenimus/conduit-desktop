/**
 * MCP requests for VNC sessions. Each acts on the session's own connection in the main process,
 * so it works with no window and no tab open.
 */

import type { VncSession, VncSessionManager } from '../../services/vnc/session.js';
import type { VncConnection } from '../../services/vnc/connection.js';
import { UnknownKeyError, type KeyAction } from '../../services/vnc/input.js';
import { encodeRgba, type ImageFormat } from '../../services/screen-image.js';
import { errorResponse, successResponse, type IpcResponse } from '../ipc-response.js';

export const VNC_REQUEST_TYPES = new Set([
  'VncScreenshot', 'VncClick', 'VncType', 'VncSendKey', 'VncMouseMove', 'VncMouseScroll', 'VncMouseDrag', 'VncGetDimensions',
]);

type Payload = Record<string, unknown>;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((m): m is string => typeof m === 'string') : []);
const keyAction = (v: unknown): KeyAction => (v === 'down' || v === 'up' ? v : 'press');

function connected(vncManager: VncSessionManager, id: string): { session: VncSession; connection: VncConnection } | IpcResponse {
  const session = vncManager.get(id);
  if (!session) return errorResponse('NOT_FOUND', `VNC session not found: ${id}`);
  const connection = session.isConnected ? session.connection : null;
  if (!connection) return errorResponse('NOT_CONNECTED', 'VNC session not connected');
  return { session, connection };
}

const DEFAULT_JPEG_QUALITY = 85;
/** A session just opened has its first picture within tens of milliseconds on a working server. */
const FIRST_PICTURE_WAIT_MS = 5_000;

/** The frame and its size are read together, so the reported native size always matches the picture. */
async function screenshot(connection: VncConnection, p: Payload): Promise<IpcResponse> {
  const frame = await connection.picture(FIRST_PICTURE_WAIT_MS);
  if (!frame) return errorResponse('NOT_READY', 'The VNC session has no picture yet. Try again in a moment.');
  const format: ImageFormat = p.format === 'jpeg'
    ? { type: 'jpeg', quality: Math.min(100, Math.max(1, Math.round(num(p.quality) || DEFAULT_JPEG_QUALITY))) }
    : { type: 'png' };
  const maxWidth = num(p.max_width) > 0 ? Math.round(num(p.max_width)) : undefined;
  const image = await encodeRgba(frame.rgba, frame.width, frame.height, format, maxWidth);
  return successResponse({
    image: image.buffer.toString('base64'),
    image_width: image.width,
    image_height: image.height,
    native_width: frame.width,
    native_height: frame.height,
  });
}

export async function handleVncRequest(
  request: { type: string; payload?: Payload },
  state: { vncManager: VncSessionManager },
): Promise<IpcResponse> {
  const p = request.payload ?? {};
  const found = connected(state.vncManager, String(p.connection_id));
  if (!('session' in found)) return found;
  const { session, connection } = found;
  try {
    switch (request.type) {
      case 'VncScreenshot':
        return await screenshot(connection, p);
      case 'VncGetDimensions':
        return successResponse({ width: connection.width, height: connection.height });
      case 'VncClick':
        session.click(num(p.x), num(p.y), str(p.button), p.double_click === true);
        break;
      case 'VncMouseMove':
        session.mouseMove(num(p.x), num(p.y));
        break;
      case 'VncMouseScroll':
        session.mouseScroll(num(p.x), num(p.y), num(p.delta), p.vertical !== false);
        break;
      case 'VncMouseDrag':
        session.mouseDrag({ x: num(p.from_x), y: num(p.from_y) }, { x: num(p.to_x), y: num(p.to_y) }, str(p.button));
        break;
      case 'VncType':
        session.type(str(p.text) ?? '');
        break;
      case 'VncSendKey':
        session.sendKey(str(p.key) ?? '', strings(p.modifiers), keyAction(p.action));
        break;
      default:
        return errorResponse('UNKNOWN_REQUEST', `Unknown VNC request: ${request.type}`);
    }
    return successResponse({ success: true });
  } catch (e) {
    if (e instanceof UnknownKeyError) return errorResponse('INVALID_ARGUMENT', e.message);
    return errorResponse('VNC_ERROR', String(e));
  }
}

// Pure pieces of the conduit-freerdp helper protocol: the connect command's config and tolerant parsing of its JSON payloads.

import type { RdpEngineConfig } from '../engine.js';
import { isRdpErrorPhase, type RdpConnectErrorInfo } from '../connect-error.js';

export interface HelperGatewayConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  domain: string;
  transport: 'auto' | 'http' | 'rpc';
  bypassLocal: boolean;
}

/** configDir: FreeRDP's config folder, so it never reads a certificate store of its own from elsewhere. */
export function buildHelperConnectConfig(
  config: RdpEngineConfig,
  configDir: string,
): Record<string, unknown> & { host: string; gateway?: HelperGatewayConfig } {
  const gw = config.gateway;
  return {
    host: config.hostname || config.host,
    port: config.port,
    username: config.username,
    password: config.password,
    domain: config.domain || '',
    width: config.width,
    height: config.height,
    enableNla: config.enableNla,
    skipCertVerification: config.skipCertVerification,
    enableGfx: true,
    enableH264: true,
    drives: (config.sharedFolders || []).map(f => ({
      name: f.name,
      path: f.path,
    })),
    desktopScaleFactor: config.desktopScaleFactor ?? 100,
    deviceScaleFactor: config.deviceScaleFactor ?? 100,
    enableClipboard: config.enableClipboard ?? true,
    configDir,
    ...(gw
      ? {
          gateway: {
            host: gw.hostname,
            port: gw.port,
            username: gw.username,
            password: gw.password,
            domain: gw.domain,
            transport: gw.transport,
            bypassLocal: gw.bypassLocal,
          },
        }
      : {}),
  };
}

/** Parsed JSON object, or null when the helper sent something malformed. */
export function parseHelperJson(payload: Buffer): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(payload.toString());
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function errorMessageOf(json: Record<string, unknown> | null, payload: Buffer): string {
  if (json && typeof json.message === 'string' && json.message) return json.message;
  const raw = payload.toString().trim();
  return raw || 'The RDP helper reported an error.';
}

/** Text for an ERROR frame; a code field may ride along but the message is what users see. */
export function helperErrorMessage(payload: Buffer): string {
  return errorMessageOf(parseHelperJson(payload), payload);
}

/** An ERROR frame's message plus the FreeRDP code and failed hop when the helper sent them. */
export function parseHelperError(payload: Buffer): RdpConnectErrorInfo {
  const json = parseHelperJson(payload);
  const code = json?.code;
  const phase = json?.phase;
  return {
    message: errorMessageOf(json, payload),
    ...(typeof code === 'number' && Number.isInteger(code) && code >= 0 ? { code } : {}),
    ...(isRdpErrorPhase(phase) ? { phase } : {}),
  };
}

/**
 * ERRINFO codes of MS-RDPBCGR by which a server says someone meant the session to end: an administrator's sign out
 * (0x2), the user's disconnect (0xB) or sign out (0xC). Not 0x1, an administrator's disconnect: FreeRDP also reports
 * it when the server closes the session and gives no reason.
 */
const ENDED_ON_PURPOSE: ReadonlySet<unknown> = new Set([0x2, 0xb, 0xc]);

/** A DISCONNECTED frame. A helper built before it sent errorInfo never says the session was ended on purpose. */
export function parseHelperDisconnected(payload: Buffer): { error: string | null; ended: boolean } {
  const json = parseHelperJson(payload);
  const reason = json ? json.error : payload.toString().trim();
  const error = typeof reason === 'string' && reason ? reason : null;
  return { error, ended: error === null && ENDED_ON_PURPOSE.has(json?.errorInfo) };
}

/** A CERT_VERIFY frame: a certificate FreeRDP could not verify. The helper waits for a cert_response with its id. */
export interface HelperCertRequest {
  id: number;
  host: string;
  port: number;
  hop: 'gateway' | 'target';
  /** FreeRDP's own store held another certificate for this host. */
  changed: boolean;
  /** The server's public certificate; empty when the helper could not send it. */
  pem: string;
}

/** null when the frame has no usable id, host or port. */
export function parseHelperCertRequest(payload: Buffer): HelperCertRequest | null {
  const json = parseHelperJson(payload);
  if (!json) return null;
  const { id, host, port, hop, changed, pem } = json;
  if (typeof id !== 'number' || !Number.isInteger(id)) return null;
  if (typeof host !== 'string' || !host) return null;
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return {
    id,
    host,
    port,
    hop: hop === 'gateway' ? 'gateway' : 'target',
    changed: changed === true,
    pem: typeof pem === 'string' ? pem : '',
  };
}

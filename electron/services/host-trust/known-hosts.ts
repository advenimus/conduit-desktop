// The servers this device trusts, per protocol, host and port: a JSON file in this device's data folder. Not synced.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type ServerProtocol = 'ssh' | 'rdp';

export interface KnownHost {
  /** SSH: "SHA256:" and unpadded base64. RDP: SHA-256 as upper-case hex pairs joined by colons. */
  fingerprint: string;
  /** SSH: the key type. RDP: the certificate's subject. */
  description: string;
  trustedAt: string;
}

interface StoreFile {
  version: 1;
  hosts: Record<string, KnownHost>;
}

const PROTOCOLS: readonly ServerProtocol[] = ['ssh', 'rdp'];

/** "host:port", lower case; IPv6 addresses in brackets. */
export function hostPort(host: string, port: number): string {
  const bare = host.trim().replace(/^\[|\]$/g, '').toLowerCase();
  return bare.includes(':') ? `[${bare}]:${port}` : `${bare}:${port}`;
}

export function knownHostKey(protocol: ServerProtocol, host: string, port: number): string {
  return `${protocol} ${hostPort(host, port)}`;
}

function isKnownHost(v: unknown): v is KnownHost {
  if (typeof v !== 'object' || v === null) return false;
  const h = v as Record<string, unknown>;
  return typeof h.fingerprint === 'string' && h.fingerprint.length > 0 && typeof h.description === 'string' && typeof h.trustedAt === 'string';
}

function isKey(key: string): boolean {
  const space = key.indexOf(' ');
  return space > 0 && PROTOCOLS.includes(key.slice(0, space) as ServerProtocol);
}

/** Valid entries only; anything else in the file is dropped. */
export function parseKnownHosts(text: string): Record<string, KnownHost> {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null) return {};
  const hosts = (parsed as Partial<StoreFile>).hosts;
  if (typeof hosts !== 'object' || hosts === null) return {};
  return Object.fromEntries(Object.entries(hosts).filter(([k, v]) => isKey(k) && isKnownHost(v)));
}

export interface KnownHostsLookup {
  get(protocol: ServerProtocol, host: string, port: number): KnownHost | null;
  remember(protocol: ServerProtocol, host: string, port: number, known: KnownHost): void;
}

export class KnownHostsStore implements KnownHostsLookup {
  /** filePath is resolved on use, so the store can be made before the data folder is known. */
  constructor(private readonly filePath: () => string) {}

  get(protocol: ServerProtocol, host: string, port: number): KnownHost | null {
    return this.read()[knownHostKey(protocol, host, port)] ?? null;
  }

  remember(protocol: ServerProtocol, host: string, port: number, known: KnownHost): void {
    const file: StoreFile = { version: 1, hosts: { ...this.read(), [knownHostKey(protocol, host, port)]: known } };
    const path = this.filePath();
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(file, null, 2), { mode: 0o600 });
    renameSync(tmp, path);
  }

  private read(): Record<string, KnownHost> {
    let text: string;
    try {
      text = readFileSync(this.filePath(), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[host-trust] Could not read the trusted servers file:', e);
      return {};
    }
    try {
      return parseKnownHosts(text);
    } catch (e) {
      console.warn('[host-trust] The trusted servers file is not valid JSON; treating it as empty:', e);
      return {};
    }
  }
}

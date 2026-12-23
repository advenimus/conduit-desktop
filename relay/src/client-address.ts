// Which client address a request comes from, and the key its upgrades are limited under.

import { BlockList, isIP } from 'node:net';

/** The proxies whose X-Forwarded-For the relay believes: a plain list of addresses and ranges. */
export interface ProxyList {
  readonly isEmpty: boolean;
  has(address: string): boolean;
}

const UNKNOWN = 'unknown';
const MAPPED_V4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const V6_NETWORK_HEXTETS = 4;

export function loopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function family(address: string): 'ipv4' | 'ipv6' {
  return isIP(address) === 4 ? 'ipv4' : 'ipv6';
}

/** The address without its zone, an IPv4-mapped IPv6 address read as the IPv4 one. */
function normalize(address: string): string {
  const bare = address.split('%')[0]!.trim();
  return MAPPED_V4.exec(bare)?.[1] ?? bare;
}

export function parseProxyList(raw: string | undefined): ProxyList {
  const list = new BlockList();
  const entries = (raw ?? '')
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e !== '');
  for (const entry of entries) {
    const [address = '', prefixText, ...rest] = entry.split('/');
    const normalized = normalize(address);
    const kind = isIP(normalized);
    const prefix = prefixText === undefined ? undefined : Number(prefixText);
    const max = kind === 4 ? 32 : 128;
    if (kind === 0 || rest.length > 0 || (prefix !== undefined && (!/^\d+$/.test(prefixText ?? '') || prefix > max))) {
      throw new Error(`${entry} is not an address or a range`);
    }
    if (prefix === undefined) list.addAddress(normalized, family(normalized));
    else list.addSubnet(normalized, prefix, family(normalized));
  }
  return {
    isEmpty: entries.length === 0,
    has: (address) => {
      const normalized = normalize(address);
      return isIP(normalized) !== 0 && list.check(normalized, family(normalized));
    },
  };
}

/**
 * The client of a request: the socket's address, unless the socket is a trusted proxy. Then it is
 * the nearest X-Forwarded-For entry from the right that is not itself a trusted proxy, since a
 * proxy appends the address it saw and a client can only add entries to the left of that.
 * A header that is missing or has an entry that is no address leaves the socket's address.
 */
export function clientAddress(socketAddress: string | undefined, forwardedFor: string | string[] | undefined, proxies: ProxyList): string {
  if (socketAddress === undefined || socketAddress === '') return UNKNOWN;
  const socket = normalize(socketAddress);
  if (proxies.isEmpty || !proxies.has(socket) || !forwardedFor) return socket;
  const value = Array.isArray(forwardedFor) ? forwardedFor.join(', ') : forwardedFor;
  const chain = value.split(',').map((e) => normalize(e));
  if (chain.some((e) => isIP(e) === 0)) return socket;
  for (let i = chain.length - 1; i >= 0; i--) if (!proxies.has(chain[i]!)) return chain[i]!;
  return socket;
}

/** The first four groups of an IPv6 address, as numbers. */
function v6Network(address: string): number[] {
  let text = address;
  const dotted = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text)?.[1];
  if (dotted) {
    const [a = 0, b = 0, c = 0, d = 0] = dotted.split('.').map(Number);
    text = `${text.slice(0, -dotted.length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', tail] = text.split('::');
  const front = head === '' ? [] : head.split(':');
  const back = tail === undefined || tail === '' ? [] : tail.split(':');
  const fill = tail === undefined ? [] : Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0');
  return [...front, ...fill, ...back].slice(0, V6_NETWORK_HEXTETS).map((h) => parseInt(h, 16));
}

/** What an address is limited under: itself for IPv4, its /64 for IPv6, which one network holds whole. */
export function addressKey(address: string): string {
  const normalized = normalize(address);
  if (isIP(normalized) !== 6) return normalized;
  return `${v6Network(normalized).map((n) => n.toString(16)).join(':')}::/64`;
}

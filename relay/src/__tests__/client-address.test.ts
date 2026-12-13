// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { addressKey, clientAddress, parseProxyList } from '../client-address.ts';

const proxies = parseProxyList('10.0.0.5, 172.18.0.0/16, fd00::/8');

describe('the trusted proxy setting', () => {
  it('is empty when unset', () => {
    expect(parseProxyList(undefined).isEmpty).toBe(true);
    expect(parseProxyList('  ').isEmpty).toBe(true);
  });

  it('takes addresses and ranges, v4 and v6', () => {
    expect(proxies.has('10.0.0.5')).toBe(true);
    expect(proxies.has('10.0.0.6')).toBe(false);
    expect(proxies.has('172.18.4.9')).toBe(true);
    expect(proxies.has('fd12::1')).toBe(true);
    expect(proxies.has('::ffff:10.0.0.5')).toBe(true);
  });

  it('refuses an entry that is not an address or range', () => {
    expect(() => parseProxyList('10.0.0.5, proxy.local')).toThrow(/proxy\.local/);
    expect(() => parseProxyList('10.0.0.0/40')).toThrow(/10\.0\.0\.0\/40/);
    expect(() => parseProxyList('10.0.0.0/')).toThrow();
  });
});

describe('the address a request comes from', () => {
  it('is the socket address when the socket is not a trusted proxy, whatever the header says', () => {
    expect(clientAddress('203.0.113.9', '198.51.100.1', proxies)).toBe('203.0.113.9');
    expect(clientAddress('203.0.113.9', '198.51.100.1', parseProxyList(undefined))).toBe('203.0.113.9');
  });

  it('is the last address the trusted proxy appended', () => {
    expect(clientAddress('10.0.0.5', '198.51.100.1', proxies)).toBe('198.51.100.1');
  });

  it('skips trusted proxies in the chain from the right, so entries a client prepended do not count', () => {
    expect(clientAddress('10.0.0.5', '1.2.3.4, 198.51.100.1, 172.18.0.3', proxies)).toBe('198.51.100.1');
    expect(clientAddress('10.0.0.5', '198.51.100.1, 1.2.3.4', proxies)).toBe('1.2.3.4');
  });

  it('is the socket address when the header is missing, empty or not addresses', () => {
    expect(clientAddress('10.0.0.5', undefined, proxies)).toBe('10.0.0.5');
    expect(clientAddress('10.0.0.5', '', proxies)).toBe('10.0.0.5');
    expect(clientAddress('10.0.0.5', 'unknown', proxies)).toBe('10.0.0.5');
    expect(clientAddress('10.0.0.5', '198.51.100.1, garbage', proxies)).toBe('10.0.0.5');
    expect(clientAddress('10.0.0.5', '172.18.0.3', proxies)).toBe('10.0.0.5');
  });

  it('is empty-safe when the socket has no address', () => {
    expect(clientAddress(undefined, '198.51.100.1', proxies)).toBe('unknown');
  });
});

describe('the key an address is limited under', () => {
  it('is the address itself for v4, with a v4-mapped v6 address read as v4', () => {
    expect(addressKey('203.0.113.9')).toBe('203.0.113.9');
    expect(addressKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });

  it('is the /64 for v6, so one network cannot move between its addresses', () => {
    expect(addressKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(addressKey('2001:DB8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(addressKey('2001:db8:1:2:ffff::')).toBe('2001:db8:1:2::/64');
    expect(addressKey('2001:db8:1:3::1')).not.toBe(addressKey('2001:db8:1:2::1'));
    expect(addressKey('fe80::1%en0')).toBe('fe80:0:0:0::/64');
  });
});

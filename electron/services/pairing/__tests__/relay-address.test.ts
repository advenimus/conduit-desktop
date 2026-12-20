// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { relayBase, relayLinkUrl, relayRevokeUrl } from '../relay-address.js';

describe('where the host reaches the relay', () => {
  it('is the backend address with /relay, over a secure WebSocket in production', () => {
    expect(relayBase({ appwriteEndpoint: 'https://backend.example/v1', preview: false, packaged: true, override: undefined })).toBe('wss://backend.example/v1/relay');
    expect(relayBase({ appwriteEndpoint: 'http://localhost:8085/v1', preview: true, packaged: false, override: undefined })).toBe('ws://localhost:8085/v1/relay');
  });

  it('takes a loopback override in dev preview builds only', () => {
    const dev = { appwriteEndpoint: 'http://localhost:8085/v1', preview: true, packaged: false };
    expect(relayBase({ ...dev, override: 'ws://127.0.0.1:9123/v1/relay/' })).toBe('ws://127.0.0.1:9123/v1/relay');
    expect(relayBase({ ...dev, override: 'http://localhost:9123/v1/relay' })).toBe('ws://localhost:9123/v1/relay');
    expect(relayBase({ ...dev, override: 'wss://evil.example/v1/relay' })).toBe('ws://localhost:8085/v1/relay');
    expect(relayBase({ ...dev, override: 'ws://evil.example/v1/relay' })).toBe('ws://localhost:8085/v1/relay');
    expect(relayBase({ ...dev, override: 'wss://127.0.0.1:9123/v1/relay' })).toBe('ws://localhost:8085/v1/relay');
    expect(relayBase({ ...dev, override: ' ws://[::1]:9123/v1/relay// ' })).toBe('ws://[::1]:9123/v1/relay');
    expect(relayBase({ ...dev, override: 'not a url' })).toBe('ws://localhost:8085/v1/relay');
    expect(relayBase({ ...dev, override: '  ' })).toBe('ws://localhost:8085/v1/relay');
    expect(relayBase({ ...dev, packaged: true, override: 'ws://127.0.0.1:9123/v1/relay' })).toBe('ws://localhost:8085/v1/relay');
    expect(relayBase({ ...dev, preview: false, override: 'ws://127.0.0.1:9123/v1/relay' })).toBe('ws://localhost:8085/v1/relay');
  });

  it('names the host, the link and the role in the link address', () => {
    expect(relayLinkUrl('wss://backend.example/v1/relay', { host: 'h-1', link: 'l-2', role: 'host' })).toBe('wss://backend.example/v1/relay/link?host=h-1&link=l-2&role=host');
  });

  it('asks the relay over https (http on loopback) to cut a removed link', () => {
    expect(relayRevokeUrl('wss://backend.example/v1/relay', 'l-2')).toBe('https://backend.example/v1/relay/revoke?link=l-2');
    expect(relayRevokeUrl('ws://127.0.0.1:9123/v1/relay', 'l 2')).toBe('http://127.0.0.1:9123/v1/relay/revoke?link=l+2');
  });
});

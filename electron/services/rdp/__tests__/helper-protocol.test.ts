import { describe, it, expect } from 'vitest';
import type { RdpEngineConfig } from '../engine.js';
import { buildHelperConnectConfig, helperErrorMessage, parseHelperCertRequest, parseHelperDisconnected, parseHelperError, parseHelperJson } from '../engines/helper-protocol.js';

const base: RdpEngineConfig = {
  host: '10.0.0.5',
  port: 3389,
  username: 'alice',
  password: 'pw',
  width: 1280,
  height: 720,
  enableNla: true,
  skipCertVerification: true,
};

describe('buildHelperConnectConfig', () => {
  it('omits gateway when there is none', () => {
    const cfg = buildHelperConnectConfig(base, '/data/freerdp');
    expect('gateway' in cfg).toBe(false);
    expect(cfg).toMatchObject({ host: '10.0.0.5', port: 3389, domain: '', enableGfx: true, drives: [] });
  });

  it('prefers the hostname alias over the host', () => {
    expect(buildHelperConnectConfig({ ...base, hostname: 'pc01.corp.local' }, '/data/freerdp').host).toBe('pc01.corp.local');
  });

  it('sends the gateway with host = gateway hostname', () => {
    const cfg = buildHelperConnectConfig({
      ...base,
      gateway: {
        hostname: 'gw.corp.example',
        port: 8443,
        username: 'gwuser',
        password: 'gw-pw',
        domain: 'CORP',
        transport: 'http',
        bypassLocal: true,
      },
    }, '/data/freerdp');
    expect(cfg.gateway).toEqual({
      host: 'gw.corp.example',
      port: 8443,
      username: 'gwuser',
      password: 'gw-pw',
      domain: 'CORP',
      transport: 'http',
      bypassLocal: true,
    });
  });
});

describe('FreeRDP config folder', () => {
  it('names the folder the helper keeps FreeRDP in', () => {
    expect(buildHelperConnectConfig(base, '/data/freerdp').configDir).toBe('/data/freerdp');
  });
});

describe('parseHelperCertRequest', () => {
  it('reads the id, address, hop and certificate', () => {
    const payload = Buffer.from(JSON.stringify({ id: 3, host: 'gw.example', port: 443, hop: 'gateway', mismatch: true, changed: true, pem: 'PEM' }));
    expect(parseHelperCertRequest(payload)).toEqual({ id: 3, host: 'gw.example', port: 443, hop: 'gateway', changed: true, pem: 'PEM' });
  });

  it('rejects a request without an id, host or valid port', () => {
    expect(parseHelperCertRequest(Buffer.from('{"host":"h","port":3389}'))).toBeNull();
    expect(parseHelperCertRequest(Buffer.from('{"id":1,"host":"","port":3389}'))).toBeNull();
    expect(parseHelperCertRequest(Buffer.from('{"id":1,"host":"h","port":70000}'))).toBeNull();
    expect(parseHelperCertRequest(Buffer.from('not json'))).toBeNull();
  });
});

describe('parseHelperJson', () => {
  it('parses an object payload', () => {
    expect(parseHelperJson(Buffer.from('{"width":10,"height":20}'))).toEqual({ width: 10, height: 20 });
  });

  it('returns null for malformed or non-object payloads', () => {
    expect(parseHelperJson(Buffer.from('{"message":"bad "quote"}'))).toBeNull();
    expect(parseHelperJson(Buffer.from('42'))).toBeNull();
  });
});

describe('helperErrorMessage', () => {
  it('uses the message field and ignores a code', () => {
    expect(helperErrorMessage(Buffer.from('{"message":"Gateway auth failed","code":2}'))).toBe('Gateway auth failed');
  });

  it('falls back to the raw text when the payload is not valid JSON', () => {
    expect(helperErrorMessage(Buffer.from('{"message":"bad "quote"}'))).toBe('{"message":"bad "quote"}');
  });

  it('gives a generic message for an empty payload', () => {
    expect(helperErrorMessage(Buffer.from(''))).toBe('The RDP helper reported an error.');
  });
});

describe('parseHelperError', () => {
  it('reads the message, code and phase of an ERROR frame', () => {
    const payload = Buffer.from('{"message":"Access denied.","code":131094,"phase":"gateway"}');
    expect(parseHelperError(payload)).toEqual({ message: 'Access denied.', code: 131094, phase: 'gateway' });
  });

  it('drops a phase or code it does not know', () => {
    const payload = Buffer.from('{"message":"x","code":"nope","phase":"moon"}');
    expect(parseHelperError(payload)).toEqual({ message: 'x' });
  });

  it('falls back to the raw text for a malformed frame', () => {
    expect(parseHelperError(Buffer.from('boom'))).toEqual({ message: 'boom' });
  });
});

describe('parseHelperDisconnected', () => {
  it('takes a payload that is not JSON as the reason, without the space around it', () => {
    expect(parseHelperDisconnected(Buffer.from('Connection reset by peer\n'))).toEqual({ error: 'Connection reset by peer', ended: false });
  });

  it('reads an empty payload as no reason, and not as a session ended on purpose', () => {
    expect(parseHelperDisconnected(Buffer.alloc(0))).toEqual({ error: null, ended: false });
  });

  it('takes an empty error for no error, so a sign out is still one', () => {
    expect(parseHelperDisconnected(Buffer.from('{"error":"","errorInfo":12}'))).toEqual({ error: null, ended: true });
  });
});

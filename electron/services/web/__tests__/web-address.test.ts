import { describe, expect, it } from 'vitest';
import { assertWebPageAddress, isWebPageAddress, mayFrameNavigate } from '../web-address.js';

describe('addresses a web session may show', () => {
  it('opens http and https pages', () => {
    expect(isWebPageAddress('https://site.example.com/a')).toBe(true);
    expect(isWebPageAddress('http://192.168.1.1/')).toBe(true);
  });

  it('opens no local file, app page or link into another app', () => {
    for (const url of ['file:///etc/passwd', 'conduit://auth/callback#user_id=u&session=s', 'search-ms:query=x', 'javascript:alert(1)', 'chrome://settings', 'not a url']) {
      expect(isWebPageAddress(url)).toBe(false);
      expect(() => assertWebPageAddress(url)).toThrow(/only http and https/);
    }
  });

  it('a new tab may start blank', () => {
    expect(isWebPageAddress('about:blank')).toBe(false);
    expect(isWebPageAddress('about:blank', { blank: true })).toBe(true);
    expect(isWebPageAddress('about:config', { blank: true })).toBe(false);
  });

  it('frames may use blank, inline and in-memory documents but nothing outside the web', () => {
    for (const url of ['https://a.example/x', 'about:blank', 'about:srcdoc', 'blob:https://a.example/1', 'data:text/html,x']) {
      expect(mayFrameNavigate(url)).toBe(true);
    }
    for (const url of ['file:///C:/Windows/System32/calc.exe', 'conduit://auth/callback', 'ms-settings:', 'zoommtg://x']) {
      expect(mayFrameNavigate(url)).toBe(false);
    }
  });
});

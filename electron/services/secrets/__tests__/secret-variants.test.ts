// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { encodedVariants, holdsAnyValue } from '../secret-variants.js';

const VALUE = "Pa ss/w0rd!&é";

describe('a secret value in an address', () => {
  it('lists the value as typed, percent-encoded and form-encoded', () => {
    expect(encodedVariants(VALUE)).toEqual([VALUE, 'Pa%20ss%2Fw0rd!%26%C3%A9', 'Pa+ss%2Fw0rd%21%26%C3%A9']);
    expect(encodedVariants('plainvalue')).toEqual(['plainvalue']);
    expect(encodedVariants('\ud800x')).toEqual(['\ud800x']);
  });

  it('is found as typed, percent-encoded or form-encoded, in any case of hex', () => {
    expect(holdsAnyValue(`https://a.example/s?q=${VALUE}`, [VALUE])).toBe(true);
    expect(holdsAnyValue('https://a.example/s?pw=Pa%20ss%2Fw0rd!%26%C3%A9&x=1', [VALUE])).toBe(true);
    expect(holdsAnyValue('https://a.example/s?pw=Pa+ss%2fw0rd%21%26%c3%a9', [VALUE])).toBe(true);
    expect(holdsAnyValue('Results for Pa ss/w0rd!&é', [VALUE])).toBe(true);
  });

  it('is not found in text without it, with a broken escape, or with no values', () => {
    expect(holdsAnyValue('https://a.example/home?x=%zz%41', [VALUE])).toBe(false);
    expect(holdsAnyValue(`https://a.example/?q=${VALUE}`, [])).toBe(false);
    expect(holdsAnyValue('https://a.example/?q=Pa%2', ['Pa%2x'])).toBe(false);
  });

  it('is found when the page dropped the blanks at its ends, or shows a key file with other line breaks', () => {
    const line = 'q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRWeJA';
    const key = `-----BEGIN PRIVATE KEY-----\n${line}\n-----END PRIVATE KEY-----\n`;
    expect(holdsAnyValue('Results for open sesame', [' open sesame\n'])).toBe(true);
    expect(holdsAnyValue(`https://a.example/s?key=${encodeURIComponent(key.replaceAll('\n', '\r\n'))}`, [key])).toBe(true);
    expect(holdsAnyValue(`Results for ${key.replaceAll('\n', ' ')}`, [key])).toBe(true);
    expect(holdsAnyValue('Results for -----BEGIN PRIVATE KEY-----', [key])).toBe(false);
  });
});

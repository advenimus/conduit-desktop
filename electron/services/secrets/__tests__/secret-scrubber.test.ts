// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SecretScrubber, type ScrubVault } from '../secret-scrubber.js';
import { encodedVariants } from '../secret-variants.js';

const VALUE = 'open sesame/42!';

function vaultWith(password: string) {
  return {
    isUnlocked: () => true,
    contentStamp: () => null,
    listEntries: () => [{ id: 'c1', name: 'Router admin', entry_type: 'credential', config: {}, updated_at: '2026-01-01T00:00:00.000Z' }],
    getEntry: () => ({ password, private_key: null }),
  };
}

describe('scrubbing a value out of what an agent reads', () => {
  it('replaces the value as typed, percent-encoded and form-encoded', () => {
    const scrubber = new SecretScrubber();
    const vault = vaultWith(VALUE);
    const text = `typed ${VALUE} | url ?pw=${encodeURIComponent(VALUE)} | form ?pw=open+sesame%2F42%21`;
    expect(scrubber.scrub(vault, text)).toBe('typed [credential: Router admin] | url ?pw=[credential: Router admin] | form ?pw=[credential: Router admin]');
  });

  it('leaves a value shorter than 6 characters as it is, encoded or not', () => {
    const scrubber = new SecretScrubber();
    expect(scrubber.scrub(vaultWith('a b'), 'a b a+b a%20b')).toBe('a b a+b a%20b');
  });
});

/** A vault with one credential per password, named V0, V1 and so on; `asked` counts the calls for its stamp. */
function vaultOf(passwords: readonly string[]): ScrubVault & { asked: number; passwords: readonly string[] } {
  return {
    asked: 0,
    passwords,
    isUnlocked: () => true,
    contentStamp() {
      this.asked++;
      return this.passwords.join('\n');
    },
    listEntries() {
      return this.passwords.map((_, i) => ({ id: String(i), name: `V${i}`, entry_type: 'credential', config: {} }));
    },
    getEntry(id) {
      return { password: this.passwords[Number(id)], private_key: null };
    },
  };
}

/** What the check must do, written the slow way: search the text for each value without the blanks at its ends, longest first. */
function oneByOne(passwords: readonly string[], text: string): string {
  return passwords
    .flatMap((password, i) => encodedVariants(password.trim()).map((value) => ({ value, replacement: `[credential: V${i}]` })))
    .sort((a, b) => b.value.length - a.value.length)
    .reduce((out, { value, replacement }) => out.split(value).join(replacement), text);
}

describe('finding the values in a text', () => {
  const V0 = '[credential: V0]';
  const V1 = '[credential: V1]';

  it.each([
    ['alone', ['secret-1'], 'secret-1', V0],
    ['at the start', ['secret-1'], 'secret-1 x', `${V0} x`],
    ['at the end', ['secret-1'], 'x secret-1', `x ${V0}`],
    ['in the middle', ['secret-1'], 'xsecret-1x', `x${V0}x`],
    ['of the shortest length, at the end', ['abcdef'], 'xabcdef', `x${V0}`],
    ['twice in a row', ['secret-1'], 'secret-1secret-1', V0 + V0],
    ['right after its own first characters', ['aabaac'], 'aabaabaac', `aab${V0}`],
    ['as the second of two that begin alike', ['secret-1', 'secret-2'], 'x secret-2', `x ${V1}`],
    ['inside another value', ['secret', 'my-secret-1'], 'my-secret-1 secret', `${V1} ${V0}`],
    ['overlapping another of the same length', ['abcdefgh', 'efghijkl'], 'abcdefghijkl', `${V0}ijkl`],
    ['with accents', ['pässwörd'], 'x pässwörd x', `x ${V0} x`],
    ['with surrogate pairs', ['🔑🔒🗝️ok'], '🔒🔑🔒🗝️ok🔑', `🔒${V0}🔑`],
    ['with a lone surrogate', ['abc\ud83ddef'], 'x abc\ud83ddef', `x ${V0}`],
    ['percent-encoded', ['päss wörd!'], `?pw=${encodeURIComponent('päss wörd!')}&x`, `?pw=${V0}&x`],
    ['form-encoded', ['päss wörd!'], '?pw=p%C3%A4ss+w%C3%B6rd%21&x', `?pw=${V0}&x`],
    ['stored with blanks and a line break at its ends', [' secret-1\r\n'], 'x=secret-1;', `x=${V0};`],
    ['too short without the blanks at its ends', ['  pin 1  '], 'pin 1 |  pin 1  |', `pin 1 |${V0}|`],
  ])('hides a value %s', (_, passwords, text, hidden) => {
    expect(new SecretScrubber().scrub(vaultOf(passwords), text)).toBe(hidden);
  });

  it.each([[''], ['s'], ['secre'], ['secret-'], ['ecret-1'], ['secret_1'], ['SECRET-1']])('leaves %j as it is', (text) => {
    expect(new SecretScrubber().scrub(vaultOf(['secret-1']), text)).toBe(text);
  });

  it('hides a value that stands in the name of the entry another value belongs to', () => {
    const vault = vaultOf(['a-much-longer-value', 'secret-1']);
    const named = { ...vault, listEntries: () => vault.listEntries().map((entry, i) => ({ ...entry, name: ['was secret-1', 'V1'][i] })) };
    expect(new SecretScrubber().scrub(named, 'a-much-longer-value')).toBe(V0.replace('V0', `was ${V1}`));
  });

  it('names the first of two entries that hold the same value', () => {
    expect(new SecretScrubber().scrub(vaultOf(['secret-1', 'secret-1']), 'secret-1')).toBe(V0);
  });

  it('hides values that begin like each other, whichever of them the text holds', () => {
    const vault = vaultOf(['secret-1', 'secret-10', 'secret-1-old', 'secret-']);
    const [v2, v3] = [V0.replace('0', '2'), V0.replace('0', '3')];
    expect(new SecretScrubber().scrub(vault, 'secret-1-old|secret-10|secret-1|secret-|secret-1-o')).toBe(`${v2}|${V1}|${V0}|${v3}|${V0}-o`);
  });

  it('hides a value that many others begin like, in a text full of that beginning', () => {
    const passwords = Array.from({ length: 300 }, (_, i) => `-----BEGIN KEY ${i}.`);
    const text = '-----BEGIN '.repeat(300);
    const scrubber = new SecretScrubber();
    const vault = vaultOf(passwords);
    expect(scrubber.scrub(vault, text)).toBe(text);
    expect(scrubber.scrub(vault, `${text}${passwords[299]}`)).toBe(`${text}[credential: V299]`);
  });

  it('hides an extra value of any length, alone or with a value of the vault', () => {
    const scrubber = new SecretScrubber();
    const vault = vaultOf(['secret-1']);
    const extra = [{ value: 'pin', replacement: '[pin]' }, { value: '', replacement: '[empty]' }];
    expect(scrubber.scrub(vault, 'a pin', extra)).toBe('a [pin]');
    expect(scrubber.scrub(vault, 'a pin and secret-1', extra)).toBe(`a [pin] and ${V0}`);
    expect(scrubber.scrub(vault, 'neither', extra)).toBe('neither');
    expect(scrubber.scrubDeep(vault, ['pin', { a: 'secret-1' }], extra)).toEqual(['[pin]', { a: V0 }]);
  });

  it('hides the same as a search for one value after the other, in random texts', () => {
    let state = 20261221;
    const pick = (below: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
      return (state >>> 8) % below;
    };
    const signs = ['a', 'b', 'ab', ' ', '!', '%', 'é', '🔑'];
    const some = (most: number): string => Array.from({ length: pick(most) }, () => signs[pick(signs.length)]).join('');
    let hidden = 0;
    for (let round = 0; round < 40; round++) {
      const passwords = Array.from({ length: 12 }, () => `${some(4)}abab${some(5)}ab`);
      const vault = vaultOf(passwords);
      const scrubber = new SecretScrubber();
      const forms = passwords.flatMap(encodedVariants);
      const piece = (): string => {
        const form = forms[pick(forms.length)];
        return [form, form.slice(0, pick(form.length)), form.slice(pick(form.length)), some(4)][pick(4)];
      };
      for (let i = 0; i < 50; i++) {
        const text = Array.from({ length: 1 + pick(4) }, piece).join('');
        const expected = oneByOne(passwords, text);
        if (expected !== text) hidden++;
        expect(scrubber.scrub(vault, text), JSON.stringify({ passwords, text })).toBe(expected);
      }
    }
    expect(hidden).toBeGreaterThan(200);
    expect(hidden).toBeLessThan(1900);
  });
});

describe('a reply with many strings', () => {
  it('asks the vault once whether it changed, and again for the next reply', () => {
    const scrubber = new SecretScrubber();
    const vault = vaultOf(['secret-1']);
    expect(scrubber.scrubDeep(vault, { a: 'secret-1', list: ['x', { b: 'secret-1' }] })).toEqual({
      a: '[credential: V0]',
      list: ['x', { b: '[credential: V0]' }],
    });
    expect(vault.asked).toBe(1);
    vault.passwords = ['secret-1', 'secret-2'];
    expect(scrubber.scrubDeep(vault, ['secret-1', 'secret-2'])).toEqual(['[credential: V0]', '[credential: V1]']);
    expect(vault.asked).toBe(2);
  });

  it('asks a vault nothing for a reply without text, so one that may not be read does not hold it back', () => {
    const blocked = { ...vaultOf([]), contentStamp: () => { throw new Error('locked'); } };
    expect(new SecretScrubber().scrubDeep(blocked, { ok: true, count: 3, list: [null] })).toEqual({ ok: true, count: 3, list: [null] });
    expect(() => new SecretScrubber().scrubDeep(blocked, { name: 'x' })).toThrow('locked');
  });
});

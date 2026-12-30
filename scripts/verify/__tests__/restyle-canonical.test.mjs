// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { RULES, canonicalizeInPage, restoreInPage } from '../lib/restyle/canonical.mjs';

/** A paragraph of separate text nodes, the way React writes "Joined {date}". */
function paragraph(...parts) {
  const p = document.createElement('p');
  p.append(...parts.map((t) => document.createTextNode(t)));
  document.body.append(p);
  return p;
}

afterEach(() => {
  restoreInPage();
  document.body.replaceChildren();
});

describe('the text of a picture', () => {
  it('reads neighboring text nodes as one text, and puts them back', () => {
    const p = paragraph('Joined ', 'Dec 25, 2026');
    canonicalizeInPage(RULES);
    expect(p.textContent).toBe('Joined Mar 14, 2028');
    restoreInPage();
    expect([...p.childNodes].map((n) => n.nodeValue)).toEqual(['Joined ', 'Dec 25, 2026']);
  });

  it('does not join the text of different elements', () => {
    const [a, b] = [paragraph('Joined '), paragraph('Dec 25, 2026')];
    canonicalizeInPage(RULES);
    expect([a.textContent, b.textContent]).toEqual(['Joined ', 'Dec 25, 2026']);
  });

  it('covers what stands in a field, but never a password, and puts it back', () => {
    const field = (type, value) => document.body.appendChild(Object.assign(document.createElement('input'), { type, value }));
    const [address, secret] = [field('text', 'http://127.0.0.1:56268/'), field('password', '127.0.0.1:56268')];
    canonicalizeInPage(RULES);
    expect([address.value, secret.value]).toEqual(['http://127.0.0.1:8080/', '127.0.0.1:56268']);
    restoreInPage();
    expect(address.value).toBe('http://127.0.0.1:56268/');
  });

  it('stays while a countdown goes on, which shows its newest value after', async () => {
    const p = paragraph('The vault locks here in ', '3589', ' seconds.');
    canonicalizeInPage(RULES);
    p.childNodes[1].nodeValue = '3588';
    await Promise.resolve();
    expect(p.textContent).toBe('The vault locks here in 60 seconds.');
    restoreInPage();
    expect(p.textContent).toBe('The vault locks here in 3588 seconds.');
  });
});

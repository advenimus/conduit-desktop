// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { copyGuardScript } from '../copy-guard.js';

const SECRET = 's3cret-pass';

/** A copy or cut as the page sees it, with the text the page's own handlers put in it, if any. */
function copyEvent(type: 'copy' | 'cut' = 'copy') {
  const data = new Map<string, string>();
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: (t: string) => data.get(t) ?? '', setData: (t: string, v: string) => void data.set(t, v), clearData: () => data.clear() },
  });
  return { event, data };
}

function revealedField(value: string): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = value;
  document.body.append(input);
  input.focus();
  input.select();
  return input;
}

/** A button whose own copy handler puts `text` in the copy, as a site's "copy" button does. */
function pageCopyButton(text: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.addEventListener('copy', (e) => {
    (e as unknown as { clipboardData: { setData(t: string, v: string): void } }).clipboardData.setData('text/plain', text);
    e.preventDefault();
  });
  document.body.append(button);
  return button;
}

beforeEach(() => {
  document.body.innerHTML = '';
  delete (window as unknown as Record<string, unknown>).__conduitCopyGuard;
});

const start = (values: string[]) => new Function(copyGuardScript(values))();

describe("a page's copy guard", () => {
  it('cancels a copy or cut of selected text that holds a typed value', () => {
    start([SECRET]);
    revealedField(`x${SECRET}y`);
    for (const type of ['copy', 'cut'] as const) {
      const { event } = copyEvent(type);
      document.activeElement!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  });

  it("empties what the page's own copy button put in the copy when it holds a typed value", () => {
    start([SECRET]);
    const button = pageCopyButton(SECRET);
    const { event, data } = copyEvent();
    button.dispatchEvent(event);
    expect(data.size).toBe(0);
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves every other copy alone', () => {
    start([SECRET]);
    revealedField('just a username');
    const plain = copyEvent();
    document.activeElement!.dispatchEvent(plain.event);
    expect(plain.event.defaultPrevented).toBe(false);

    const button = pageCopyButton('order 1234');
    const page = copyEvent();
    button.dispatchEvent(page.event);
    expect(page.data.get('text/plain')).toBe('order 1234');
  });

  it('adds the values of a later secret to the guard already running, without a second guard', () => {
    start(['first-value']);
    start([SECRET, '']);
    expect((window as unknown as { __conduitCopyGuard: { values: string[] } }).__conduitCopyGuard.values).toEqual(['first-value', SECRET]);
    revealedField(SECRET);
    const { event } = copyEvent();
    document.activeElement!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('cancels a copy of one line of a typed key file, and leaves its header line alone', () => {
    const line = 'q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRWeJA';
    start([`-----BEGIN PRIVATE KEY-----\n${line}\n-----END PRIVATE KEY-----\n`]);
    for (const [text, cancelled] of [[line, true], ['-----BEGIN PRIVATE KEY-----', false]] as const) {
      revealedField(text);
      const { event } = copyEvent();
      document.activeElement!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(cancelled);
    }
  });

  it('cancels the copy a copy library makes, whose handler stops the event before it reaches the window', () => {
    start([SECRET]);
    // As the copy-to-clipboard package does: a span holding the text, selected, with a handler that stops the copy.
    const mark = document.createElement('span');
    mark.textContent = SECRET;
    document.body.append(mark);
    let pageHandlerRan = false;
    mark.addEventListener('copy', (e) => {
      pageHandlerRan = true;
      e.stopPropagation();
    });
    const range = document.createRange();
    range.selectNodeContents(mark);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);

    const { event } = copyEvent();
    mark.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(pageHandlerRan).toBe(false);
  });

  it('empties a copy whose handler, added after the guard, puts a typed value in it and stops it on the way', () => {
    start([SECRET]);
    const panel = document.createElement('div');
    const button = document.createElement('button');
    panel.append(button);
    document.body.append(panel);
    panel.addEventListener('copy', (e) => {
      (e as unknown as { clipboardData: { setData(t: string, v: string): void } }).clipboardData.setData('text/plain', `key: ${SECRET}`);
      e.preventDefault();
      e.stopPropagation();
    });
    const { event, data } = copyEvent();
    button.dispatchEvent(event);
    expect(data.size).toBe(0);
    expect(event.defaultPrevented).toBe(true);
  });
});

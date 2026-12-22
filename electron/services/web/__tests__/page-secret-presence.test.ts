// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { endCheckScript, presenceScript } from '../page-secret.js';
import { FILLS_GLOBAL, fieldFillScript, loginFillScript } from '../field-fill.js';

const SECRET = 's3cret-pass';

const stillHolds = (values: string[] = [SECRET]): boolean => new Function(`return ${presenceScript(values)}`)() as boolean;

function field(tag: 'input' | 'textarea', value: string, type = 'password'): HTMLInputElement | HTMLTextAreaElement {
  const el = document.createElement(tag);
  if (el instanceof HTMLInputElement) el.type = type;
  el.value = value;
  document.body.append(el);
  return el;
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.title = 'Dashboard';
});

describe('whether a page still holds a typed secret', () => {
  it('does while a form field holds it, and not once the field is gone or emptied', () => {
    const pw = field('input', SECRET);
    expect(stillHolds()).toBe(true);
    pw.value = '';
    expect(stillHolds()).toBe(false);
    pw.remove();
    field('textarea', `note ${SECRET}`);
    expect(stillHolds()).toBe(true);
  });

  it('does while the page shows it as text, in an editable area or an attribute', () => {
    const shown = document.createElement('p');
    shown.textContent = `Your password is ${SECRET}`;
    document.body.append(shown);
    expect(stillHolds()).toBe(true);
    shown.remove();

    const editor = document.createElement('div');
    editor.contentEditable = 'true';
    editor.textContent = SECRET;
    document.body.append(editor);
    expect(stillHolds()).toBe(true);
    editor.remove();

    const hidden = document.createElement('div');
    hidden.setAttribute('data-token', SECRET);
    document.body.append(hidden);
    expect(stillHolds()).toBe(true);
  });

  it('looks inside open shadow roots and same-origin frames', () => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    const inner = document.createElement('input');
    inner.value = SECRET;
    root.append(inner);
    document.body.append(host);
    expect(stillHolds()).toBe(true);
    host.remove();

    const frame = document.createElement('iframe');
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const framed = doc.createElement('input');
    framed.value = SECRET;
    doc.body.append(framed);
    expect(stillHolds()).toBe(true);
    framed.value = '';
    expect(stillHolds()).toBe(false);
  });

  it('does while the page shows one line of a typed key file, and not for its header line alone', () => {
    const line = 'q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRWeJA';
    const key = `-----BEGIN PRIVATE KEY-----\n${line}\n-----END PRIVATE KEY-----\n`;
    const shown = document.createElement('p');
    document.body.append(shown);
    shown.textContent = `Saved: ${line}`;
    expect(stillHolds([key])).toBe(true);
    shown.textContent = 'Saved: -----BEGIN PRIVATE KEY-----';
    expect(stillHolds([key])).toBe(false);
  });

  it('holds nothing when no value was typed, and ignores other text', () => {
    const p = document.createElement('p');
    p.textContent = 'Signed in as admin';
    document.body.append(p);
    expect(stillHolds([])).toBe(false);
    expect(stillHolds()).toBe(false);
  });
});

describe('whether a page still holds a typed secret, by its address and title', () => {
  it('does while the title or the address holds it, as typed or encoded', () => {
    document.title = `Welcome ${SECRET}`;
    expect(stillHolds()).toBe(true);
    document.title = 'Dashboard';
    window.history.replaceState(null, '', `/welcome?pw=${encodeURIComponent(SECRET)}`);
    expect(stillHolds()).toBe(true);
    window.history.replaceState(null, '', '/welcome');
    expect(stillHolds()).toBe(false);
  });
});

describe('whether a mark may end before a new page', () => {
  const run = (code: string): unknown => new Function(`return ${code}`)();
  const mayEnd = (values: string[] = [SECRET], noted: string[] = [SECRET]) => run(endCheckScript(values, noted)) as boolean;

  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>)[FILLS_GLOBAL];
    document.body.innerHTML = '<form id="login"><input id="user"><input id="pw" type="password"></form>';
  });

  it('may once the noted password field left the page unedited and the value is nowhere', () => {
    expect(run(fieldFillScript('#pw', SECRET, true))).toEqual({ filled: true, password: true });
    expect(mayEnd()).toBe(false);
    document.querySelector('#login')!.remove();
    expect(mayEnd()).toBe(true);
  });

  it('may not while the page shows the value without the line break stored at its end', () => {
    const stored = `${SECRET}\n`;
    run(fieldFillScript('#pw', stored, true));
    document.body.innerHTML = `<p>Signed in with ${SECRET}</p>`;
    expect(mayEnd([stored], [stored])).toBe(false);
    document.body.innerHTML = '<p>Signed in</p>';
    expect(mayEnd([stored], [stored])).toBe(true);
  });

  it('may not while the field is in the page, even emptied', () => {
    run(fieldFillScript('#pw', SECRET, true));
    (document.querySelector('#pw') as HTMLInputElement).value = '';
    expect(mayEnd()).toBe(false);
  });

  it('may not once a look found the field holding something else, whatever follows', () => {
    run(fieldFillScript('#pw', SECRET, true));
    (document.querySelector('#pw') as HTMLInputElement).value = `Z${SECRET}`;
    expect(mayEnd()).toBe(false);
    document.querySelector('#login')!.remove();
    expect(mayEnd()).toBe(false);
  });

  it('may not for a value with no noted password fill: one filled into another field', () => {
    expect(run(fieldFillScript('#user', SECRET, false))).toEqual({ filled: true, password: false });
    document.querySelector('#login')!.remove();
    expect(mayEnd()).toBe(false);
    expect(mayEnd([SECRET], [])).toBe(true);
  });

  it('may not while the value is anywhere else in the page', () => {
    run(fieldFillScript('#pw', SECRET, true));
    document.querySelector('#login')!.remove();
    const shown = document.createElement('input');
    shown.value = SECRET;
    document.body.append(shown);
    expect(mayEnd()).toBe(false);
  });

  it("fills a login, saying whether the password went into a password field", () => {
    const filled = (pw: string) => JSON.parse(run(loginFillScript('#user', pw, 'admin', SECRET)) as string) as { fieldsFilled: string[]; passwordField: boolean };
    expect(filled('#pw')).toEqual({ fieldsFilled: ['username', 'password'], passwordField: true });
    expect(filled('#user')).toEqual({ fieldsFilled: ['username', 'password'], passwordField: false });
    expect(filled('#missing')).toEqual({ fieldsFilled: ['username'], passwordField: false });
  });
});

// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { presenceScript } from '../page-secret.js';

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

  it('holds nothing when no value was typed, and ignores other text', () => {
    const p = document.createElement('p');
    p.textContent = 'Signed in as admin';
    document.body.append(p);
    expect(stillHolds([])).toBe(false);
    expect(stillHolds()).toBe(false);
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { inputMayCarryOut, inputMayEditText, inputMayPaste, keyMayCarryOut, keyMayEditText, keyMayPaste, WEB_TEXT_EDITS } from '../page-input.js';
import { requestTypes } from '../request-classes.js';

describe('keys that may carry page text out', () => {
  it.each([
    ['c', ['ctrl']], ['c', ['meta']], ['C', ['command']], ['x', ['control']], ['a', ['cmd']],
    ['Insert', ['ctrl']], ['Delete', ['shift']], ['Left', ['shift']], ['End', ['shift']], ['F10', ['shift']],
    ['Tab', []], ['ContextMenu', []], ['Apps', []], ['F1', []], ['c', ['alt']], ['\u0003', []],
  ])('%s with %j may', (key, modifiers) => {
    expect(keyMayCarryOut(key, modifiers)).toBe(true);
  });

  it.each([
    ['a', []], ['A', ['shift']], ['é', []], ['Enter', []], ['Backspace', []], ['Delete', []], ['Escape', []],
    ['Space', []], ['ArrowLeft', []], ['up', []], ['Home', []], ['PageDown', []], ['c', ['hyper']],
  ])('%s with %j may not', (key, modifiers) => {
    expect(keyMayCarryOut(key, modifiers)).toBe(false);
  });
});

describe('input that may carry page text out', () => {
  it('counts clicks that select a word or open the context menu, and every drag', () => {
    expect(inputMayCarryOut('WebSessionClick', { button: 'right' })).toBe(true);
    expect(inputMayCarryOut('WebSessionClick', { button: 'middle' })).toBe(true);
    expect(inputMayCarryOut('WebSessionClick', { double_click: true })).toBe(true);
    expect(inputMayCarryOut('WebSessionMouseDrag', {})).toBe(true);
    expect(inputMayCarryOut('WebSessionClick', {})).toBe(false);
    expect(inputMayCarryOut('WebSessionClick', { button: 'left', double_click: false })).toBe(false);
  });

  it('counts a key press with no key or modifiers that are not text as the worst case', () => {
    expect(inputMayCarryOut('WebSessionSendKey', {})).toBe(true);
    expect(inputMayCarryOut('WebSessionSendKey', { key: 'c', modifiers: ['ctrl', 7] })).toBe(true);
    expect(inputMayCarryOut('WebSessionSendKey', { key: 'c', modifiers: 'ctrl' })).toBe(false);
  });

  it('leaves requests that are not input alone', () => {
    expect(inputMayCarryOut('WebSessionType', { text: 'x' })).toBe(false);
    expect(inputMayCarryOut('WebSessionMouseMove', {})).toBe(false);
  });
});

describe('input that may paste the clipboard into a page', () => {
  it.each([
    ['v', ['ctrl']], ['V', ['cmd']], ['v', ['meta', 'shift']], ['v', ['control', 'alt', 'shift']],
    ['Insert', ['shift']], ['F10', ['shift']], ['ContextMenu', []], ['Apps', []], ['menu', []],
  ])('%s with %j may', (key, modifiers) => {
    expect(keyMayPaste(key, modifiers)).toBe(true);
  });

  it.each([['v', []], ['V', ['shift']], ['c', ['ctrl']], ['Insert', ['ctrl']], ['Enter', []], ['F10', []]])('%s with %j may not', (key, modifiers) => {
    expect(keyMayPaste(key, modifiers)).toBe(false);
  });

  it('counts right and middle clicks and every drag, not a left click or a double click', () => {
    expect(inputMayPaste('WebSessionClick', { button: 'right' })).toBe(true);
    expect(inputMayPaste('WebSessionClick', { button: 'middle' })).toBe(true);
    expect(inputMayPaste('WebSessionMouseDrag', {})).toBe(true);
    expect(inputMayPaste('WebSessionClick', {})).toBe(false);
    expect(inputMayPaste('WebSessionClick', { double_click: true })).toBe(false);
    expect(inputMayPaste('WebSessionType', { text: 'x' })).toBe(false);
  });
});

describe('input that may change the text in a page', () => {
  it('has a decision for every web request, so a new one cannot slip by without one', () => {
    const web = requestTypes().filter((type) => type.startsWith('WebSession'));
    expect(web.length).toBeGreaterThan(20);
    expect(web.filter((type) => !Object.hasOwn(WEB_TEXT_EDITS, type))).toEqual([]);
  });

  it.each([
    ['a', []], ['Z', ['shift']], ['Home', []], ['End', []], ['ArrowRight', []], ['left', []], ['Backspace', []], ['Delete', []],
    ['Tab', []], ['Escape', []], ['Space', []], ['v', ['ctrl']], ['Insert', ['shift']], ['Enter', ['shift']], ['Return', ['meta']],
  ])('%s with %j may', (key, modifiers) => {
    expect(keyMayEditText(key, modifiers)).toBe(true);
  });

  it.each([['Enter', []], ['enter', []], ['Return', []]])('%s with %j may not', (key, modifiers) => {
    expect(keyMayEditText(key, modifiers)).toBe(false);
  });

  it('counts typing, fills, drags, page scripts, keys but Enter, and clicks that are not one plain left click', () => {
    for (const [type, payload] of [
      ['WebSessionType', { text: 'Z' }],
      ['WebSessionFillInput', { selector: '#q', value: 'x' }],
      ['WebSessionMouseDrag', {}],
      ['WebSessionExecuteJs', { code: '1' }],
      ['WebSessionSendKey', { key: 'Home' }],
      ['WebSessionSendKey', {}],
      ['WebSessionClick', { button: 'right' }],
      ['WebSessionClick', { button: 'middle' }],
      ['WebSessionClick', { double_click: true }],
    ] as const) {
      expect(inputMayEditText(type, payload)).toBe(true);
    }
  });

  it('leaves a plain left click, Enter, a click by selector, pointer moves, scrolling, reads and navigation alone', () => {
    for (const [type, payload] of [
      ['WebSessionClick', {}],
      ['WebSessionClick', { button: 'left', double_click: false }],
      ['WebSessionSendKey', { key: 'Enter' }],
      ['WebSessionClickElement', { selector: '#go' }],
      ['WebSessionMouseMove', {}],
      ['WebSessionMouseScroll', {}],
      ['WebSessionScreenshot', {}],
      ['WebSessionGoBack', {}],
      ['TerminalExecute', { command: 'ls' }],
    ] as const) {
      expect(inputMayEditText(type, payload)).toBe(false);
    }
  });
});

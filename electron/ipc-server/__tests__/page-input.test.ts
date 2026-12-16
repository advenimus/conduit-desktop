// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { inputMayCarryOut, keyMayCarryOut } from '../page-input.js';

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

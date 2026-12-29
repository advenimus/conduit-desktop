// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareControls, loadControls } from '../lib/restyle/controls.mjs';
import { comparePictures, isRecordedStop, recordedPictures } from '../lib/restyle/reference.mjs';

const folders = [];
afterEach(() => {
  for (const dir of folders.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A folder of taken pictures: everything the picker area has in the reference, and `more`. */
function taken(...more) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restyle-added-'));
  folders.push(dir);
  for (const name of [...Object.keys(recordedPictures('picker')), ...more]) fs.writeFileSync(path.join(dir, name), 'x');
  return dir;
}

describe('a stop the new design adds', () => {
  it('is new only when the reference has neither its list nor its picture', () => {
    const lists = loadControls('picker');
    expect(isRecordedStop('picker', 'picker', lists)).toBe(true);
    expect(isRecordedStop('picker', 'picker', {})).toBe(true);
    expect(isRecordedStop('picker', 'picker-cards', { 'picker-cards': {} })).toBe(true);
    expect(isRecordedStop('picker', 'picker-cards', lists)).toBe(false);
  });

  it('has its pictures left alone, and no other new picture with them', async () => {
    const dir = taken('light-picker-cards.png', 'dark-picker-cards.png', 'light-picker-more.png');
    expect(await comparePictures(dir, 'picker', dir, { added: ['light-picker-cards.png', 'dark-picker-cards.png'] })).toEqual(['light-picker-more.png: not in the reference']);
  });

  it('does not excuse a recorded picture that was not taken', async () => {
    const dir = taken();
    fs.rmSync(path.join(dir, 'light-picker.png'));
    expect(await comparePictures(dir, 'picker', dir, { added: ['light-picker.png'] })).toEqual(['light-picker.png: not taken']);
  });
});

describe('a planned change', () => {
  const items = (...names) => ({ kind: 'controls', items: names.map((text) => ({ tag: 'button', text })) });
  const change = { screen: ['home', 'home-narrow'], reason: 'a new button', changes: [{ insertBefore: { tag: 'button', text: 'Customize' }, insert: [{ tag: 'button', text: 'Show all' }] }] };

  it('holds for each screen it names', () => {
    for (const screen of change.screen) expect(compareControls(screen, items('Customize'), items('Show all', 'Customize'), [change])).toEqual([]);
  });

  it('holds for no other screen, not even one whose name is part of a named one', () => {
    for (const screen of ['home-scrolled', 'home-narro']) {
      expect(compareControls(screen, items('Customize'), items('Show all', 'Customize'), [change])).toEqual(['unexpected {"tag":"button","text":"Show all"}']);
    }
  });
});

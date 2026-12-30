// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { loadSuites, parseArgs, runScenarios } from '../run.mjs';
import { canonicalText } from '../lib/restyle/canonical.mjs';
import { START, ZONE, clockOffset, minutesAgo } from '../lib/restyle/clock.mjs';
import { CONTROLS_DIR, compareControls, loadChanges, loadControls, menuControls } from '../lib/restyle/controls.mjs';
import { DEFAULT_REFERENCE_DIR, comparePictures, dropOldPictures, pictureDifference, recordedPictures, referenceDir } from '../lib/restyle/reference.mjs';

const folders = [];
const folder = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restyle-test-'));
  folders.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of folders.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const restyle = (await loadSuites()).find((s) => s.id === 'restyle');

describe('the options of the restyle suite', () => {
  it('takes --match or --record, not both', () => {
    expect(parseArgs(['restyle', '--match'])).toMatchObject({ match: true });
    expect(parseArgs(['restyle', '--record'])).toMatchObject({ record: true });
    expect(() => parseArgs(['restyle', '--match', '--record'])).toThrow('use one of them');
  });

  it('looks for the reference in --before, then the environment, then the lasting folder', () => {
    expect(referenceDir({ before: '/a' }, { CONDUIT_RESTYLE_BEFORE: '/b' })).toBe('/a');
    expect(referenceDir({ before: null }, { CONDUIT_RESTYLE_BEFORE: '/b' })).toBe('/b');
    expect(referenceDir({}, {})).toBe(DEFAULT_REFERENCE_DIR);
  });
});

describe('scenarios side by side', () => {
  const reporter = { scenario: async (_suite, _sc, fn) => fn(() => {}), log: () => {}, pending: () => {} };
  const run = { runId: 'r', cloudDir: '/c' };
  const most = async (lanes) => {
    let now = 0;
    let peak = 0;
    const scenario = (id) => ({ id, title: id, run: async () => {
      now += 1;
      peak = Math.max(peak, now);
      await new Promise((r) => setTimeout(r, 5));
      now -= 1;
    } });
    const suite = { id: 's', title: 's', ...(lanes ? { lanes } : {}), scenarios: ['a', 'b', 'c', 'd', 'e'].map(scenario) };
    await runScenarios([suite], { run, env: {}, options: {}, reporter, isAborted: () => false });
    return peak;
  };

  it('runs one at a time unless the suite asks for lanes', async () => {
    expect(await most()).toBe(1);
    expect(await most(2)).toBe(2);
  });
});

describe('text that changes from run to run', () => {
  it.each([
    ['10:24:07 AM', '10:24 AM'],
    ['Today at 10:31 AM', 'Today at 10:24 AM'],
    ['Last synced 4 seconds ago', 'Last synced just now'],
    ['Claude Code · Just now', 'Claude Code · just now'],
    ['2m ago', 'just now'],
    ['http://127.0.0.1:61234/', 'http://127.0.0.1:8080/'],
    ['/tmp/cv-4f4fcc/rset-l/vaults/Acme.conduit', '~/vaults/Acme.conduit'],
    ['verify-20260928-163143-c62375-1@conduit.local', 'alex@acme.example'],
    ['Joined Dec 25, 2026', 'Joined Mar 14, 2028'],
  ])('%s reads %s', (before, after) => expect(canonicalText(before)).toBe(after));

  it.each(['52m ago', '3h ago', '9:50 AM', 'Mar 12, 10:23 AM · 12 min', 'Yesterday', '10.0.10.11:22'])('%s is sample data and stays', (text) => expect(canonicalText(text)).toBe(text));
});

describe('the fixed clock', () => {
  it('starts at 10:24 on a Tuesday in the devices\' time zone', () => {
    expect(new Date(START).toLocaleString('en-US', { timeZone: ZONE, weekday: 'long', hour: 'numeric', minute: '2-digit' })).toBe('Tuesday 10:24 AM');
    expect(START - Date.parse(minutesAgo(5))).toBe(5.5 * 60_000);
  });

  it('says what to do once that day has come', () => {
    expect(clockOffset(START - 1_000)).toBe(1_000);
    expect(() => clockOffset(START)).toThrow('move START');
  });
});

describe('control lists', () => {
  const list = (...labels) => ({ kind: 'controls', items: labels.map((text) => ({ tag: 'button', text })) });

  it('names a lost, a new and a renamed control', () => {
    expect(compareControls('s', list('Save', 'Cancel'), list('Save', 'Cancel'))).toEqual([]);
    expect(compareControls('s', list('Save', 'Cancel'), list('Save'))).toEqual(['missing    {"tag":"button","text":"Cancel"}']);
    expect(compareControls('s', list('Save'), list('Save', 'Undo'))).toEqual(['unexpected {"tag":"button","text":"Undo"}']);
    expect(compareControls('s', list('Save'), list('Keep'))).toHaveLength(2);
  });

  it('expects a change written down for the screen, and fails when it is not there', () => {
    const change = [{ screen: 's', reason: 'Home shows open sessions', changes: [{ insertBefore: { tag: 'button', text: 'Cancel' }, insert: [{ tag: 'button', text: 'Show all' }] }] }];
    expect(compareControls('s', list('Save', 'Cancel'), list('Save', 'Show all', 'Cancel'), change)).toEqual([]);
    expect(compareControls('s', list('Save', 'Cancel'), list('Save', 'Cancel'), change)).toHaveLength(1);
    expect(compareControls('other', list('Save', 'Cancel'), list('Save', 'Show all', 'Cancel'), change)).toHaveLength(1);
  });

  it('keeps menus with their submenus', () => {
    const items = [{ kind: 'item', label: 'Open' }, { kind: 'submenu', label: 'Copy', children: [{ kind: 'item', label: 'Host' }] }];
    expect(menuControls(items)).toEqual({ kind: 'menu', items });
  });
});

describe('pictures', () => {
  const picture = (file, color, dot = null) => sharp({ create: { width: 100, height: 100, channels: 3, background: color } })
    .composite(dot ? [{ input: { create: { width: dot, height: dot, channels: 3, background: 'red' } }, left: 0, top: 0 }] : []).png().toFile(file);

  it('gives the share of pixels that look different', async () => {
    const dir = folder();
    const file = (n) => path.join(dir, `${n}.png`);
    await Promise.all([picture(file('a'), '#ffffff'), picture(file('b'), '#fefefe'), picture(file('c'), '#ffffff', 10), sharp({ create: { width: 50, height: 100, channels: 3, background: '#fff' } }).png().toFile(file('d'))]);
    expect(await pictureDifference(file('a'), file('b'))).toBe(0);
    expect(await pictureDifference(file('a'), file('c'))).toBeCloseTo(0.01);
    expect(await pictureDifference(file('a'), file('d'))).toBe(1);
  });

  it('names a picture that is only on one side', async () => {
    const taken = folder();
    fs.writeFileSync(path.join(taken, 'light-new.png'), 'x');
    const problems = await comparePictures(folder(), 'picker', taken);
    expect(problems).toContain('light-new.png: not in the reference');
    expect(problems).toContain('light-picker.png: not taken');
  });

  it('lets a page scroll further than it did, except when the pictures must match', async () => {
    const taken = folder();
    const pictures = Object.keys(recordedPictures('settings'));
    for (const name of [...pictures, 'light-settings-general-9.png']) fs.writeFileSync(path.join(taken, name), 'x');
    expect(await comparePictures(folder(), 'settings', taken)).toEqual([]);
    expect(await comparePictures(folder(), 'settings', taken, { match: true })).toContain('light-settings-general-9.png: not in the reference');
  });

  it('keeps the pictures of the newest six runs only', () => {
    const dir = folder();
    for (let n = 1; n <= 8; n++) fs.mkdirSync(path.join(dir, `2028010${n}-000000-aaaaaa`, 'restyle'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'builds'));
    dropOldPictures(dir);
    expect(fs.readdirSync(dir).filter((n) => fs.existsSync(path.join(dir, n, 'restyle')))).toEqual([3, 4, 5, 6, 7, 8].map((n) => `2028010${n}-000000-aaaaaa`));
    expect(fs.readdirSync(dir)).toHaveLength(9);
  });

  const eightRuns = () => {
    const dir = folder();
    const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => path.join(dir, `2028010${n}-000000-aaaaaa`));
    for (const run of runs) fs.mkdirSync(path.join(run, 'restyle'), { recursive: true });
    const withPictures = () => runs.flatMap((run, i) => (fs.existsSync(path.join(run, 'restyle')) ? [i + 1] : []));
    return { dir, runs, withPictures };
  };

  it('never drops the pictures of a run that is still going, and does drop those of one that crashed', () => {
    const { dir, runs, withPictures } = eightRuns();
    fs.writeFileSync(path.join(runs[0], 'running.pid'), String(process.pid));
    fs.writeFileSync(path.join(runs[1], 'running.pid'), String(spawnSync(process.execPath, ['-e', '']).pid));
    dropOldPictures(dir);
    expect(withPictures()).toEqual([1, 3, 4, 5, 6, 7, 8]);
  });

  it('does not keep pictures for good when a later program got the number of a crashed run', () => {
    const { dir, runs, withPictures } = eightRuns();
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    fs.writeFileSync(path.join(runs[0], 'running.pid'), String(process.pid));
    fs.utimesSync(path.join(runs[0], 'running.pid'), twoDaysAgo, twoDaysAgo);
    fs.writeFileSync(path.join(runs[1], 'running.pid'), 'not a number');
    dropOldPictures(dir);
    expect(withPictures()).toEqual([3, 4, 5, 6, 7, 8]);
  });
});

describe('the recorded reference', () => {
  const areas = restyle.scenarios.map((s) => s.id);

  it('has the controls and the pictures of every area, and no area that is gone', () => {
    expect(fs.readdirSync(CONTROLS_DIR).sort()).toEqual(areas.map((a) => `${a}.json`).sort());
    for (const area of areas) expect(Object.keys(recordedPictures(area)).length, area).toBeGreaterThan(0);
  });

  it('has each picture in light and in dark', () => {
    for (const area of areas) {
      const names = Object.keys(recordedPictures(area));
      const of = (mode) => names.filter((n) => n.startsWith(`${mode}-`)).map((n) => n.slice(mode.length + 1)).sort();
      expect(of('dark'), area).toEqual(of('light'));
    }
  });

  it('holds only text that reads the same on every run', () => {
    const texts = (items) => items.flatMap((i) => [i.text, i.title, i.aria, i.label, i.placeholder, ...texts(i.children ?? [])]).filter(Boolean);
    for (const area of areas) {
      for (const [name, { items }] of Object.entries(loadControls(area))) {
        for (const text of texts(items)) expect(canonicalText(text), `${area} ${name}`).toBe(text);
      }
    }
  });

  it('gives a reason for every change of the new design, on a screen that exists', () => {
    const screens = new Set(areas.flatMap((a) => Object.keys(loadControls(a))));
    for (const change of loadChanges()) {
      expect(change.reason).toBeTruthy();
      for (const screen of [change.screen].flat()) expect(screens).toContain(screen);
    }
  });
});

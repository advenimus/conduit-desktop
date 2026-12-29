// One area of the app (Home, Settings, Dialogs...) as a scenario: it runs in light and dark at the same
// time, each on its own device, and at every stop takes a picture, reads the controls and checks the
// layout rules. A stop that breaks is reported and the rest of the area still runs.

import fs from 'node:fs';
import path from 'node:path';
import { onProviderStandIns } from '../chat-guard.mjs';
import { captureAppMenu, closeMenus } from '../inventory.mjs';
import { pressKey } from '../ui.mjs';
import { takePicture, takeWindowPicture, windowPage } from './camera.mjs';
import { compareControls, loadChanges, loadControls, menuControls, readControls, saveControls } from './controls.mjs';
import { comparePictures, dropOldPictures, isRecordedStop, recordPictures, referenceDir } from './reference.mjs';
import { checkRules } from './rules.mjs';
import { launchStage } from './stage.mjs';
import { openMenu, previewsDrawn } from './steps.mjs';
import { whileSaved } from './sync-mark.mjs';

export const MODES = Object.freeze(['light', 'dark']);

function createRecord(ctx, area) {
  dropOldPictures(path.dirname(ctx.run.runDir));
  const root = path.join(ctx.run.runDir, 'restyle', area);
  fs.mkdirSync(root, { recursive: true });
  return { root, screens: {}, added: new Set(), problems: [], notes: [] };
}

/** What an area's run() drives: one device in one mode. */
function camera(ctx, area, record, mode, device) {
  const reference = loadControls(area);
  const changes = loadChanges();
  const file = (name) => path.join(record.root, `${mode}-${name}.png`);
  const claim = (name) => {
    if (fs.existsSync(file(name))) throw new Error(`Two pictures of ${area} are named ${name}`);
  };

  /** A stop the new design adds has nothing to compare with until it is recorded. One the reference has may not be marked so. */
  function markAdded(name) {
    if (ctx.options.record) return;
    if (isRecordedStop(area, name, reference)) record.problems.push(`${mode} ${name}: marked as added, but the reference has it`);
    else record.added.add(name);
  }

  function keepControls(name, now) {
    record.screens[name] ??= now;
    if (ctx.options.record || record.added.has(name)) return;
    if (!reference[name]) record.problems.push(`${mode} ${name}: no reference list of controls`);
    else for (const line of compareControls(name, reference[name], now, changes)) record.problems.push(`${mode} ${name}: ${line}`);
  }

  async function keepRules(name, options) {
    for (const r of await checkRules(device, options)) {
      if (r.status === 'fail') record.problems.push(`${mode} ${name}: rule ${r.rule}: ${r.detail}`);
    }
  }

  return {
    ctx,
    mode,
    d: device,
    /** The same area on `other`, its device started again. */
    on: (other) => camera(ctx, area, record, mode, other),
    /**
     * The picture `<mode>-<name>.png`, the controls of `region` (the dialog on top when one is open, else
     * the page in the middle; `false` for none) and the rules. `parts` are the extra windows drawn over it,
     * `pointer` keeps the pointer where the area put it. `controlsOf` lists the controls of another window
     * ('overlay') instead. `added` marks a stop the reference does not have yet.
     */
    async shot(name, { region, parts, pointer, controlsOf = null, webSession = false, added = false } = {}) {
      claim(name);
      if (added) markAdded(name);
      await previewsDrawn(device);
      const { still } = await takePicture(device, file(name), { parts, pointer });
      if (!still) record.notes.push(`${mode} ${name}: the page never came to rest`);
      const dialog = await device.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content]')].some((e) => e.getClientRects().length > 0));
      const about = region ?? (dialog ? 'dialog' : 'content');
      if (controlsOf) keepControls(name, await readControls(device, name, 'window', windowPage(device, controlsOf)));
      else if (about) keepControls(name, await whileSaved(device, () => readControls(device, name, about)));
      await keepRules(name, { webSession });
    },
    /** Opens a popup menu with `open()`, takes its picture and reads its items; `then(items)` runs before it closes. */
    async menu(name, open, { then } = {}) {
      claim(name);
      const items = await openMenu(device, open);
      await takePicture(device, file(name));
      keepControls(name, menuControls(items));
      await then?.(items);
      await closeMenus(device);
    },
    /** The open popup menu again, for example with a submenu out; no list of its own. */
    async menuShot(name) {
      claim(name);
      await takePicture(device, file(name), { pointer: true });
    },
    /** The items of the application menu; it is the system's, so there is no picture. */
    async appMenu(name) {
      keepControls(name, menuControls(await captureAppMenu(device)));
    },
    /** The picture and the controls of a window of its own, such as the login picker. */
    async windowShot(name, role) {
      claim(name);
      await takeWindowPicture(device, role, file(name));
      keepControls(name, await readControls(device, name, 'window', windowPage(device, role)));
    },
    /** A layout check of the area's own. */
    rule(name, ok, detail) {
      if (!ok) record.problems.push(`${mode} ${name}: ${detail}`);
    },
    /** One stop of the area. When it breaks, the rest of the area still runs. */
    async part(name, fn) {
      try {
        await fn();
      } catch (err) {
        record.problems.push(`${mode} ${name}: ${err.message}`);
        ctx.step(`${mode} ${name} broke: ${err.message.split('\n')[0]}`);
        await device.page.screenshot({ path: path.join(ctx.run.shotsDir, `${area}-${mode}-${name.replace(/\W+/g, '-')}-broke.png`) }).catch(() => {});
        await closeMenus(device).catch(() => {});
        for (let i = 0; i < 4; i++) await pressKey(device, 'Escape').catch(() => {});
      }
    },
  };
}

/** The control lists of the added stops, beside their pictures, so they can be read before they are recorded. */
function keepAdded(ctx, record) {
  const names = [...record.added].sort();
  fs.writeFileSync(path.join(record.root, 'added-controls.json'), `${JSON.stringify(Object.fromEntries(names.map((n) => [n, record.screens[n] ?? null])), null, 2)}\n`);
  const line = `added, not compared until recorded: ${names.join(', ')}`;
  record.notes.push(line);
  ctx.step(line);
}

async function finish(ctx, area, record) {
  const dir = referenceDir(ctx.options);
  const taken = fs.readdirSync(record.root).filter((f) => f.endsWith('.png')).length;
  if (ctx.options.record && record.problems.length === 0) {
    saveControls(area, record.screens);
    recordPictures(dir, area, record.root);
    ctx.step(`recorded ${taken} pictures and ${Object.keys(record.screens).length} control lists`);
  } else if (!ctx.options.record) {
    const added = [...record.added].flatMap((name) => MODES.map((mode) => `${mode}-${name}.png`));
    record.problems.push(...(await comparePictures(dir, area, record.root, { match: ctx.options.match === true, added })));
  }
  if (record.added.size > 0) keepAdded(ctx, record);
  const report = path.join(record.root, 'report.txt');
  fs.writeFileSync(report, `${[`restyle/${area}`, '', `PROBLEMS (${record.problems.length})`, ...record.problems, '', `NOTES (${record.notes.length})`, ...record.notes].join('\n')}\n`);
  ctx.step(`${taken} pictures, ${Object.keys(record.screens).length} control lists, ${record.problems.length} problem(s), ${record.notes.length} note(s)`);
  if (record.problems.length > 0) {
    const shown = record.problems.slice(0, 12);
    throw new Error(`${record.problems.length} problem(s):\n     ${shown.join('\n     ')}${record.problems.length > shown.length ? `\n     and ${record.problems.length - shown.length} more` : ''}\n     (${path.relative(process.cwd(), report)})`);
  }
}

/**
 * A scenario of the suite. `run(s)` drives one device; `stage` goes to launchStage, either as options or
 * as a function of ctx and mode whose `given` run() finds as s.given. `device` is the short prefix of its device names.
 */
export function area({ id, title, device, stage = {}, needsBackend = false, run }) {
  return {
    id,
    title,
    needsBackend,
    run: onProviderStandIns(async (ctx) => {
      const record = createRecord(ctx, id);
      await Promise.all(MODES.map(async (mode) => {
        const options = typeof stage === 'function' ? await stage(ctx, mode) : stage;
        const d = await launchStage(ctx, device, mode, options);
        try {
          await run({ ...camera(ctx, id, record, mode, d), given: options.given });
        } catch (err) {
          record.problems.push(`${mode}: the area stopped: ${err.message}`);
          await ctx.shot(d, `${id}-${mode}-stopped`).catch(() => {});
        }
        await ctx.quitDevice(d);
      }));
      await finish(ctx, id, record);
    }),
  };
}

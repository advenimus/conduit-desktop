// The recorded reference: one folder of pictures per area outside the repo, and in the repo a list of
// their names with their SHA-256, so a changed or missing reference picture is noticed.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { stillRunning } from '../run-context.mjs';

const MANIFEST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures', 'restyle', 'pictures.json');
export const DEFAULT_REFERENCE_DIR = path.join(os.homedir(), '.conduit-verify', 'design-before');
/** A pixel counts as different past this much of 255 in any channel, and a picture past this share of them: about 90 pixels of a window, less than one small icon. */
const PIXEL_STEP = 8;
const SAME_SHARE = 0.00002;

/** --before, else CONDUIT_RESTYLE_BEFORE, else ~/.conduit-verify/design-before. */
export function referenceDir(options = {}, env = process.env) {
  return path.resolve(options.before ?? (env.CONDUIT_RESTYLE_BEFORE || DEFAULT_REFERENCE_DIR));
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const loadManifest = () => (fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).areas : {});

/** The recorded picture names of `area`: {'light-home.png': sha}. */
export const recordedPictures = (area) => loadManifest()[area] ?? {};

/** Replaces the reference of `area` with the pictures in `from`. */
export function recordPictures(dir, area, from) {
  const to = path.join(dir, area);
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  const names = fs.readdirSync(from).filter((f) => f.endsWith('.png')).sort();
  for (const name of names) fs.copyFileSync(path.join(from, name), path.join(to, name));
  const areas = { ...loadManifest(), [area]: Object.fromEntries(names.map((n) => [n, sha256(path.join(to, n))])) };
  const sorted = Object.fromEntries(Object.keys(areas).sort().map((a) => [a, areas[a]]));
  fs.writeFileSync(MANIFEST, `${JSON.stringify({ areas: sorted }, null, 2)}\n`);
  return names.length;
}

/** The share of pixels that differ between two pictures, 1 when their sizes differ. */
export async function pictureDifference(a, b) {
  if (fs.readFileSync(a).equals(fs.readFileSync(b))) return 0;
  const raw = (f) => sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const [x, y] = await Promise.all([raw(a), raw(b)]);
  if (x.info.width !== y.info.width || x.info.height !== y.info.height) return 1;
  let differ = 0;
  for (let i = 0; i < x.data.length; i += 4) {
    if (Math.max(Math.abs(x.data[i] - y.data[i]), Math.abs(x.data[i + 1] - y.data[i + 1]), Math.abs(x.data[i + 2] - y.data[i + 2])) > PIXEL_STEP) differ += 1;
  }
  return differ / (x.data.length / 4);
}

/** The further pictures of a screen that scrolls: light-settings-rdp-2.png follows light-settings-rdp.png. */
const FURTHER = /-\d+(?=\.png$)/;

const PICTURE_MODES = ['light', 'dark'];

/** True when the reference already has stop `name` of `area`: its list of controls in `lists`, or a picture of it. */
export const isRecordedStop = (area, name, lists) => Object.hasOwn(lists, name) || PICTURE_MODES.some((mode) => Object.hasOwn(recordedPictures(area), `${mode}-${name}.png`));

/** Problems with the pictures of `area` in `taken` against the reference: names on one side only and, with `match`, pictures that look different. Without `match` a page may get longer or shorter. The pictures named in `added` are of new stops and are left alone. */
export async function comparePictures(dir, area, taken, { match = false, added = [] } = {}) {
  const recorded = recordedPictures(area);
  const names = fs.existsSync(taken) ? fs.readdirSync(taken).filter((f) => f.endsWith('.png')) : [];
  const onBothSides = (n) => names.includes(n) && Object.hasOwn(recorded, n);
  const counts = (n) => match || !FURTHER.test(n) || !onBothSides(n.replace(FURTHER, ''));
  const problems = [
    ...Object.keys(recorded).filter((n) => !names.includes(n) && counts(n)).map((n) => `${n}: not taken`),
    ...names.filter((n) => !Object.hasOwn(recorded, n) && counts(n) && !added.includes(n)).map((n) => `${n}: not in the reference`),
  ];
  if (!match) return problems;
  for (const name of names.filter((n) => Object.hasOwn(recorded, n)).sort()) {
    const reference = path.join(dir, area, name);
    if (!fs.existsSync(reference)) problems.push(`${name}: the reference picture is missing from ${dir}`);
    else if (sha256(reference) !== recorded[name]) problems.push(`${name}: the reference picture changed since it was recorded`);
    else {
      const share = await pictureDifference(reference, path.join(taken, name));
      if (share > SAME_SHARE) problems.push(`${name}: ${(share * 100).toFixed(4)}% of the picture differs`);
    }
  }
  return problems;
}

/** A whole run is about 110 MB of pictures. The newest runs and the ones still going keep theirs; older ones keep only their logs and results. */
const RUNS_WITH_PICTURES = 6;

export function dropOldPictures(verifyDir) {
  const runs = fs.readdirSync(verifyDir).filter((n) => fs.existsSync(path.join(verifyDir, n, 'restyle'))).sort();
  for (const name of runs.slice(0, Math.max(0, runs.length - RUNS_WITH_PICTURES))) {
    if (!stillRunning(path.join(verifyDir, name))) fs.rmSync(path.join(verifyDir, name, 'restyle'), { recursive: true, force: true });
  }
}

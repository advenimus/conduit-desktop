import fs from 'node:fs';
import path from 'node:path';

const DAMAGED_SUFFIX = '.damaged';

/** The values in a file the app saves. Throws when the file is there but cannot be read: its choices are then unknown, not unset. */
export function readSaved(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) return {};
  const saved: unknown = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) throw new Error(`${path.basename(filePath)} does not hold a list of values.`);
  return saved as Record<string, unknown>;
}

/** What a save adds to. A damaged file is copied beside itself first; one that cannot even be copied is left as it is. */
export function readForSave(filePath: string): Record<string, unknown> {
  try {
    return readSaved(filePath);
  } catch (err) {
    const name = path.basename(filePath);
    fs.copyFileSync(filePath, `${filePath}${DAMAGED_SUFFIX}`);
    console.error(`[${path.parse(name).name}] ${name} could not be read. It was kept as ${name}${DAMAGED_SUFFIX}, and a new one starts:`, err);
    return {};
  }
}

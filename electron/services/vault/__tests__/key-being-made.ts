import fs from 'node:fs';
import path from 'node:path';
import type { SnapshotWriter } from '../backup-snapshot.js';

/** Turns of the event loop between the snapshot folder going away and the key being well under way; making it takes far longer. */
const TURNS_INTO_THE_KEY = 5;

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A snapshot of a vault holding `content`, and a wait until its backup has been read and the key is being made. */
export function snapshotOf(content: string): { snapshot: SnapshotWriter; keyBeingMade(): Promise<void> } {
  let written: (dir: string) => void;
  const folder = new Promise<string>((resolve) => {
    written = resolve;
  });
  return {
    snapshot: async (target) => {
      fs.writeFileSync(target, content);
      written(path.dirname(target));
    },
    async keyBeingMade() {
      const dir = await folder;
      while (fs.existsSync(dir)) await nextTurn();
      for (let i = 0; i < TURNS_INTO_THE_KEY; i += 1) await nextTurn();
    },
  };
}

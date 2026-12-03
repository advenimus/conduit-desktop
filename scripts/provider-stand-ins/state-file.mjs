// A stand-in's state file is read by the test or live suite while the stand-in runs, so it is
// replaced whole (write a temporary file, then rename) and a reader never sees half of it.

import fs from 'node:fs';

export function writeStateFile(file, state) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2));
  fs.renameSync(temporary, file);
}

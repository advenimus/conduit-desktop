import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** One temp folder per run, so whatever the tests leave behind goes with it. Its name is short because socket paths are limited. */
export default function setup(): () => void {
  const before = process.env.TMPDIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cv"));
  process.env.TMPDIR = dir;
  return () => {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    fs.rmSync(dir, { recursive: true, force: true });
  };
}

import { execFile } from "node:child_process";
import { createRequire } from "node:module";

const MOST_SAID = 4 * 1024 * 1024;

/** What the folder's own type check says, with none of the app's files or globals around it. One line each; none when it holds. */
export function typeProblems(design) {
  const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  return new Promise((resolve) => {
    execFile(process.execPath, [tsc, "-p", design, "--pretty", "false"], { cwd: design, maxBuffer: MOST_SAID }, (error, stdout, stderr) => {
      resolve(error ? (stdout + stderr || error.message).trim().split("\n") : []);
    });
  });
}

import { parseArgs } from "node:util";

/** Reads what stands after the command. A mistake there ends it with one line, not with a stack. */
export function readOptions(options) {
  try {
    return parseArgs({ allowPositionals: true, options });
  } catch (error) {
    console.error(error.message.split(". To specify")[0]);
    process.exit(2);
  }
}

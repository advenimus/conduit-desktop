import { copyEntryPassword } from "../../../lib/entryLogin";

/** Copies the entry's resolved password (its own or its linked credential's); the main process does the copy. */
export function copyPassword(entryId: string): Promise<void> {
  return copyEntryPassword(entryId);
}

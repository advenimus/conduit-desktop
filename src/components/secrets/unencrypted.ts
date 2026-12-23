import { countPlaintextSecrets } from "../../lib/kb";

const TOKEN_RE = /\[SECRET_\d+\]/g;

/** Plain-text secrets in text the window shows: ones being typed, and the tokens the main process shows for ones it keeps. */
export function countUnencryptedSecrets(text: string | null | undefined): number {
  return countPlaintextSecrets(text ?? null) + (text?.match(TOKEN_RE)?.length ?? 0);
}

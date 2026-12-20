import { invoke } from "./electron";

/**
 * Copies a secret the window already shows (a generated password or key, a recovery passphrase).
 * The main process marks it concealed for clipboard history tools and clears it later if it is still
 * there. Rejects when the copy fails.
 */
export function copySecret(text: string): Promise<void> {
  return invoke("secret_copy", { text });
}

/**
 * Entry types whose login only the main process uses: it reads the address and login from the vault
 * to open them, and copies or types the password itself. The window never receives the password or key.
 */
export function loginStaysInMain(entryType: string): boolean {
  return entryType === "ssh" || entryType === "rdp";
}

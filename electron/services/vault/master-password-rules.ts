/** The rule for a master password that is being set. Opening an existing vault never checks it. */

export const MIN_MASTER_PASSWORD_LENGTH = 8;

export function masterPasswordTooShortMessage(): string {
  return `Master password must be at least ${MIN_MASTER_PASSWORD_LENGTH} characters`;
}

export function isAcceptableNewMasterPassword(password: string): boolean {
  return password.length >= MIN_MASTER_PASSWORD_LENGTH;
}

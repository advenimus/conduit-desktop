import { useEffect, type RefObject } from "react";

/**
 * What the main process says for a wrong password; every other failure is not about the field. Copies of the
 * texts in electron/: open-errors.ts (unlock), vault-trust-rules.ts and auto-unlock-enable.ts (asked again),
 * and the master password change.
 */
export const WRONG_PASSWORD = {
  unlock: "Invalid master password",
  again: "That password didn't work.",
  change: "Current password is incorrect",
} as const;

/** Gives the password field the keyboard back once it says that its password was wrong. */
export function useFocusOnWrongPassword(field: RefObject<HTMLInputElement | null>, wrong: boolean): void {
  useEffect(() => {
    if (wrong) field.current?.focus();
  }, [field, wrong]);
}

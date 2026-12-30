import type { CredentialMeta } from "../../types/credential";
import type { ChipEntry } from "../entries/EntryTypeChip";

/** The drawing and color a person set on a login; the main process has already checked their form. */
export interface LoginAppearance {
  readonly icon?: string | null;
  readonly color?: string | null;
}

/** A login as `credential_list` gives it. */
export type ListedLogin = CredentialMeta & LoginAppearance;

/** A login in the picker, with the open vault it is stored in. */
export interface PickerCredential extends ListedLogin {
  readonly vaultId: string;
  readonly vaultName: string;
}

/** What a login's chip is drawn from, as the sidebar draws the entry. */
export function loginChip(login: Pick<CredentialMeta, "credential_type"> & LoginAppearance): ChipEntry {
  return { entry_type: "credential", credential_type: login.credential_type, icon: login.icon ?? null, color: login.color ?? null };
}

/** Shorter words always fit beside a vault's name in this small window, so they are never cut and need no tooltip. */
const ALWAYS_FITS = 20;

export function tipIfLong(words: string): string | undefined {
  return words.length > ALWAYS_FITS ? words : undefined;
}

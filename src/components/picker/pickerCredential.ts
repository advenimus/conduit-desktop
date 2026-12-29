import type { CredentialMeta } from "../../types/credential";
import type { ChipEntry } from "../entries/EntryTypeChip";

/** A login in the picker, with the open vault it is stored in. */
export interface PickerCredential extends CredentialMeta {
  readonly vaultId: string;
  readonly vaultName: string;
}

/** What a login's chip is drawn from. The picker's list does not carry an icon or a color a person set on the entry. */
export function loginChip(login: Pick<CredentialMeta, "credential_type">): ChipEntry {
  return { entry_type: "credential", credential_type: login.credential_type, icon: null, color: null };
}

/** Shorter words always fit beside a vault's name in this small window, so they are never cut and need no tooltip. */
const ALWAYS_FITS = 20;

export function tipIfLong(words: string): string | undefined {
  return words.length > ALWAYS_FITS ? words : undefined;
}

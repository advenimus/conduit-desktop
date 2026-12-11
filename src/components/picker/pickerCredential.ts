import type { CredentialMeta } from "../../types/credential";

/** A login in the picker, with the open vault it is stored in. */
export interface PickerCredential extends CredentialMeta {
  readonly vaultId: string;
  readonly vaultName: string;
}

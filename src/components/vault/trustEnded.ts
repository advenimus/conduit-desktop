import type { TrustedVault } from "../../stores/trustStore";
import { vaultFileName } from "../vault-panel/panel-vaults";

/** Mirrors electron/ipc/vault-trust.ts. */
export const VAULT_TRUST_ENDED_EVENT = "vault-trust:ended";

export type TrustEndCause = "sign-out" | "password-change" | "lost-rights" | "unused";

export interface TrustEndedNotice {
  readonly cause: TrustEndCause;
  readonly vaults: readonly Pick<TrustedVault, "vaultId" | "kind" | "path">[];
}

const CAUSES: ReadonlySet<string> = new Set<TrustEndCause>(["sign-out", "password-change", "lost-rights", "unused"]);

export function isTrustEndedNotice(value: unknown): value is TrustEndedNotice {
  const v = value as { cause?: unknown; vaults?: unknown } | null;
  return typeof v === "object" && v !== null && typeof v.cause === "string" && CAUSES.has(v.cause) && Array.isArray(v.vaults);
}

/** Why trust ended, in words, for the notice under the vault's name. */
export function trustEndedReason(cause: TrustEndCause): string {
  switch (cause) {
    case "unused":
      return "No agent used it for 30 days.";
    case "password-change":
      return "Its master password changed.";
    case "lost-rights":
      return "Your team no longer allows agents to be trusted with it.";
    case "sign-out":
      return "A different Conduit account is signed in.";
  }
}

/** A trusted vault's name: the open vault's, else its file's, else its team vault's. */
export function trustedVaultName(
  record: Pick<TrustedVault, "vaultId" | "kind" | "path">,
  open: readonly { readonly id: string; readonly displayName?: string | null; readonly name: string | null }[],
  teamVaults: readonly { readonly id: string; readonly name: string }[],
): string {
  const held = open.find((v) => v.id === record.vaultId);
  if (held?.displayName) return held.displayName;
  if (record.kind === "personal") return record.path ? vaultFileName(record.path) : "A personal vault";
  return held?.name || teamVaults.find((t) => t.id === record.vaultId)?.name || "A team vault";
}

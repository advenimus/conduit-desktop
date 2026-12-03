import { create } from "zustand";
import { invoke } from "../lib/electron";

/** Mirrors electron/ipc/vault-trust.ts. */
export const VAULT_TRUST_CHANGED_EVENT = "vault-trust:changed";

/** A vault trusted on this computer (mirrors TrustRecord in electron/ipc/vault-trust-rules.ts). */
export interface TrustedVault {
  readonly vaultId: string;
  readonly kind: "personal" | "team";
  readonly path: string | null;
  readonly grantedAt: number;
  /** The account signed in when trust was granted; null in local mode. */
  readonly accountId: string | null;
  /** The last agent use recorded; null before the first. */
  readonly usedAt: number | null;
}

export interface TrustQuestion {
  readonly vaultId: string;
  readonly name: string;
}

interface TrustState {
  trusted: readonly TrustedVault[];
  /** The vault the grant dialog is asking about. */
  asking: TrustQuestion | null;
  refresh: () => Promise<void>;
  /** Throws the main process's message when the password is wrong or the vault cannot be trusted. */
  grant: (vaultId: string, password: string) => Promise<void>;
  remove: (vaultId: string) => Promise<void>;
  ask: (question: TrustQuestion) => void;
  stopAsking: () => void;
}

function listOf(value: unknown): readonly TrustedVault[] | null {
  return Array.isArray(value) ? (value as TrustedVault[]) : null;
}

export const useTrustStore = create<TrustState>((set) => ({
  trusted: [],
  asking: null,
  refresh: async () => {
    const list = listOf(await invoke<unknown>("vault_trust_list"));
    if (list) set({ trusted: list });
  },
  grant: async (vaultId, password) => {
    const list = listOf(await invoke<unknown>("vault_trust_grant", { vaultId, password }));
    if (list) set({ trusted: list });
  },
  remove: async (vaultId) => {
    const list = listOf(await invoke<unknown>("vault_trust_remove", { vaultId }));
    if (list) set({ trusted: list });
  },
  ask: (question) => set({ asking: question }),
  stopAsking: () => set({ asking: null }),
}));

export function watchTrust(): () => void {
  return window.electron.on(VAULT_TRUST_CHANGED_EVENT, (payload: unknown) => {
    const list = listOf(payload);
    if (list) useTrustStore.setState({ trusted: list });
  });
}

type TrustLookup = { readonly vaultId: string | null; readonly path: string | null; readonly teamVaultId: string | null };

/** An open vault matches by its id; a locked one by its file, or a team vault by its id. */
export function trustRecordOf(trusted: readonly TrustedVault[], vault: TrustLookup): TrustedVault | null {
  const found =
    vault.vaultId !== null
      ? trusted.find((t) => t.vaultId === vault.vaultId)
      : vault.teamVaultId !== null
        ? trusted.find((t) => t.kind === "team" && t.vaultId === vault.teamVaultId)
        : trusted.find((t) => t.kind === "personal" && vault.path !== null && t.path === vault.path);
  return found ?? null;
}

export function trustedVault(trusted: readonly TrustedVault[], vault: TrustLookup): boolean {
  return trustRecordOf(trusted, vault) !== null;
}

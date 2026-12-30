import { create } from "zustand";
import { showAgentRulesNote } from "../lib/agentRulesNote";
import { invoke } from "../lib/electron";

/** Mirrors electron/ipc/vault-trust.ts. */
export const VAULT_TRUST_CHANGED_EVENT = "vault-trust:changed";
/** Mirrors electron/ipc/team-trust-ipc.ts. */
export const TEAM_TRUST_CHANGED_EVENT = "team-trust:changed";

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
  /** A team vault has no master password: its team admin's allow stands in for it. */
  readonly kind: "personal" | "team";
}

interface TrustState {
  trusted: readonly TrustedVault[];
  /** The team vaults whose team admin allows agent trust, as main last read it. */
  teamAllowed: readonly string[];
  /** The vault the grant dialog is asking about. */
  asking: TrustQuestion | null;
  refresh: () => Promise<void>;
  refreshTeam: () => Promise<void>;
  /** Throws the main process's message when the password is wrong or the vault cannot be trusted. */
  grant: (vaultId: string, password?: string) => Promise<void>;
  remove: (vaultId: string) => Promise<void>;
  ask: (question: TrustQuestion) => void;
  stopAsking: () => void;
}

function listOf(value: unknown): readonly TrustedVault[] | null {
  return Array.isArray(value) ? (value as TrustedVault[]) : null;
}

function idsOf(value: unknown): readonly string[] | null {
  return Array.isArray(value) && value.every((v) => typeof v === "string") ? (value as string[]) : null;
}

export const useTrustStore = create<TrustState>((set) => ({
  trusted: [],
  teamAllowed: [],
  asking: null,
  refresh: async () => {
    const list = listOf(await invoke<unknown>("vault_trust_list"));
    if (list) set({ trusted: list });
  },
  refreshTeam: async () => {
    const ids = idsOf(await invoke<unknown>("team_trust_allowed_vaults"));
    if (ids) set({ teamAllowed: ids });
  },
  grant: async (vaultId, password) => {
    const list = listOf(await invoke<unknown>("vault_trust_grant", password === undefined ? { vaultId } : { vaultId, password }));
    if (list) set({ trusted: list });
    await showAgentRulesNote();
  },
  remove: async (vaultId) => {
    const list = listOf(await invoke<unknown>("vault_trust_remove", { vaultId }));
    if (list) set({ trusted: list });
    await showAgentRulesNote();
  },
  ask: (question) => set({ asking: question }),
  stopAsking: () => set({ asking: null }),
}));

export function watchTrust(): () => void {
  const stops = [
    window.electron.on(VAULT_TRUST_CHANGED_EVENT, (payload: unknown) => {
      const list = listOf(payload);
      if (list) useTrustStore.setState({ trusted: list });
    }),
    window.electron.on(TEAM_TRUST_CHANGED_EVENT, (payload: unknown) => {
      const ids = idsOf(payload);
      if (ids) useTrustStore.setState({ teamAllowed: ids });
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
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

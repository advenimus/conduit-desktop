/** Teammates' identity keys as the main process sees them, for the vault's Members. */

import { useCallback, useEffect, useState } from "react";
import { invoke } from "../../lib/electron";

export type IdentityKeyState = "trusted" | "new" | "changed" | "several" | "none";

export interface IdentityKeyStatus {
  userId: string;
  state: IdentityKeyState;
  fingerprint: string | null;
}

export interface WaitingAdmin {
  user_id: string;
  name: string;
}

export const TEAM_IDENTITY_NOTICE_EVENT = "team-identity:notice";

export type IdentityNotice =
  | { kind: "refused"; message: string }
  | { kind: "admins-waiting"; teamVaultId: string; vaultName: string | null; names: string[] };

export function isIdentityNotice(value: unknown): value is IdentityNotice {
  const v = value as Partial<IdentityNotice> | null;
  if (v === null || typeof v !== "object") return false;
  if (v.kind === "refused") return typeof (v as { message?: unknown }).message === "string";
  return v.kind === "admins-waiting" && Array.isArray((v as { names?: unknown }).names);
}

/** Why a person can't be given the vault key yet, or null when their key can be used. */
export function keyBlocker(status: IdentityKeyStatus | undefined, name: string): string | null {
  if (!status) return null;
  switch (status.state) {
    case "none":
      return `${name} hasn't set up team access yet.`;
    case "several":
      return `${name} has more than one identity key. Ask them to set up team access again.`;
    case "changed":
      return `${name}'s identity key changed. Compare the new safety number with them and trust it first.`;
    default:
      return null;
  }
}

/** Key statuses for `userIds`, and the team admins who wait to join the vault (admins only). */
export function useIdentityKeys(userIds: readonly string[], teamVaultId: string, withWaiting: boolean) {
  const [statuses, setStatuses] = useState<Map<string, IdentityKeyStatus>>(new Map());
  const [waiting, setWaiting] = useState<WaitingAdmin[]>([]);
  const key = userIds.join(",");

  const reload = useCallback(async () => {
    try {
      const list = await invoke<IdentityKeyStatus[]>("team_identity_key_statuses", { userIds: key === "" ? [] : key.split(",") });
      setStatuses(new Map((list ?? []).map((s) => [s.userId, s])));
    } catch (err) {
      console.warn("Could not read teammates' safety numbers:", err);
    }
    if (!withWaiting) return;
    try {
      setWaiting((await invoke<WaitingAdmin[]>("team_vault_waiting_admins", { teamVaultId })) ?? []);
    } catch (err) {
      console.warn("Could not read the team admins waiting to join:", err);
    }
  }, [key, teamVaultId, withWaiting]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { statuses, waiting, reload };
}

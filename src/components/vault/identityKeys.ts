/** Teammates' identity keys as the main process sees them, for the vault's Members. */

import { useCallback, useEffect, useState } from "react";
import { invoke } from "../../lib/electron";

/** `renamed`: the trusted key, but it was compared under another name or email, or saved without one. */
export type IdentityKeyState = "trusted" | "renamed" | "new" | "changed" | "none";

/** A person as the app names them. Someone without a display name has the email as the name. */
export interface Person {
  name: string;
  email: string;
}

export interface ListedPerson extends Person {
  userId: string;
}

export interface IdentityKeyStatus {
  userId: string;
  state: IdentityKeyState;
  fingerprint: string | null;
  /** Who the trusted key was compared with, as saved then. */
  compared: Person | null;
}

export interface WaitingAdmin {
  user_id: string;
  name: string;
  email: string;
}

export function personOf(member: { user_id: string; user_display_name?: string | null; user_email?: string | null }): ListedPerson {
  const email = member.user_email || "";
  return { userId: member.user_id, name: member.user_display_name || email, email };
}

/** Name and email on one line; people choose their display name themselves. */
export function fullName({ name, email }: Person): string {
  return email && email !== name ? `${name} (${email})` : name || "Unknown";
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
    case "changed":
      return `${name}'s identity key changed. Compare the new safety number with them and trust it first.`;
    case "renamed":
      return status.compared
        ? `${name}'s name or email changed since you compared safety numbers. Compare them again first.`
        : `Compare ${name}'s safety number once more first.`;
    default:
      return null;
  }
}

/** Reads the key status of each person, for the name and email shown for them. */
export async function readIdentityKeys(people: readonly ListedPerson[]): Promise<Map<string, IdentityKeyStatus>> {
  const list = await invoke<IdentityKeyStatus[]>("team_identity_key_statuses", { people });
  return new Map((list ?? []).map((s) => [s.userId, s]));
}

/** Key statuses for `people`, and the team admins who wait to join the vault (admins only). */
export function useIdentityKeys(people: readonly ListedPerson[], teamVaultId: string, withWaiting: boolean) {
  const [statuses, setStatuses] = useState<Map<string, IdentityKeyStatus>>(new Map());
  const [waiting, setWaiting] = useState<WaitingAdmin[]>([]);
  const key = JSON.stringify(people);

  const reload = useCallback(async () => {
    try {
      setStatuses(await readIdentityKeys(JSON.parse(key) as ListedPerson[]));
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

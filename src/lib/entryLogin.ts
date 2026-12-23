/**
 * Copying and typing an entry's login and saved secrets. The main process reads them from the
 * vault and copies or types them itself; the window only learns whether there is one.
 */

import { errorText } from "./errorText";
import { vaultInvoke } from "./vaultInvoke";
import { toast } from "../components/common/Toast";
import { getTypeableActiveSession } from "../utils/autotype";
import type { ResolvedCredential } from "../types/entry";

export type LoginFields = "username" | "password" | "username_tab_password";

const SESSION_DELAY_MS = 2000;
const GLOBAL_DELAY_MS = 3000;

const TYPED: Record<LoginFields, [success: string, failure: string]> = {
  username: ["Username typed", "Failed to type username"],
  password: ["Password typed", "Failed to type password"],
  username_tab_password: ["Credentials typed", "Failed to type credentials"],
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Runs a copy done by the main process; it answers whether there was a value. True when copied. */
export async function copyInMain(channel: string, args: Record<string, unknown>, label: string, vaultId?: string | null): Promise<boolean> {
  try {
    const copied = await vaultInvoke<boolean>(channel, args, vaultId);
    if (copied) toast.success(`${label} copied`);
    else toast.error(`No ${label.toLowerCase()} available`);
    return copied;
  } catch (err) {
    toast.error(errorText(err, `Couldn't copy the ${label.toLowerCase()}`));
    return false;
  }
}

export async function copyEntryPassword(entryId: string, vaultId?: string | null): Promise<void> {
  await copyInMain("entry_copy_password", { id: entryId }, "Password", vaultId);
}

export type EntrySecretField = "password" | "private_key" | "totp";

const FIELD_LABELS: Record<EntrySecretField, string> = { password: "Password", private_key: "Private key", totp: "One-time password" };

/** Copies an entry's own saved password, key or current one-time password. */
export async function copyEntrySecret(entryId: string, field: EntrySecretField, vaultId?: string | null): Promise<void> {
  await copyInMain("entry_copy_field", { id: entryId, field }, FIELD_LABELS[field], vaultId);
}

/** Which part of the login is missing for what the user asked to type, if any. */
function missingPart(login: ResolvedCredential | null, fields: LoginFields): string | null {
  if (fields !== "password" && !login?.username) return "No username available";
  if (fields !== "username" && !login?.has_password) return "No password available";
  return null;
}

/** Waits for the user to put the cursor where the text goes, then names the session to type into (none: the focused app). */
async function typingTarget(): Promise<{ sessionId?: string; sessionType?: string }> {
  const inSession = getTypeableActiveSession() !== null;
  toast.info(inSession ? "Typing in 2s, click the target field now" : "Typing in 3s, switch to the target app now");
  await delay(inSession ? SESSION_DELAY_MS : GLOBAL_DELAY_MS);
  const session = inSession ? getTypeableActiveSession() : null;
  if (inSession && !session) throw new Error("Session closed during auto-type delay");
  return session ? { sessionId: session.id, sessionType: session.type } : {};
}

export async function typeEntryLogin(entryId: string, fields: LoginFields, vaultId?: string | null): Promise<void> {
  const [success, failure] = TYPED[fields];
  try {
    const login = await vaultInvoke<ResolvedCredential | null>("entry_resolve_credential", { id: entryId }, vaultId);
    const missing = missingPart(login, fields);
    if (missing) {
      toast.error(missing);
      return;
    }
    const target = await typingTarget();
    await vaultInvoke("entry_type_login", { id: entryId, fields, ...target }, vaultId);
    toast.success(success);
  } catch (err) {
    toast.error(errorText(err, failure));
  }
}

/** A secret chip in notes or an article: {kind, id, field, pending}. */
export interface SecretRef {
  kind: "secret" | "cred";
  id: string;
  field: "username" | "password" | "totp" | null;
  pending: boolean;
}

export async function copySecretRef(ref: SecretRef, name: string): Promise<void> {
  await copyInMain("secret_ref_copy", { ref }, name);
}

export async function typeSecretRef(ref: SecretRef, name: string): Promise<void> {
  try {
    const target = await typingTarget();
    await vaultInvoke("secret_ref_type", { ref, ...target });
    toast.success(`${name} typed`);
  } catch (err) {
    toast.error(errorText(err, "Couldn't type the secret"));
  }
}

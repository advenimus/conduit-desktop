/**
 * Copying and typing an entry's login. The main process reads the password from the vault and
 * copies or types it itself; the window only learns whether there is one.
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

export async function copyEntryPassword(entryId: string, vaultId?: string | null): Promise<void> {
  try {
    const copied = await vaultInvoke<boolean>("entry_copy_password", { id: entryId }, vaultId);
    if (copied) toast.success("Password copied");
    else toast.error("No password available");
  } catch (err) {
    toast.error(errorText(err, "Couldn't copy the password"));
  }
}

/** Which part of the login is missing for what the user asked to type, if any. */
function missingPart(login: ResolvedCredential | null, fields: LoginFields): string | null {
  if (fields !== "password" && !login?.username) return "No username available";
  if (fields !== "username" && !(login?.has_password ?? login?.password)) return "No password available";
  return null;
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
    const inSession = getTypeableActiveSession() !== null;
    toast.info(inSession ? "Typing in 2s, click the target field now" : "Typing in 3s, switch to the target app now");
    await delay(inSession ? SESSION_DELAY_MS : GLOBAL_DELAY_MS);
    const session = inSession ? getTypeableActiveSession() : null;
    if (inSession && !session) throw new Error("Session closed during auto-type delay");
    const target = session ? { sessionId: session.id, sessionType: session.type } : {};
    await vaultInvoke("entry_type_login", { id: entryId, fields, ...target }, vaultId);
    toast.success(success);
  } catch (err) {
    toast.error(errorText(err, failure));
  }
}

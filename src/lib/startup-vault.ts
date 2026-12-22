/**
 * The renderer part of the startup sequence (docs/AUTO_UNLOCK.md 4.2): runs once sign-in has
 * settled, asks main for the plan (main owns the one-shot) and opens nothing, the last or
 * chosen team vault, the unlock prompt, or the "Opening..." screen of an automatic unlock with
 * its fallbacks; several startup vaults follow startup-several.ts. A module flag stops a second
 * run inside one mount; main is the real guard.
 */

import { invoke } from "./electron";
import { errorText } from "./errorText";
import { toast } from "../components/common/Toast";
import { useAuthStore } from "../stores/authStore";
import { useEntryStore } from "../stores/entryStore";
import { useSyncStore } from "../stores/syncStore";
import { useTeamStore } from "../stores/teamStore";
import { useVaultStore } from "../stores/vaultStore";
import { classifyUnlockError } from "../stores/vault-unlock-errors";
import { unlockSucceeded } from "../stores/vault-sync-hooks";
import { startupVaultsOf, useStartupVaultStore, type AutoUnlockOutcome, type StartupChoice, type StartupFallback } from "../stores/startupVaultStore";
import { toastAccountChanged, toastAutoUnlockOff, toastSkipped, toastStartupCleared, vaultFileName, vaultName } from "./startup-vault-copy";
import { followSeveral, type AutoResult, type PersonalStep, type SeveralPlan, type StepRunner } from "./startup-several";
import { useStartUnlockStore, type StartUnlockVault } from "../stores/startUnlockStore";

export { startupPromptClosed } from "./startup-several";

export type StartupPlan =
  | { readonly kind: "none" }
  | { readonly kind: "hub"; readonly skipped?: { readonly name: string | null }; readonly missing?: { readonly fileName: string; readonly path: string } }
  | { readonly kind: "automatic" }
  | { readonly kind: "team"; readonly teamVaultId: string }
  | { readonly kind: "personal"; readonly path: string; readonly name: string; readonly auto: boolean; readonly vaultId?: string | null }
  | SeveralPlan;

interface StartupSettings {
  readonly onboarding_completed?: boolean;
  readonly last_vault_type?: string | null;
  readonly last_team_vault_id?: string | null;
}

let running = false;
let cancelOpening: (() => void) | null = null;
/** The trusted vaults of this start: the start unlock prompt asks for them, so no unlock dialog of their own does. */
let startUnlockPaths: ReadonlySet<string> = new Set();

function promptUnlock(): void {
  document.dispatchEvent(new CustomEvent("conduit:unlock-vault"));
}

async function stopOpeningAtStartup(name: string): Promise<void> {
  try {
    const { forgot } = await useStartupVaultStore.getState().setStartup({ kind: "hub" });
    toastStartupCleared(name, forgot);
  } catch (err) {
    toast.error("Couldn't change the startup vault", errorText(err, "Try again in Settings > General."));
  }
}

export async function turnOffAutoUnlock(name: string, vaultPath: string): Promise<void> {
  try {
    await useStartupVaultStore.getState().disable(vaultPath);
    toastAutoUnlockOff(name);
  } catch (err) {
    toast.error("Couldn't turn off automatic unlock", errorText(err, "Try again in Settings > Security."));
  }
}

function toastMissing(fileName: string, name: string): void {
  toast.warning(`Couldn't find ${fileName}`, {
    message: "It may have been moved or renamed. Conduit started with no vault open.",
    duration: 10_000,
    actions: [
      { label: "Open vault file...", onClick: () => document.dispatchEvent(new CustomEvent("conduit:open-vault")) },
      { label: "Stop opening at startup", onClick: () => void stopOpeningAtStartup(name) },
    ],
  });
}

/** Cancel on a fallback dialog of an automatic attempt: no vault opens, and a way to stop it for good. */
export function toastStartupOpenCancelled(name: string, kind: StartupFallback["kind"], vaultId?: string): void {
  void invoke("vault_startup_done", vaultId ? { vaultId } : undefined).catch((err) => console.warn("[startup-vault] could not report the startup done", err));
  toast.info(`${name} didn't open`, {
    // A stale saved password was already forgotten, so the next start asks instead of trying again.
    message: kind === "stale" ? "Automatic unlock is off. Conduit will ask for the master password at the next start." : "It will try again at the next start.",
    actions: [{ label: "Stop opening at startup", onClick: () => void stopOpeningAtStartup(name) }],
  });
}

/** "Skip" on the opening screen: Conduit starts with no vault open. */
export function skipStartupVault(): void {
  cancelOpening?.();
}

async function finishUnlocked(): Promise<void> {
  const vault = useVaultStore.getState();
  await vault.checkVaultStatus();
  useEntryStore.getState().loadAll();
}

/** One automatic open, on the "Opening..." screen; "Skip" cancels it. */
async function tryAutomatically(path: string, name: string, vaultId?: string): Promise<AutoResult> {
  const startup = useStartupVaultStore.getState();
  let cancelled = false;
  cancelOpening = () => {
    cancelled = true;
    startup.setOpening(null);
    toastSkipped(name);
    void invoke("vault_startup_cancel", vaultId ? { vaultId } : {}).catch((err) => console.warn("[startup-vault] could not report the startup cancelled", err));
  };
  startup.setOpening({ text: `Opening ${name}...`, cancellable: true });
  try {
    const res = await invoke<AutoUnlockOutcome>("vault_auto_unlock", vaultId ? { vaultId } : {});
    if (cancelled) return { kind: "cancelled" };
    if (!res.ok) return { kind: "fallback", fallback: res.fallback };
    unlockSucceeded((partial) => useVaultStore.setState(partial));
    await finishUnlocked();
    void startup.refresh();
    toast.info(`${name} unlocked automatically`, { actions: [{ label: "Turn off", onClick: () => void turnOffAutoUnlock(name, path) }] });
    return { kind: "opened" };
  } catch (error) {
    return cancelled ? { kind: "cancelled" } : { kind: "error", error };
  } finally {
    cancelOpening = null;
    if (!cancelled) startup.setOpening(null);
  }
}

/**
 * The unlock prompt for a vault whose automatic open did not succeed, with its note. `select`
 * chooses the vault first: in a start with several vaults another one may be selected by now.
 * False when there is nothing to ask (the file is gone).
 */
async function askAfterAutomatic(path: string, name: string, result: AutoResult, opts: { readonly vaultId?: string; readonly select: boolean }): Promise<boolean> {
  const vault = useVaultStore.getState();
  const startup = useStartupVaultStore.getState();
  const id = opts.vaultId === undefined ? {} : { vaultId: opts.vaultId };
  if (result.kind === "fallback" && result.fallback === "missing-file") {
    toastMissing(vaultFileName(path), name);
    return false;
  }
  if (opts.select || (result.kind === "fallback" && result.fallback === "not-allowed")) await vault.openVault(path);
  else await vault.checkVaultStatus();
  if (result.kind === "error") {
    const { payload, message } = classifyUnlockError(result.error, "Conduit couldn't open the vault.");
    useSyncStore.getState().setOpenError(payload);
    useVaultStore.setState({ error: message });
    startup.setFallback({ kind: "saved", name, ...id });
  } else if (result.kind === "fallback" && result.fallback === "account") toastAccountChanged();
  else if (result.kind === "fallback" && (result.fallback === "stale" || result.fallback === "unreadable")) startup.setFallback({ kind: result.fallback, name, ...id });
  promptUnlock();
  return true;
}

async function openAutomatically(path: string, name: string, vaultId: string | undefined): Promise<void> {
  const result = await tryAutomatically(path, name, vaultId);
  if (result.kind === "opened" || result.kind === "cancelled") return;
  await askAfterAutomatic(path, name, result, { vaultId, select: false });
}

async function askForPassword(step: PersonalStep): Promise<boolean> {
  if (startUnlockPaths.has(step.path)) return false;
  await useVaultStore.getState().openVault(step.path);
  promptUnlock();
  return true;
}

const severalRunner: StepRunner = {
  tryAutomatically: (step) => tryAutomatically(step.path, step.name, step.vaultId ?? undefined),
  connectTeam: (teamVaultId) => connectChosenTeamVault(teamVaultId),
  askFor: (step, result) => (result === null ? askForPassword(step) : askAfterAutomatic(step.path, step.name, result, { vaultId: step.vaultId ?? undefined, select: true })),
  toastMissing: (missing) => toastMissing(missing.fileName, vaultName(missing.path)),
};

/** Whether this device can open a team vault now; "failed" when the check itself failed (logged). */
async function teamReady(): Promise<"ready" | "not_ready" | "failed"> {
  if (useAuthStore.getState().authMode !== "authenticated") return "not_ready";
  try {
    return (await invoke<boolean>("identity_key_exists")) ? "ready" : "not_ready";
  } catch (err) {
    console.warn("[startup-vault] could not check this device's team key", err);
    return "failed";
  }
}

/** Someone who left the team may have used one of its vaults last; that is no error to show at every start. */
async function stillInTeamVault(teamVaultId: string): Promise<boolean | "failed"> {
  if (useAuthStore.getState().isTeamMember) return true;
  await useTeamStore.getState().loadTeamVaults();
  const { teamVaults, teamVaultsFailed } = useTeamStore.getState();
  return teamVaultsFailed ? "failed" : teamVaults.some((v) => v.id === teamVaultId);
}

/** Today's rule: reconnect to the last team vault used, with the full-screen spinner. */
async function connectLastTeamVault(settings: StartupSettings): Promise<void> {
  const vault = useVaultStore.getState();
  if (settings.last_vault_type !== "team" || !settings.last_team_vault_id) return;
  const ready = await teamReady();
  const isIn = ready === "ready" && (await stillInTeamVault(settings.last_team_vault_id));
  if (ready === "failed" || isIn === "failed") vault.setAutoConnectError("Conduit couldn't reconnect to your team vault.");
  if (isIn !== true) return;
  vault.setAutoConnectInProgress(true);
  try {
    await vault.openTeamVault(settings.last_team_vault_id);
    useEntryStore.getState().loadAll();
    vault.setAutoConnectInProgress(false);
  } catch (err) {
    vault.setAutoConnectInProgress(false);
    vault.setAutoConnectError(errorText(err, "Failed to auto-connect to team vault"));
  }
}

/** A team vault chosen in Settings: the same connect, with "Skip" on the opening screen. */
export async function connectChosenTeamVault(teamVaultId: string): Promise<"opened" | "failed" | "cancelled"> {
  const vault = useVaultStore.getState();
  const startup = useStartupVaultStore.getState();
  if ((await teamReady()) !== "ready") {
    vault.setAutoConnectError(
      useAuthStore.getState().authMode === "cached"
        ? "You're offline, so Conduit couldn't open the team vault chosen for startup."
        : "Conduit couldn't open the team vault chosen for startup.",
    );
    return "failed";
  }
  let cancelled = false;
  cancelOpening = () => {
    cancelled = true;
    startup.setOpening(null);
    toastSkipped(useTeamStore.getState().teamVaults.find((t) => t.id === teamVaultId)?.name ?? null);
  };
  startup.setOpening({ text: "Connecting to team vault...", cancellable: true });
  try {
    await vault.openTeamVault(teamVaultId);
    if (cancelled) {
      await useVaultStore.getState().closeTeamVault();
      return "cancelled";
    }
    useEntryStore.getState().loadAll();
    return "opened";
  } catch (err) {
    if (cancelled) return "cancelled";
    vault.setAutoConnectError(errorText(err, "Failed to connect to the team vault"));
    return "failed";
  } finally {
    cancelOpening = null;
    if (!cancelled) startup.setOpening(null);
  }
}

async function follow(plan: StartupPlan, settings: StartupSettings): Promise<void> {
  switch (plan.kind) {
    case "none":
      return;
    case "hub":
      if (plan.missing) toastMissing(plan.missing.fileName, vaultName(plan.missing.path));
      else if (plan.skipped) toastSkipped(plan.skipped.name);
      return;
    case "automatic":
      await connectLastTeamVault(settings);
      return;
    case "team":
      await connectChosenTeamVault(plan.teamVaultId);
      return;
    case "several":
      await followSeveral(plan, severalRunner);
      return;
    case "personal":
      if (plan.auto) {
        await openAutomatically(plan.path, plan.name, plan.vaultId ?? undefined);
      } else if (startUnlockPaths.has(plan.path)) {
      } else {
        await useVaultStore.getState().openVault(plan.path);
        promptUnlock();
      }
  }
}

async function openPendingFile(): Promise<boolean> {
  let pendingFile: string | null;
  try {
    pendingFile = await invoke<string | null>("get_pending_vault_file");
  } catch (err) {
    // The vault file Conduit was opened with stays shut: the user is told, so it is never silent.
    console.warn("[startup-vault] could not read the vault file Conduit was opened with", err);
    toast.warning("Couldn't open the vault file you opened Conduit with", "Open it from the Vaults pane.");
    return false;
  }
  if (!pendingFile) return false;
  void invoke("vault_startup_done").catch((err) => console.warn("[startup-vault] could not report the startup done", err));
  const vaultState = useVaultStore.getState();
  await vaultState.openVault(pendingFile);
  document.dispatchEvent(new CustomEvent("conduit:unlock-vault"));
  return true;
}

/** Steps 6 to 8 of spec 4.2, and what the plan says. Also runs when the window shows again after a close. */
export async function runStartupVault(): Promise<void> {
  if (running) return;
  running = true;
  const startup = useStartupVaultStore.getState();
  let listed: readonly StartUnlockVault[] | null | undefined;
  try {
    const vaultState = useVaultStore.getState();
    await vaultState.checkVaultStatus();
    void startup.refresh();
    if (useVaultStore.getState().isUnlocked || vaultState.vaultType === "team") {
      useEntryStore.getState().loadAll();
      return;
    }
    if (await openPendingFile()) return;
    const settings = await invoke<StartupSettings>("settings_get").catch((err): StartupSettings => {
      console.warn("[startup-vault] could not read the settings; the startup plan runs with none", err);
      return {};
    });
    if (settings.onboarding_completed === false) {
      return;
    }
    const plan = await invoke<StartupPlan>("vault_startup_plan");
    listed = await beginStartUnlock();
    startUnlockPaths = new Set((listed ?? []).map((v) => v.path));
    await follow(plan, settings);
  } catch (err) {
    console.error("[startup-vault] startup failed; no vault opened", err);
  } finally {
    running = false;
    startup.setPending(false);
  }
  await offerStartUnlock(listed === undefined ? await beginStartUnlock() : listed);
}

/** Main lists the trusted vaults once per app start; null when already asked or nothing is trusted. */
async function beginStartUnlock(): Promise<readonly StartUnlockVault[] | null> {
  let listed: unknown;
  try {
    listed = await invoke<unknown>("start_unlock_begin");
  } catch (err) {
    startUnlockFailed(err);
    return null;
  }
  return Array.isArray(listed) ? (listed as StartUnlockVault[]) : null;
}

/** A trusted vault that would have opened stays locked: the user is told, so it is never silent. */
function startUnlockFailed(err: unknown): void {
  console.warn("[startup-vault] could not list the trusted vaults to unlock", err);
  toast.warning("Couldn't offer to unlock your trusted vaults", "Unlock them from the Vaults pane.");
}

/** After the startup vaults: the prompt, if a trusted vault is still locked. */
async function offerStartUnlock(listed: readonly StartUnlockVault[] | null): Promise<void> {
  startUnlockPaths = new Set();
  if (listed === null) return;
  let reply: unknown = null;
  try {
    reply = await invoke<unknown>("start_unlock_vaults");
  } catch (err) {
    startUnlockFailed(err);
  }
  const vaults = Array.isArray(reply) ? (reply as StartUnlockVault[]) : [];
  if (vaults.some((v) => !v.open)) useStartUnlockStore.setState({ vaults, errors: {}, busy: false });
  else await useStartUnlockStore.getState().skip();
}

/** Where the Settings select and the vault menus put the choice, in main's shape. */
export function choiceFor(value: string): StartupChoice {
  if (value === "automatic") return { kind: "automatic" };
  if (value === "hub") return { kind: "hub" };
  if (value.startsWith("t:")) return { kind: "team", teamVaultId: value.slice(2) };
  return { kind: "personal", path: value.slice(2) };
}

let reportersInstalled = false;

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(target.type));
}

/** Tells main when a text field takes focus: Shift from then on is typing, not the escape hatch. */
export function installStartupInputReporters(): void {
  if (reportersInstalled) return;
  reportersInstalled = true;
  let focusReported = false;
  document.addEventListener("focusin", (e) => {
    if (focusReported || !isTextField(e.target)) return;
    focusReported = true;
    reportInputFocus();
  });
}

/** The sign-in screen or onboarding is showing: Shift there is typing. */
export function reportInputScreen(): void {
  reportInputFocus();
}

/** A failed report only leaves Shift read as the escape hatch a little longer, so it is logged. */
function reportInputFocus(): void {
  void invoke("startup_input_focus").catch((err) => console.warn("[startup-vault] could not report a text field in focus", err));
}

/** Retry after the startup team vault did not connect: the team vault set to open at start, else the last one used. */
export async function retryStartupTeamVault(): Promise<void> {
  const vaultState = useVaultStore.getState();
  vaultState.setAutoConnectError(null);
  try {
    const settings = await invoke<StartupSettings>("settings_get");
    const chosen = (startupVaultsOf(useStartupVaultStore.getState().status) ?? []).flatMap((v) => (v.kind === "team" ? [v.teamVaultId] : []))[0] ?? null;
    const teamVaultId = chosen ?? (settings.last_vault_type === "team" ? settings.last_team_vault_id ?? null : null);
    if (!teamVaultId) return;
    vaultState.setAutoConnectInProgress(true);
    await vaultState.openTeamVault(teamVaultId);
  } catch (err) {
    vaultState.setAutoConnectError(errorText(err, "Failed to connect"));
  } finally {
    vaultState.setAutoConnectInProgress(false);
  }
}

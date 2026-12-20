/**
 * A start that opens several vaults (docs/AUTO_UNLOCK.md 4.2): main orders the steps, every
 * automatic unlock and team vault first, then each vault that asks for its password. The silent
 * opens run one after another; a vault that needs the user (no saved unlock, or an automatic open
 * that fell back) gets its own unlock prompt afterwards, one prompt at a time.
 */

import { invoke } from "./electron";
import { useEntryStore } from "../stores/entryStore";
import { useStartupVaultStore } from "../stores/startupVaultStore";
import { useVaultStore } from "../stores/vaultStore";

export type StartupStep =
  | { readonly kind: "personal"; readonly path: string; readonly name: string; readonly auto: boolean; readonly vaultId: string | null }
  | { readonly kind: "team"; readonly teamVaultId: string };

export type PersonalStep = Extract<StartupStep, { readonly kind: "personal" }>;

export interface MissingVault {
  readonly fileName: string;
  readonly path: string;
}

export interface SeveralPlan {
  readonly kind: "several";
  readonly steps: readonly StartupStep[];
  readonly missing: readonly MissingVault[];
}

/** What an automatic open came to; anything but opened or cancelled is asked about later. */
export type AutoResult =
  | { readonly kind: "opened" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "fallback"; readonly fallback: "stale" | "unreadable" | "account" | "not-allowed" | "missing-file" }
  | { readonly kind: "error"; readonly error: unknown };

export interface StepRunner {
  tryAutomatically(step: PersonalStep): Promise<AutoResult>;
  connectTeam(teamVaultId: string): Promise<"opened" | "failed" | "cancelled">;
  /** Shows this vault's unlock prompt (with the fallback of its automatic open); false when there is nothing to ask. */
  askFor(step: PersonalStep, result: AutoResult | null): Promise<boolean>;
  toastMissing(missing: MissingVault): void;
}

let promptClosed: (() => void) | null = null;

/** The unlock dialog closed (unlocked or cancelled): the next vault may ask. */
export function startupPromptClosed(): void {
  const next = promptClosed;
  promptClosed = null;
  next?.();
}

function promptToClose(): Promise<void> {
  return new Promise((resolve) => {
    promptClosed = resolve;
  });
}

function openIdOf(step: StartupStep): string | null {
  const open = useVaultStore.getState().openVaults;
  const found = open.find((v) => (step.kind === "team" ? v.kind === "team" && v.id === step.teamVaultId : v.kind === "personal" && v.path === step.path));
  return found?.id ?? null;
}

/** The first vault of the plan that opened comes to front; with none open, the Vaults pane says so. */
async function showFirstOpened(steps: readonly StartupStep[]): Promise<void> {
  const vault = useVaultStore.getState();
  await vault.refreshOpenVaults();
  const id = steps.map(openIdOf).find((v) => v !== null) ?? null;
  if (id === null) {
    return;
  }
  if (useVaultStore.getState().activeVaultId !== id) await vault.activateVault(id);
  useEntryStore.getState().loadAll();
}

export async function followSeveral(plan: SeveralPlan, run: StepRunner): Promise<void> {
  const later: { readonly step: PersonalStep; readonly result: AutoResult | null }[] = [];
  for (const step of plan.steps) {
    if (step.kind === "team") {
      if ((await run.connectTeam(step.teamVaultId)) === "cancelled") return;
      continue;
    }
    if (!step.auto) {
      later.push({ step, result: null });
      continue;
    }
    const result = await run.tryAutomatically(step);
    if (result.kind === "cancelled") return;
    if (result.kind !== "opened") later.push({ step, result });
  }
  for (const missing of plan.missing) run.toastMissing(missing);
  useStartupVaultStore.getState().setPending(false);
  for (const { step, result } of later) {
    if (await run.askFor(step, result)) await promptToClose();
  }
  void invoke("vault_startup_done").catch((err) => console.warn("[startup-vault] could not report the startup done", err));
  await showFirstOpened(plan.steps);
}

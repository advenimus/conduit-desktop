/**
 * Which vaults open when Conduit starts, and how (docs/AUTO_UNLOCK.md 4.2): the setting as a list
 * of vaults, and the plan a start follows. Pure; the facts about files, saved unlocks and open
 * vaults are gathered by startup-vault.ts.
 */

import path from 'node:path';
import { encodeStartupVaults, parseStartupVault, vaultDisplayName, type StartupPlan, type StartupVault } from './startup-vault-core.js';

export { encodeStartupVaults };

export type StartupItem = Exclude<StartupVault, { readonly kind: 'hub' }>;

/** null keeps today's rule (the last team vault used); an empty list is the Vault Hub. */
export type StartupVaults = readonly StartupItem[] | null;

/** settings.startup_vault as written: a single form for none or one vault, else the list. */
export type StoredStartup = StartupVault | readonly StartupItem[] | null;

/** settings.startup_vault: a list, or one of the single forms saved before several could open. */
export function parseStartupVaults(raw: unknown): StartupVaults {
  if (Array.isArray(raw)) return withoutRepeats(raw.map(parseStartupVault).filter(isItem));
  const single = parseStartupVault(raw);
  if (single === null) return null;
  return single.kind === 'hub' ? [] : [single];
}

function isItem(v: StartupVault | null): v is StartupItem {
  return v !== null && v.kind !== 'hub';
}

/** Two items are one vault when they share a file, a lineage or a team vault id. */
export function sameVault(a: StartupItem, b: StartupItem): boolean {
  if (a.kind === 'team') return b.kind === 'team' && a.teamVaultId === b.teamVaultId;
  if (b.kind === 'team') return false;
  return a.path === b.path || (a.lineageId !== null && a.lineageId === b.lineageId);
}

function withoutRepeats(items: readonly StartupItem[]): StartupItem[] {
  const out: StartupItem[] = [];
  for (const item of items) if (!out.some((o) => sameVault(o, item))) out.push(item);
  return out;
}

/** At the end of the list; a vault already in it keeps its place and takes the new details. */
export function withStartupAdded(list: StartupVaults, item: StartupItem): StartupItem[] {
  const current = list ?? [];
  if (!current.some((o) => sameVault(o, item))) return [...current, item];
  return withoutRepeats(current.map((o) => (sameVault(o, item) ? item : o)));
}

export function withStartupRemoved(list: StartupVaults, item: StartupItem): StartupVaults {
  return list === null ? null : list.filter((o) => !sameVault(o, item));
}

/** A saved unlock may exist only for a personal vault that opens at start. */
export function savedUnlockLineages(list: StartupVaults): string[] {
  return (list ?? []).flatMap((o) => (o.kind === 'personal' && o.lineageId !== null ? [o.lineageId] : []));
}

type PersonalItem = Extract<StartupItem, { readonly kind: 'personal' }>;

export interface PersonalFacts {
  readonly fileExists: boolean;
  /** lineageForPath(path) equals the stored lineage; false when either is unknown. */
  readonly lineageMatches: boolean;
  readonly entryExists: boolean;
  readonly alreadyOpen: boolean;
}

export interface StartupPlanInput {
  readonly skipRequested: boolean;
  readonly startup: StartupVaults;
  readonly lastVaultType: string | null;
  readonly launchHasUrl: boolean;
  readonly storeUsable: boolean;
  /** After a close re-armed the start: only these vaults (by lineage) are planned again. Null at a real start. */
  readonly rearmed: ReadonlySet<string> | null;
  personalFacts(item: PersonalItem): PersonalFacts;
  teamOpen(teamVaultId: string): boolean;
}

export type StartupStep =
  | { readonly kind: 'personal'; readonly path: string; readonly name: string; readonly auto: boolean; readonly vaultId: string | null }
  | { readonly kind: 'team'; readonly teamVaultId: string };

export type MissingVault = { readonly fileName: string; readonly path: string };

/** One vault keeps the plan of a single startup vault; two or more give 'several'. */
export type StartPlan = StartupPlan | { readonly kind: 'several'; readonly steps: readonly StartupStep[]; readonly missing: readonly MissingVault[] };

export interface PlannedStart {
  readonly plan: StartPlan;
  /** The vaults the plan opens with their saved unlock: each may have one automatic try. */
  readonly autoVaultIds: readonly string[];
}

function skippedPlan(input: StartupPlanInput): StartPlan {
  const list = input.startup;
  if (list === null) return input.lastVaultType === 'team' ? { kind: 'hub', skipped: { name: null } } : { kind: 'hub' };
  if (list.length === 0) return { kind: 'hub' };
  const only = list.length === 1 ? list[0] : null;
  return { kind: 'hub', skipped: { name: only?.kind === 'personal' ? vaultDisplayName(only.path) : null } };
}

function stillToOpen(input: StartupPlanInput, list: readonly StartupItem[]): StartupItem[] {
  return list.filter((item) => {
    if (item.kind === 'team') return input.rearmed === null && !input.teamOpen(item.teamVaultId);
    if (input.rearmed !== null && (item.lineageId === null || !input.rearmed.has(item.lineageId))) return false;
    return !input.personalFacts(item).alreadyOpen;
  });
}

function stepFor(input: StartupPlanInput, item: StartupItem): StartupStep | MissingVault {
  if (item.kind === 'team') return { kind: 'team', teamVaultId: item.teamVaultId };
  const facts = input.personalFacts(item);
  if (!facts.fileExists) return { fileName: path.basename(item.path), path: item.path };
  const auto = item.lineageId !== null && facts.lineageMatches && facts.entryExists && input.storeUsable && !input.launchHasUrl;
  return { kind: 'personal', path: item.path, name: vaultDisplayName(item.path), auto, vaultId: item.lineageId };
}

function isStep(v: StartupStep | MissingVault): v is StartupStep {
  return 'kind' in v;
}

/** Silent opens first (saved unlocks, then team vaults), then each vault that asks for its password; the user's order within each. */
function inOpeningOrder(steps: readonly StartupStep[]): StartupStep[] {
  const rank = (s: StartupStep) => (s.kind === 'team' ? 1 : s.auto ? 0 : 2);
  return [...steps].sort((a, b) => rank(a) - rank(b));
}

function singlePlan(only: StartupStep | MissingVault): StartupPlan {
  if (!isStep(only)) return { kind: 'hub', missing: only };
  if (only.kind === 'team') return only;
  return { kind: 'personal', path: only.path, name: only.name, auto: only.auto, vaultId: only.vaultId };
}

function autoIdsOf(steps: readonly StartupStep[]): string[] {
  return steps.flatMap((s) => (s.kind === 'personal' && s.auto && s.vaultId !== null ? [s.vaultId] : []));
}

/** Which vaults a start opens, in what order, and which may unlock with their saved unlock (spec 4.2 b to f). */
export function planStartupVaults(input: StartupPlanInput): PlannedStart {
  if (input.skipRequested) return { plan: skippedPlan(input), autoVaultIds: [] };
  if (input.startup === null) return { plan: { kind: 'automatic' }, autoVaultIds: [] };
  const decided = stillToOpen(input, input.startup).map((item) => stepFor(input, item));
  const steps = inOpeningOrder(decided.filter(isStep));
  const missing = decided.filter((d): d is MissingVault => !isStep(d));
  if (decided.length === 0) return { plan: { kind: 'hub' }, autoVaultIds: [] };
  if (decided.length === 1) return { plan: singlePlan(decided[0]), autoVaultIds: autoIdsOf(steps) };
  return { plan: { kind: 'several', steps, missing }, autoVaultIds: autoIdsOf(steps) };
}


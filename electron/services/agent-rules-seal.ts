/**
 * The settings that widen what agents may do without asking (whether external agents may use
 * Conduit's tools, their approval mode, the mode a new chat starts in, the trusted vaults, and whether
 * Full auto is allowed) carry a tag in settings.json: an HMAC-SHA256 under a random key the OS secure
 * store seals (`agent-rules-2.key` in the data folder, sealed-lines.ts). Only the app holds that key, so
 * it alone makes the tag. At start the rules are checked against their tag:
 * - the tag matches: the rules are kept;
 * - no key yet and no tag (the first start of a build that seals them): rules that let agents do no
 *   more than a new install are adopted and tagged, with nothing said. No released version had any
 *   of these settings, so a file with no tag that widens them was not written by the app: the rules
 *   go back to the ones that ask most, and the user is told once;
 * - anything else (the rules or their tag were changed outside the app): the rules go back to the
 *   ones that ask most, and the user is told once;
 * - a key the key store cannot open or make (a denied keychain prompt, a keyring still locked), or no
 *   key store this run where one sealed the rules before (a saved key or a tag: a Linux keyring not
 *   yet up at login): the app uses the rules that ask most until it quits and tells the user, but
 *   leaves the file's rules, their tag and the key as they are, so they come back once the key opens,
 *   but for trust that ended meanwhile (TRUST_ENDED).
 *   Saving other rules in Settings then starts over with a new key;
 * - no key store that protects secrets, and none ever did here (Linux without a keyring): nothing can
 *   be tagged, so the rules last only until Conduit quits and every start begins with the ones that
 *   ask most, telling the user when the file held others.
 * Full auto is stricter: after any start that could not vouch for it, it stays locked until the user
 * allows it again. A file may say "locked" with no tag for it, since locking takes nothing on trust.
 *
 * Conduit 1.0.0 had no lock and sealed the rules without it, under a key of its own (`agent-rules.key`).
 * The first start of a newer build reads that seal once: rules it vouches for are kept, with Full auto
 * allowed where it was in use, and tagged under a new key; then the old key is deleted, so no copy of
 * the old file passes a check again. Until that is written, every start does it over.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import type { ApprovalMode } from './ai/approval-mode-name.js';
import type { TrustRecord } from '../ipc/vault-trust-rules.js';
import type { SecureStore } from './secure-store/secure-store.js';
import { createLocalKey, openLocalKey } from './secure-store/sealed-lines.js';

export const AGENT_RULES_TAG = 'agent_rules_tag';
/** In the file while the key still has to be replaced: it says only that, so it needs no seal of its own. */
export const AGENT_RULES_KEY_DUE = 'agent_rules_key_due';
/** In the file once trust ended while the key did not open: it can only take trust away, so it needs no seal of its own. */
export const TRUST_ENDED = 'trust_ended';
export const AGENT_RULES_KEY_FILE = 'agent-rules-2.key';
export const OLD_AGENT_RULES_KEY_FILE = 'agent-rules.key';
const DOMAIN = 'conduit-agent-rules-v2';
const OLD_DOMAIN = 'conduit-agent-rules-v1';
const LOG = '[agent-rules]';

export interface AgentRules {
  readonly allow_external_agents: boolean;
  readonly external_agent_mode: ApprovalMode;
  readonly trusted_vaults: readonly TrustRecord[];
  readonly chat_approval_mode?: ApprovalMode;
  /** The user allowed Full auto, in Settings after a warning; otherwise it is locked. */
  readonly full_auto_allowed: boolean;
}

/** The rules that ask most: no external agents, every action asks, no vault trusted, Full auto locked. */
export const SAFE_AGENT_RULES: AgentRules = {
  allow_external_agents: false,
  external_agent_mode: 'ask',
  trusted_vaults: [],
  chat_approval_mode: 'ask',
  full_auto_allowed: false,
};

function valuesOf(rules: AgentRules): unknown[] {
  return [
    rules.allow_external_agents,
    rules.external_agent_mode,
    rules.chat_approval_mode ?? null,
    rules.trusted_vaults.map((r) => [r.vaultId, r.kind, r.path, r.grantedAt, r.accountId, r.usedAt]),
  ];
}

const canonical = (rules: AgentRules): string => JSON.stringify([DOMAIN, ...valuesOf(rules), rules.full_auto_allowed]);

const tagOf = (key: Buffer, text: string): string => crypto.createHmac('sha256', key).update(text).digest('base64url');

export function rulesTag(key: Buffer, rules: AgentRules): string {
  return tagOf(key, canonical(rules));
}

function sameTag(a: unknown, b: string): boolean {
  if (typeof a !== 'string') return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const isSafe = (rules: AgentRules): boolean => canonical(rules) === canonical(SAFE_AGENT_RULES);

/** Rules that let agents do more than a new install does: only a reset of these is worth telling. */
const widensDefaults = (rules: AgentRules): boolean =>
  rules.allow_external_agents || rules.trusted_vaults.length > 0 || rules.external_agent_mode === 'full_auto' || rules.chat_approval_mode === 'full_auto' || rules.full_auto_allowed;

const FROM_ASKS_MOST: readonly ApprovalMode[] = ['ask', 'ask_for_changes', 'full_auto'];
const asksNoLess = (mode: ApprovalMode = 'ask_for_changes', before: ApprovalMode = 'ask_for_changes'): boolean =>
  FROM_ASKS_MOST.indexOf(mode) <= FROM_ASKS_MOST.indexOf(before);

/** Whether `to` lets agents do nothing that `from` does not. */
export function givesNothingNew(from: AgentRules, to: AgentRules): boolean {
  const trusted = new Set(from.trusted_vaults.map((r) => JSON.stringify(r)));
  return (from.allow_external_agents || !to.allow_external_agents)
    && (from.full_auto_allowed || !to.full_auto_allowed)
    && asksNoLess(to.external_agent_mode, from.external_agent_mode)
    && asksNoLess(to.chat_approval_mode, from.chat_approval_mode)
    && to.trusted_vaults.every((r) => trusted.has(JSON.stringify(r)));
}

/** Why the rules went back to the ones that ask most. */
export type RulesReset = 'changed' | 'key_lost' | 'key_waiting' | 'no_key_store';

export interface RulesKey {
  /** Null when no key store protects secrets here, or the key could not be opened or made. */
  readonly key: Buffer | null;
  /** The first key was made just now: no rules were ever tagged on this computer. */
  readonly made: boolean;
  /** A key store protects secrets here. */
  readonly storeUsable: boolean;
  /** A rules key is saved on this computer: a key store protected secrets here before. */
  readonly keySaved?: boolean;
}

export interface RulesVerdict {
  readonly rules: AgentRules;
  /** Why the user is told the rules were reset; null when nothing they had is taken away. */
  readonly reset: RulesReset | null;
  /** The file must be written again: to tag adopted rules, or to drop rules that were reset or locked. */
  readonly write: boolean;
  /** The rules are held for this run only: the file's rules and tag stay as they are until a key opens. */
  readonly keepFile: boolean;
}

/** No key for now: the rules that ask most, for this run. */
export const pausedVerdict = (stored: AgentRules, write: boolean, storeUsable: boolean): RulesVerdict => ({
  rules: SAFE_AGENT_RULES,
  reset: widensDefaults(stored) ? (storeUsable ? 'key_lost' : 'key_waiting') : null,
  write,
  keepFile: true,
});

export function rulesVerdict(stored: AgentRules, tag: unknown, opened: RulesKey): RulesVerdict {
  const reset = (why: RulesReset): RulesVerdict => ({
    rules: SAFE_AGENT_RULES,
    reset: widensDefaults(stored) ? why : null,
    write: opened.key !== null || !isSafe(stored),
    keepFile: false,
  });
  // A key store that works on this computer, or did (a saved key, tagged rules), but gives no key now: the file waits for it.
  if (opened.key === null && (opened.storeUsable || opened.keySaved === true || typeof tag === 'string')) {
    return pausedVerdict(stored, stored.full_auto_allowed, opened.storeUsable);
  }
  if (opened.key === null) return reset('no_key_store');
  if (opened.made && tag === undefined && !widensDefaults(stored)) return { rules: stored, reset: null, write: true, keepFile: false };
  if (sameTag(tag, rulesTag(opened.key, stored))) return { rules: stored, reset: null, write: false, keepFile: false };
  if (lockedSinceTagged(stored, tag, opened.key)) return { rules: stored, reset: null, write: true, keepFile: false };
  return reset('changed');
}

/** Trust ended in a run that could not write the sealed rules: it ends now, for every vault, as that run could not vouch for the list. */
export const withTrustEnded = (verdict: RulesVerdict, trustEnded: unknown): RulesVerdict =>
  trustEnded === true && !verdict.keepFile ? { ...verdict, rules: { ...verdict.rules, trusted_vaults: [] }, write: true } : verdict;

/** Locked at a start whose key did not open, so the tag is still the one for "allowed". */
const lockedSinceTagged = (stored: AgentRules, tag: unknown, key: Buffer): boolean =>
  !stored.full_auto_allowed && sameTag(tag, rulesTag(key, { ...stored, full_auto_allowed: true }));

/** Whether this build's seal, not the one before it, vouches for the file's rules. */
export const isSealed = (stored: AgentRules, tag: unknown, key: Buffer): boolean => sameTag(tag, rulesTag(key, stored)) || lockedSinceTagged(stored, tag, key);

/**
 * The rules under the seal of a build with no lock on Full auto. That seal says nothing about the lock,
 * so "allowed" in the file is ignored, and `locked`, the file saying so, counts.
 */
export async function oldRulesVerdict(stored: AgentRules, tag: unknown, opened: RulesKey, locked: boolean, fullAutoInUse: () => Promise<boolean>): Promise<RulesVerdict> {
  const rules = { ...stored, full_auto_allowed: false };
  if (opened.key === null) return pausedVerdict(rules, true, opened.storeUsable);
  if (!sameTag(tag, tagOf(opened.key, JSON.stringify([OLD_DOMAIN, ...valuesOf(rules)])))) {
    return { rules: SAFE_AGENT_RULES, reset: widensDefaults(rules) ? 'changed' : null, write: true, keepFile: false };
  }
  const inSettings = rules.external_agent_mode === 'full_auto' || rules.chat_approval_mode === 'full_auto';
  return { rules: { ...rules, full_auto_allowed: !locked && (inSettings || (await fullAutoInUse())) }, reset: null, write: true, keepFile: false };
}

export interface RulesKeyDeps {
  readonly secureStore: SecureStore;
  storeUsable(): Promise<boolean>;
  keyFile(): string;
}

/**
 * The rules key: opened when saved, made when none is. A saved key that does not open is left as it
 * is (the key store may open it at the next start), and `key` is null. Never throws.
 */
export async function openRulesKey(deps: RulesKeyDeps): Promise<RulesKey> {
  let usable = false;
  try {
    usable = await deps.storeUsable();
    if (!usable) return { key: null, made: false, storeUsable: false, keySaved: fs.existsSync(deps.keyFile()) };
    if (fs.existsSync(deps.keyFile())) {
      const key = await openLocalKey(deps.secureStore, deps.keyFile(), `${LOG} the agent settings key could not be opened`);
      return { key, made: false, storeUsable: true };
    }
    return { key: await createLocalKey(deps.secureStore, deps.keyFile()), made: true, storeUsable: true };
  } catch (err) {
    console.warn(`${LOG} the agent settings key could not be made`, { name: err instanceof Error ? err.name : 'Error' });
    return { key: null, made: false, storeUsable: usable };
  }
}

/**
 * A new rules key, in place of one that does not open; null when none can be made, and with no key
 * store that protects secrets this run, so a saved key is never replaced by one sealed without it.
 * Never throws.
 */
export async function newRulesKey(deps: RulesKeyDeps): Promise<Buffer | null> {
  try {
    if (!(await deps.storeUsable())) return null;
    return await createLocalKey(deps.secureStore, deps.keyFile());
  } catch (err) {
    console.warn(`${LOG} the agent settings key could not be made`, { name: err instanceof Error ? err.name : 'Error' });
    return null;
  }
}

export interface RulesNote {
  readonly title: string;
  readonly message: string;
}

const NOW_SAFE = 'External agents are off, every agent action asks first, no vault is trusted, and Full auto is locked.';

const TITLE = 'Agent settings were reset';

const OLD_COPIES_COUNT = 'Conduit could not make a new key for its agent settings, so an older copy of its settings file could still allow Full auto. It tries again when it next saves its settings or starts.';

/** Full auto is locked and saved, but the key that sealed "allowed" could not be replaced. */
export const LOCKED_UNDER_OLD_KEY: RulesNote = { title: 'Full auto is locked', message: OLD_COPIES_COUNT };

export const LOCKED_NOT_SAVED: RulesNote = {
  title: 'Full auto is locked until Conduit quits',
  message: 'Conduit could not save this. It tries again when it next saves its settings. If that does not work either, Full auto may be allowed again after a restart.',
};

const NO_KEY_TO_KEEP_IT = 'Conduit could not make a key for its agent settings, so it cannot keep this change.';

export const ALLOWED_UNTIL_QUIT: RulesNote = {
  title: 'Full auto is allowed until Conduit quits',
  message: `${NO_KEY_TO_KEEP_IT} Full auto is locked again when Conduit next starts.`,
};

export const RULES_UNTIL_QUIT: RulesNote = {
  title: 'Agent settings last until Conduit quits',
  message: `${NO_KEY_TO_KEEP_IT} Check your agent settings when Conduit next starts.`,
};

/** `keyDue`: the key that sealed "Full auto is allowed" was not replaced yet. */
export function rulesNote(reset: RulesReset, keyDue = false): RulesNote {
  const oldCopies = keyDue ? ` ${OLD_COPIES_COUNT}` : '';
  if (reset === 'changed') {
    return {
      title: TITLE,
      message: `Conduit's agent settings were changed while Conduit was closed, and Conduit did not make that change. ${NOW_SAFE} Turn on what you need in Settings.${oldCopies}`,
    };
  }
  if (reset === 'key_waiting') {
    return {
      title: 'Agent settings are paused',
      message: `Conduit can't use the system keychain or keyring at this start, so it could not open the key it checks its agent settings with, and it uses the ones that ask most. ${NOW_SAFE} Your saved agent settings are kept and come back once Conduit can open the key, but Full auto stays locked until you allow it again. What you change until then lasts until Conduit quits.${oldCopies}`,
    };
  }
  if (reset === 'key_lost') {
    return {
      title: 'Agent settings are paused',
      message: `Conduit could not open the key it checks its agent settings with, so for now it uses the ones that ask most. ${NOW_SAFE} Your saved agent settings are kept and come back once Conduit can open the key, but Full auto stays locked until you allow it again. Changing them in Settings, Chats and agents starts them over with a new key.${oldCopies}`,
    };
  }
  return {
    title: TITLE,
    message: `Conduit can't use a system keychain or keyring here, so it can't tell whether its agent settings were changed while it was closed. ${NOW_SAFE} What you change lasts until Conduit quits.`,
  };
}

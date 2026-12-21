/**
 * The settings that widen what agents may do without asking (whether external agents may use
 * Conduit's tools, their approval mode, the mode a new chat starts in, and the trusted vaults) carry
 * a tag in settings.json: an HMAC-SHA256 under a random key the OS secure store seals
 * (`agent-rules.key` in the data folder, sealed-lines.ts). Only the app holds that key, so it alone
 * makes the tag. At start the rules are checked against their tag:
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
 *   leaves the file's rules, their tag and the key as they are, so they come back once the key opens.
 *   Saving other rules in Settings then starts over with a new key;
 * - no key store that protects secrets, and none ever did here (Linux without a keyring): nothing can
 *   be tagged, so the rules last only until Conduit quits and every start begins with the ones that
 *   ask most, telling the user when the file held others.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import type { ApprovalMode } from './ai/approval-mode-name.js';
import type { TrustRecord } from '../ipc/vault-trust-rules.js';
import type { SecureStore } from './secure-store/secure-store.js';
import { createLocalKey, openLocalKey } from './secure-store/sealed-lines.js';

export const AGENT_RULES_TAG = 'agent_rules_tag';
export const AGENT_RULES_KEY_FILE = 'agent-rules.key';
const DOMAIN = 'conduit-agent-rules-v1';
const LOG = '[agent-rules]';

export interface AgentRules {
  readonly allow_external_agents: boolean;
  readonly external_agent_mode: ApprovalMode;
  readonly trusted_vaults: readonly TrustRecord[];
  readonly chat_approval_mode?: ApprovalMode;
}

/** The rules that ask most: no external agents, every action asks, no vault trusted. */
export const SAFE_AGENT_RULES: AgentRules = {
  allow_external_agents: false,
  external_agent_mode: 'ask',
  trusted_vaults: [],
  chat_approval_mode: 'ask',
};

function canonical(rules: AgentRules): string {
  return JSON.stringify([
    DOMAIN,
    rules.allow_external_agents,
    rules.external_agent_mode,
    rules.chat_approval_mode ?? null,
    rules.trusted_vaults.map((r) => [r.vaultId, r.kind, r.path, r.grantedAt, r.accountId, r.usedAt]),
  ]);
}

export function rulesTag(key: Buffer, rules: AgentRules): string {
  return crypto.createHmac('sha256', key).update(canonical(rules)).digest('base64url');
}

function sameTag(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const isSafe = (rules: AgentRules): boolean => canonical(rules) === canonical(SAFE_AGENT_RULES);

/** Rules that let agents do more than a new install does: only a reset of these is worth telling. */
const widensDefaults = (rules: AgentRules): boolean =>
  rules.allow_external_agents || rules.trusted_vaults.length > 0 || rules.external_agent_mode === 'full_auto' || rules.chat_approval_mode === 'full_auto';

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
  /** The file must be written again: to tag adopted rules, or to drop rules that were reset. */
  readonly write: boolean;
  /** The rules are held for this run only: the file's rules and tag stay as they are until a key opens. */
  readonly keepFile: boolean;
}

export function rulesVerdict(stored: AgentRules, tag: unknown, opened: RulesKey): RulesVerdict {
  const reset = (why: RulesReset): RulesVerdict => ({
    rules: SAFE_AGENT_RULES,
    reset: widensDefaults(stored) ? why : null,
    write: opened.key !== null || !isSafe(stored),
    keepFile: false,
  });
  // A key store that works on this computer, or did (a saved key, tagged rules), but gives no key now: the file waits for it.
  if (opened.key === null && (opened.storeUsable || opened.keySaved === true || typeof tag === 'string')) {
    return { rules: SAFE_AGENT_RULES, reset: widensDefaults(stored) ? (opened.storeUsable ? 'key_lost' : 'key_waiting') : null, write: false, keepFile: true };
  }
  if (opened.key === null) return reset('no_key_store');
  if (opened.made && tag === undefined && !widensDefaults(stored)) return { rules: stored, reset: null, write: true, keepFile: false };
  if (typeof tag === 'string' && sameTag(tag, rulesTag(opened.key, stored))) return { rules: stored, reset: null, write: false, keepFile: false };
  return reset('changed');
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

const NOW_SAFE = 'External agents are off, every agent action asks first, and no vault is trusted.';

const TITLE = 'Agent settings were reset';

export function rulesNote(reset: RulesReset): RulesNote {
  if (reset === 'changed') {
    return {
      title: TITLE,
      message: `Conduit's agent settings were changed while Conduit was closed, and Conduit did not make that change. ${NOW_SAFE} Turn on what you need in Settings.`,
    };
  }
  if (reset === 'key_waiting') {
    return {
      title: 'Agent settings are paused',
      message: `Conduit can't use the system keychain or keyring at this start, so it could not open the key it checks its agent settings with, and it uses the ones that ask most. ${NOW_SAFE} Your saved agent settings are kept and come back once Conduit can open the key. What you change until then lasts until Conduit quits.`,
    };
  }
  if (reset === 'key_lost') {
    return {
      title: 'Agent settings are paused',
      message: `Conduit could not open the key it checks its agent settings with, so for now it uses the ones that ask most. ${NOW_SAFE} Your saved agent settings are kept and come back once Conduit can open the key. Changing them in Settings, Chats and agents starts them over with a new key.`,
    };
  }
  return {
    title: TITLE,
    message: `Conduit can't use a system keychain or keyring here, so it can't tell whether its agent settings were changed while it was closed. ${NOW_SAFE} What you change lasts until Conduit quits.`,
  };
}

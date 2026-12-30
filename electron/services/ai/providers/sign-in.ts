// How the user's Claude Code or Codex is signed in, read from what the program reports. Only the
// method is kept: the email, organisation and user id these reports also carry are never read out.

import type { ProviderProgram } from './provider-versions.js';

export type SignInMethod = 'subscription' | 'api-key' | 'cloud' | 'other';

export type SignIn =
  | { state: 'signed-in'; method: SignInMethod }
  | { state: 'signed-out' }
  | { state: 'not-checked' }
  | { state: 'unknown' };

const UNKNOWN: SignIn = { state: 'unknown' };
const signedIn = (method: SignInMethod): SignIn => ({ state: 'signed-in', method });

const LABELS: Record<ProviderProgram, Record<SignInMethod, string>> = {
  claude: { subscription: 'Claude subscription', 'api-key': 'Anthropic API key', cloud: 'Cloud provider account', other: 'Another sign-in' },
  codex: { subscription: 'ChatGPT plan', 'api-key': 'OpenAI API key', cloud: 'Cloud provider account', other: 'Another sign-in' },
};

export function signInLabel(program: ProviderProgram, signIn: SignIn): string {
  if (signIn.state === 'signed-out') return 'Not signed in';
  if (signIn.state === 'unknown') return 'Could not check';
  if (signIn.state === 'not-checked') return 'Not checked yet';
  return LABELS[program][signIn.method];
}

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      return record(JSON.parse(value));
    } catch {
      return null;
    }
  }
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const CLAUDE_AUTH_METHODS: Record<string, SignInMethod> = {
  'claude.ai': 'subscription',
  api_key: 'api-key',
  api_key_helper: 'api-key',
  third_party: 'cloud',
};

/** From `claude auth status --json` (its JSON text or the parsed object). */
export function claudeSignInFromAuthStatus(output: unknown): SignIn {
  const status = record(output);
  if (!status || typeof status.loggedIn !== 'boolean') return UNKNOWN;
  if (!status.loggedIn) return { state: 'signed-out' };
  return signedIn(CLAUDE_AUTH_METHODS[String(status.authMethod)] ?? 'other');
}

const API_KEY_SOURCES = new Set(['ANTHROPIC_API_KEY', 'apiKeyHelper', '/login managed key']);

export interface ClaudeStartup {
  /** `query.accountInfo()`, answered from the start-up (initialize) exchange. */
  account?: unknown;
  /** `apiKeySource` of the `system/init` message. */
  apiKeySource?: string;
  /** `credential_expires_at` of a result: set only for a claude.ai login. */
  credentialExpiresAt?: string;
}

/**
 * From a chat's start-up. `apiKeySource` "none" covers a claude.ai login, a bearer token and a cloud
 * provider alike, so a subscription needs a first-party account with a plan or a login end date.
 */
export function claudeSignInFromStartup({ account, apiKeySource, credentialExpiresAt }: ClaudeStartup): SignIn {
  const info = record(account) ?? {};
  const keySource = apiKeySource ?? (typeof info.apiKeySource === 'string' ? info.apiKeySource : undefined);
  if (keySource !== undefined && API_KEY_SOURCES.has(keySource)) return signedIn('api-key');
  const provider = info.apiProvider;
  if (provider === undefined) return keySource === undefined ? UNKNOWN : signedIn('other');
  if (provider !== 'firstParty') return signedIn(provider === 'gateway' ? 'other' : 'cloud');
  if (typeof info.subscriptionType === 'string' || typeof credentialExpiresAt === 'string') return signedIn('subscription');
  return signedIn('other');
}

const CODEX_ACCOUNTS: Record<string, SignInMethod> = {
  chatgpt: 'subscription',
  apiKey: 'api-key',
  amazonBedrock: 'cloud',
  gcp: 'cloud',
};

/** From the result of the app-server's `account/read`. */
export function codexSignInFromAccount(result: unknown): SignIn {
  const answer = record(result);
  if (!answer || !('account' in answer)) return UNKNOWN;
  const account = record(answer.account);
  if (account === null) return answer.requiresOpenaiAuth === false ? signedIn('other') : { state: 'signed-out' };
  return signedIn(CODEX_ACCOUNTS[String(account.type)] ?? 'other');
}

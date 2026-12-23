import { claudeSignInFromStartup, type ClaudeStartup, type SignIn } from './sign-in.js';

/**
 * Follows a Claude chat's start-up: the account the initialize exchange answers, the init message's
 * apiKeySource and a result's login end date. Each call returns the sign-in when it changed, else null.
 */
export class ClaudeStartupSignIn {
  private startup: ClaudeStartup = {};
  private last: SignIn = { state: 'unknown' };

  account(info: unknown): SignIn | null {
    return this.update({ account: info });
  }

  observe(msg: { type: string; subtype?: string; [key: string]: unknown }): SignIn | null {
    if (msg.type === 'system' && msg.subtype === 'init' && typeof msg.apiKeySource === 'string') {
      return this.update({ apiKeySource: msg.apiKeySource });
    }
    if (msg.type === 'result' && typeof msg.credential_expires_at === 'string') {
      return this.update({ credentialExpiresAt: msg.credential_expires_at });
    }
    return null;
  }

  current(): SignIn {
    return this.last;
  }

  private update(change: ClaudeStartup): SignIn | null {
    this.startup = { ...this.startup, ...change };
    const next = claudeSignInFromStartup(this.startup);
    if (JSON.stringify(next) === JSON.stringify(this.last)) return null;
    this.last = next;
    return next;
  }
}

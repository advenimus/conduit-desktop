// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { claudeSignInFromAuthStatus, claudeSignInFromStartup, codexSignInFromAccount, signInLabel } from '../sign-in.js';

const PERSONAL = { email: 'sam@example.com', orgId: 'org-1', orgName: 'Northwind', organization: 'Northwind', userId: 'user-1' };

describe('the sign-in method Claude reports before a chat (claude auth status --json)', () => {
  it('reads a claude.ai login as the Claude subscription', () => {
    const signIn = claudeSignInFromAuthStatus({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max', ...PERSONAL });
    expect(signIn).toEqual({ state: 'signed-in', method: 'subscription' });
    expect(signInLabel('claude', signIn)).toBe('Claude subscription');
  });

  it('reads an API key or key helper as an Anthropic API key', () => {
    for (const authMethod of ['api_key', 'api_key_helper']) {
      const signIn = claudeSignInFromAuthStatus({ loggedIn: true, authMethod, apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' });
      expect(signInLabel('claude', signIn)).toBe('Anthropic API key');
    }
  });

  it('reads a cloud provider and other sign-ins without naming the account', () => {
    expect(signInLabel('claude', claudeSignInFromAuthStatus({ loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' }))).toBe('Cloud provider account');
    expect(signInLabel('claude', claudeSignInFromAuthStatus({ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' }))).toBe('Another sign-in');
  });

  it('reads loggedIn false as signed out', () => {
    const signIn = claudeSignInFromAuthStatus({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' });
    expect(signIn).toEqual({ state: 'signed-out' });
    expect(signInLabel('claude', signIn)).toBe('Not signed in');
  });

  it('cannot tell from output it does not understand', () => {
    expect(claudeSignInFromAuthStatus('not json')).toEqual({ state: 'unknown' });
    expect(claudeSignInFromAuthStatus({ authMethod: 'claude.ai' })).toEqual({ state: 'unknown' });
    expect(signInLabel('claude', { state: 'unknown' })).toBe('Could not check');
  });
});

describe("the sign-in method from a Claude chat's start-up message", () => {
  it('reads a first-party account with a plan as the Claude subscription, not from apiKeySource alone', () => {
    const signIn = claudeSignInFromStartup({ account: { apiProvider: 'firstParty', subscriptionType: 'max', ...PERSONAL }, apiKeySource: 'none' });
    expect(signInLabel('claude', signIn)).toBe('Claude subscription');
  });

  it("reads a first-party account as the Claude subscription when the result carries the login's end date", () => {
    const signIn = claudeSignInFromStartup({ account: { apiProvider: 'firstParty' }, apiKeySource: 'none', credentialExpiresAt: '2026-12-31T00:00:00.000Z' });
    expect(signInLabel('claude', signIn)).toBe('Claude subscription');
  });

  it('reads an API key source as an Anthropic API key even with a plan on the account', () => {
    for (const apiKeySource of ['ANTHROPIC_API_KEY', 'apiKeyHelper', '/login managed key']) {
      const signIn = claudeSignInFromStartup({ account: { apiProvider: 'firstParty', subscriptionType: 'max' }, apiKeySource });
      expect(signInLabel('claude', signIn), apiKeySource).toBe('Anthropic API key');
    }
  });

  it('reads another API backend as a cloud provider account', () => {
    expect(signInLabel('claude', claudeSignInFromStartup({ account: { apiProvider: 'vertex' }, apiKeySource: 'none' }))).toBe('Cloud provider account');
  });

  it('does not call "none" with no plan and no login end date a subscription', () => {
    expect(claudeSignInFromStartup({ account: { apiProvider: 'firstParty' }, apiKeySource: 'none' })).toEqual({ state: 'signed-in', method: 'other' });
    expect(claudeSignInFromStartup({ account: {}, apiKeySource: undefined })).toEqual({ state: 'unknown' });
  });
});

describe('the sign-in method Codex reports (account/read)', () => {
  it('reads a ChatGPT login as the ChatGPT plan', () => {
    const signIn = codexSignInFromAccount({ account: { type: 'chatgpt', email: 'sam@example.com', planType: 'plus' }, userId: 'user-1', requiresOpenaiAuth: true });
    expect(signIn).toEqual({ state: 'signed-in', method: 'subscription' });
    expect(signInLabel('codex', signIn)).toBe('ChatGPT plan');
  });

  it('reads an API key and the cloud providers', () => {
    expect(signInLabel('codex', codexSignInFromAccount({ account: { type: 'apiKey' }, requiresOpenaiAuth: true }))).toBe('OpenAI API key');
    expect(signInLabel('codex', codexSignInFromAccount({ account: { type: 'amazonBedrock' }, requiresOpenaiAuth: false }))).toBe('Cloud provider account');
    expect(signInLabel('codex', codexSignInFromAccount({ account: { type: 'gcp' }, requiresOpenaiAuth: false }))).toBe('Cloud provider account');
  });

  it('reads no account where OpenAI sign-in is required as signed out', () => {
    expect(codexSignInFromAccount({ account: null, userId: null, requiresOpenaiAuth: true, workspaceRouting: null })).toEqual({ state: 'signed-out' });
  });

  it('cannot tell from an answer it does not understand', () => {
    expect(codexSignInFromAccount({ account: { type: 'somethingNew' } })).toEqual({ state: 'signed-in', method: 'other' });
    expect(codexSignInFromAccount(null)).toEqual({ state: 'unknown' });
  });
});

describe('what a sign-in check keeps', () => {
  it('never keeps the email, organisation or user id', () => {
    const results = [
      claudeSignInFromAuthStatus({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', ...PERSONAL }),
      claudeSignInFromStartup({ account: { apiProvider: 'firstParty', subscriptionType: 'max', ...PERSONAL }, apiKeySource: 'none' }),
      codexSignInFromAccount({ account: { type: 'chatgpt', ...PERSONAL }, ...PERSONAL }),
    ];
    expect(JSON.stringify(results)).not.toMatch(/sam@|Northwind|org-1|user-1/);
  });
});

describe('reports a sign-in check does not fully understand', () => {
  it('treats a Codex account that is not an object as no account', () => {
    for (const account of ['not json', [], 5]) {
      expect(codexSignInFromAccount({ account, requiresOpenaiAuth: true }), JSON.stringify(account)).toEqual({ state: 'signed-out' });
    }
  });

  it('reads no account where OpenAI sign-in is not needed as another sign-in', () => {
    const signIn = codexSignInFromAccount({ account: null, requiresOpenaiAuth: false });
    expect(signIn).toEqual({ state: 'signed-in', method: 'other' });
    expect(signInLabel('codex', signIn)).toBe('Another sign-in');
  });

  it('reads an API key source the account carries when the init message has not come yet', () => {
    expect(claudeSignInFromStartup({ account: { apiProvider: 'firstParty', subscriptionType: 'max', apiKeySource: 'ANTHROPIC_API_KEY' } })).toEqual({ state: 'signed-in', method: 'api-key' });
    expect(claudeSignInFromStartup({ account: { apiKeySource: 5 } })).toEqual({ state: 'unknown' });
  });

  it('reads an init message with no account answer as another sign-in, and a gateway as another sign-in', () => {
    expect(claudeSignInFromStartup({ account: {}, apiKeySource: 'none' })).toEqual({ state: 'signed-in', method: 'other' });
    expect(signInLabel('claude', claudeSignInFromStartup({ account: { apiProvider: 'gateway' }, apiKeySource: 'none' }))).toBe('Another sign-in');
  });

  it('cannot tell from a report that is not an object', () => {
    for (const output of [null, 5, [], '[1]']) expect(claudeSignInFromAuthStatus(output), JSON.stringify(output)).toEqual({ state: 'unknown' });
  });

  it('labels a sign-in not asked about yet', () => {
    expect(signInLabel('codex', { state: 'not-checked' })).toBe('Not checked yet');
  });
});

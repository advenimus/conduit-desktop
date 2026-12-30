// `claude auth status --json` for the stand-in. Not recorded: the answer is built from the first
// recording's sign-in (its accountInfo note, the init message's apiKeySource and the results' login end
// date), in the field layout Claude Code 2.1.335 writes for this command (read in its program). The
// personal fields carry placeholders, so a test can check the host never shows them.

import { loadClaudeTape } from './tape.mjs';

const API_KEY_SOURCES = new Set(['ANTHROPIC_API_KEY', '/login managed key']);

function signInOf(tape) {
  let account = null;
  let apiKeySource = 'none';
  let loginExpiresAt = null;
  for (const step of tape.steps) {
    if (step.kind === 'accountInfo') account = step.data;
    if (step.kind !== 'sdk') continue;
    if (step.data.type === 'system' && step.data.subtype === 'init') apiKeySource = step.data.apiKeySource ?? apiKeySource;
    if (step.data.type === 'result' && step.data.credential_expires_at) loginExpiresAt = step.data.credential_expires_at;
  }
  if (API_KEY_SOURCES.has(apiKeySource)) return { authMethod: 'api_key', apiKeySource, loginExpiresAt: null, plan: null };
  if (account?.subscriptionType || loginExpiresAt) return { authMethod: 'claude.ai', apiKeySource: null, loginExpiresAt, plan: account?.subscriptionType ?? '<plan>' };
  return { authMethod: 'none', apiKeySource: null, loginExpiresAt: null, plan: null };
}

/** The JSON text `claude auth status --json` prints for the sign-in the recordings were made with. */
export function authStatusJson(tapeName, { configDir, projectsDir }) {
  const signIn = signInOf(loadClaudeTape(tapeName));
  const status = {
    loggedIn: signIn.authMethod !== 'none',
    authMethod: signIn.authMethod,
    apiProvider: 'firstParty',
    analyticsDisabled: false,
    projectsDirectory: projectsDir,
    configDirectory: configDir,
    loginExpiresAt: signIn.loginExpiresAt,
  };
  if (signIn.apiKeySource) status.apiKeySource = signIn.apiKeySource;
  if (signIn.authMethod === 'claude.ai') {
    Object.assign(status, { email: '<email>', orgId: '<org id>', orgName: '<organisation>', subscriptionType: signIn.plan, storedClaudeAiLogin: true });
  }
  return JSON.stringify(status, null, 2);
}

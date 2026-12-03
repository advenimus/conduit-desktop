// Security parts held to the 80 percent mutation mark. Add a module here once its
// tests reach the mark; the report-only config skips every file listed here.
export const securityParts = [
  'electron/services/secrets/secret-resolver.ts',
  'mcp/src/tool-classes.ts',
  'electron/services/approval-queue.ts',
  'electron/services/question-vault.ts',
  'electron/ipc-server/external-agents.ts',
  'electron/services/agent-session-tokens.ts',
  'electron/services/request-caller.ts',
  'electron/services/secrets/secret-typing-rule.ts',
  'electron/ipc-server/secret-destination.ts',
  'electron/ipc-server/secret-guard.ts',
  'electron/services/ai/approval-mode.ts',
  'electron/ipc-server/request-classes.ts',
  'electron/ipc-server/external-agent-gate.ts',
  'electron/services/secrets/inline-secrets.ts',
  'electron/ipc-server/inline-secret-guard.ts',
  'electron/services/open-vaults.ts',
  'electron/services/vault-lock-scope.ts',
  'electron/ipc/vault-locks.ts',
  'electron/services/web/autofill-rule.ts',
  'electron/services/action-log/action-redaction.ts',
  'electron/services/action-log/action-record.ts',
  'electron/services/action-log/action-context.ts',
  'electron/services/action-log/action-log-query.ts',
  'electron/services/action-log/action-log-store.ts',
  'electron/services/action-log/team-audit.ts',
  'electron/ipc-server/action-logging.ts',
  'electron/services/vault-session/lease-call-queue.ts',
  'electron/services/vault-session/realtime-shared.ts',
  'electron/services/vault-session/device-cap-notice.ts',
  'electron/services/sync/app-sync-busy.ts',
  'electron/services/sync/app-sync-slot.ts',
  'electron/services/sync/app-sync-vaults.ts',
  'electron/services/personal-open-vault.ts',
  'electron/services/vault/vault-backup-set.ts',
  'electron/services/vault/restore-target.ts',
  'electron/ipc/named-vault.ts',
  'electron/ipc/sign-out-lock.ts',
  'electron/ipc/sign-out-flow.ts',
  'electron/ipc/startup-plan.ts',
  'electron/ipc/startup-attempts.ts',
  'electron/services/auth/ended-login.ts',
];

// Areas measured report-only. A whole-repo run is not supported: tests that read
// source files as text (mirror, drift and generated-file checks) fail once those
// files are instrumented.
export const reportAreas = [
  'electron/ipc-server/**/*.ts',
  'electron/services/secrets/**/*.ts',
];

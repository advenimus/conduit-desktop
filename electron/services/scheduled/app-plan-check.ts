// The app's plan check for scheduled runs: the signed-in account, the server's
// `scheduled_runs_allowed` (an empty call: no chat, schedule or vault data leaves the computer) and
// the cached tier copy in settings.json.

import { AppState } from '../state.js';
import { readSettings } from '../../ipc/settings.js';
import { planCheck } from './plan-check.js';

export function appPlanCheck(): { runsAllowed(): Promise<boolean> } {
  const { authService } = AppState.getInstance();
  return planCheck({
    auth: () => authService.getAuthState(),
    rpc: (fn, args) => authService.getDb().rpc(fn, args),
    settings: readSettings,
    now: () => Date.now(),
  });
}

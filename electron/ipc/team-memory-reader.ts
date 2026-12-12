/** The app's team switch reader for memory: the team agent trust reader's answer, and the account's name. */

import { AppState } from '../services/state.js';
import type { TeamMemoryReader } from '../services/memory/app-memory.js';
import { teamTrust } from './team-trust-ipc.js';

export function appTeamMemory(): TeamMemoryReader {
  return {
    agentMemory: (vaultId) => teamTrust().agentMemory(vaultId),
    person: () => {
      const auth = AppState.getInstance().authService.getAuthState();
      return auth.profile?.display_name?.trim() || auth.user?.email?.split('@')[0] || null;
    },
  };
}

// Memory (spec Part 3): short lines about the user that every chat gets when it starts. Memory works
// in Conduit's own chats, so every scenario runs on the provider stand-ins and never starts the
// owner's real Claude Code. The agent's memory calls are real MCP calls with its chat's session token.

import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { forgetAndUndo, memoryOffChat, reachesSecondDevice, saveLoadUndo, survivesPasswordChange } from '../lib/memory-scenarios.mjs';

export default {
  id: 'memory',
  title: 'Memory in chats, on the provider stand-ins',
  scenarios: [
    {
      id: 'save-load-undo',
      title: 'A save shows its note; a new chat loads the memory; Undo removes it and the next chat does not load it',
      needsBackend: false,
      run: onProviderStandIns(saveLoadUndo),
    },
    {
      id: 'forget-and-undo',
      title: 'Forget shows its note; Undo brings the memory back for the next chat',
      needsBackend: false,
      run: onProviderStandIns(forgetAndUndo),
    },
    {
      id: 'password-change',
      title: 'A memory still loads after a master password change of its synced vault',
      needsBackend: false,
      run: onProviderStandIns(survivesPasswordChange),
    },
    {
      id: 'memory-off',
      title: 'A chat started with "Don\'t use memory" loads none, shows the tag and refuses every memory tool; the next normal chat still loads memories',
      needsBackend: false,
      run: onProviderStandIns(memoryOffChat),
    },
    {
      id: 'second-device',
      title: 'A memory reaches a second device through sync: a chat there loads it, and it stays out of that device\'s lists',
      needsBackend: true,
      run: onProviderStandIns(reachesSecondDevice),
    },
  ],
};

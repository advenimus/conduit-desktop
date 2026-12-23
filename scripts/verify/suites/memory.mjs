// Memory (spec Part 3): short lines about the user that every chat gets when it starts. Memory works
// in Conduit's own chats, so every scenario runs on the provider stand-ins and never starts the
// owner's real Claude Code. The agent's memory calls are real MCP calls with its chat's session token.

import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { codexSharesMemory, phoneChatLoadsMemory, scheduledRunLoadsMemory } from '../lib/memory-provider-scenarios.mjs';
import { teamMemories, teamReview } from '../lib/memory-team-scenarios.mjs';
import { noPersonalVault } from '../lib/memory-no-home-scenario.mjs';
import { rawData } from '../lib/memory-raw-scenario.mjs';
import { settingsPage } from '../lib/memory-settings-scenario.mjs';
import { forgetAndUndo, homeCard, loadCapAndTidy, memoryOffChat, reachesSecondDevice, saveLoadUndo, severalVaults, survivesPasswordChange } from '../lib/memory-scenarios.mjs';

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
      id: 'several-vaults',
      title: 'Two personal vaults: a chat limited to one never loads the other\'s memories; "about you" loads in both; a locked home shows the locked vaults line',
      needsBackend: false,
      run: onProviderStandIns(severalVaults),
    },
    {
      id: 'load-cap-and-tidy',
      title: 'A vault over the 4,000-character cap leaves memories out with a line; a tidy shrinks it with one note; one Undo brings every memory back',
      needsBackend: false,
      run: onProviderStandIns(loadCapAndTidy),
    },
    {
      id: 'home-card',
      title: 'A memory an agent saved shows on Home; Undo from Home removes it and the next chat does not load it',
      needsBackend: false,
      run: onProviderStandIns(homeCard),
    },
    {
      id: 'settings-page',
      title: 'Settings, Memory: an edit is what the next chat loads, a move takes it out of the first vault\'s chats, Use memory off loads and saves nothing and stays off after a restart',
      needsBackend: false,
      run: onProviderStandIns(settingsPage),
    },
    {
      id: 'second-device',
      title: 'A memory reaches a second device through sync: a chat there loads it, and it stays out of that device\'s lists',
      needsBackend: true,
      run: onProviderStandIns(reachesSecondDevice),
    },
    {
      id: 'team-memories',
      title: "An editor's agent saves a team memory that a viewer's new chat loads; a viewer's agent save goes home; with the admin's switch off the editor's next save goes home",
      needsBackend: true,
      run: onProviderStandIns(teamMemories),
    },
    {
      id: 'to-review',
      title: "An editor's agent saves a team memory that waits for review: a second member's chat does not load it; they keep it from To review and their next chat loads it; a viewer sees no list",
      needsBackend: true,
      run: onProviderStandIns(teamReview),
    },
    {
      id: 'no-personal-vault',
      title: 'A Teams account with only a team vault: the "about you" save is refused with a card; Not now stops the card in that chat; Create makes My memories, the waiting save lands there and a new chat loads it',
      needsBackend: true,
      run: onProviderStandIns(noPersonalVault),
    },
    {
      id: 'codex-chat',
      title: 'A Codex chat loads a memory a Claude chat saved, saves one with its own note, and a later Claude chat loads both',
      needsBackend: false,
      run: onProviderStandIns(codexSharesMemory),
    },
    {
      id: 'phone-chat',
      title: 'A chat the phone starts over its link loads the memories there are before its first message, shows the memories line at the host, and the phone reads the memory events it skips',
      needsBackend: true,
      run: onProviderStandIns(phoneChatLoadsMemory),
    },
    {
      id: 'scheduled-run',
      title: "A scheduled run loads the memories there are when it starts, and what its agent saves shows as a note in the run's chat",
      needsBackend: true,
      run: onProviderStandIns(scheduledRunLoadsMemory),
    },
    {
      id: 'raw-data',
      title: 'After saving, correcting, editing and syncing memories in a personal and a team vault, the raw vault file and the raw team rows hold no memory text and no earlier revision',
      needsBackend: true,
      run: onProviderStandIns(rawData),
    },
  ],
};

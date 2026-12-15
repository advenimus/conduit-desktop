// The app's chat namer: the user's own Claude Code or Codex, found as a chat finds it and run with the
// same hand-built environment, in an empty folder of the data folder (so dev and production builds each
// have their own), on the message as it was saved.

import fs from 'node:fs';
import path from 'node:path';
import { findInstall } from '../ai/providers/provider-check.js';
import { getDataDir } from '../env-config.js';
import { readSettings } from '../../ipc/settings.js';
import type { Scrub } from '../action-log/action-redaction.js';
import { appSavedChats, appSavedChatsTap } from './app-saved-chats.js';
import { chatListChanged } from './chat-list-changes.js';
import { chatNamer, type ChatNamer, type NamingRequest } from './chat-namer.js';
import {
  CLAUDE_NAMING_SETTINGS,
  claudeNamingArgs,
  claudeNamingReply,
  codexNamingArgs,
  codexNamingChoice,
  codexNamingReply,
  NAMING_INSTRUCTIONS,
  type NamingFiles,
} from './chat-naming-commands.js';
import { runOneShot } from './chat-naming-run.js';
import { redactChatEvent } from './chat-redaction.js';

/** Where naming runs; nothing is kept there but the run's instructions and settings. */
export const NAMING_FOLDER = path.join('chats', 'naming');

/** A small model names a chat in a few seconds; one that takes longer leaves the first-message title. */
export const NAMING_TIMEOUT_MS = 30_000;

const FILE_MODE = 0o600;

function namingFolder(): NamingFiles & { dir: string } {
  const dir = path.join(getDataDir(), NAMING_FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  const instructions = path.join(dir, 'instructions.md');
  const settings = path.join(dir, 'claude-settings.json');
  fs.writeFileSync(instructions, NAMING_INSTRUCTIONS, { mode: FILE_MODE });
  fs.writeFileSync(settings, CLAUDE_NAMING_SETTINGS, { mode: FILE_MODE });
  return { dir, instructions, settings };
}

async function askProvider(request: NamingRequest): Promise<string | null> {
  const install = await findInstall(request.provider);
  if (install.path === null || !install.chatStart.allowed) return null;
  const folder = namingFolder();
  const run = (args: string[]) =>
    runOneShot({ executable: install.path as string, args, env: install.env, cwd: folder.dir, input: request.text, timeoutMs: NAMING_TIMEOUT_MS });
  if (request.provider === 'claude') return claudeNamingReply(await run(claudeNamingArgs(folder)));
  const { model, effort } = codexNamingChoice(request.choices, request.model);
  return codexNamingReply(await run(codexNamingArgs({ cwd: folder.dir, instructionsFile: folder.instructions, model, effort })));
}

/** The scrub of the open vaults; one that cannot be built makes the title withheld, as it does for saved text. */
function scrubOrFail(scrub: () => Scrub | null): Scrub | null {
  try {
    return scrub();
  } catch (err) {
    return () => {
      throw err;
    };
  }
}

/** `scrub`: the secret values of every usable open vault, as saved chats are scrubbed. */
export function appChatNamer(scrub: () => Scrub | null): ChatNamer {
  const namer = chatNamer({
    on: () => readSettings().name_chats_automatically,
    ask: askProvider,
    scrub: (title) => (redactChatEvent({ type: 'user_message', text: title }, scrubOrFail(scrub)) as { text: string }).text,
    save: (chatId, title) => appSavedChats().nameAutomatically(chatId, title),
    named: () => chatListChanged(),
  });
  // The saved chats open on first use, as the recorder opens them: nothing is read until a chat starts.
  let listening = false;
  return {
    ...namer,
    started: (chatId, provider) => {
      if (!listening) {
        listening = true;
        appSavedChatsTap().onSaved((id, event) => namer.saved(id, event));
      }
      namer.started(chatId, provider);
    },
  };
}

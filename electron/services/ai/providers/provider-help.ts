// What Conduit tells the user about their Claude Code or Codex install: help to install, update or sign
// in, and whether a chat may start on the version found (the oldest supported version up to the
// tested one is supported; an older one starts no chat; a newer one starts with a note).

import { OLDEST_VERSIONS, TESTED_VERSIONS, type ProviderProgram, type VersionJudgement } from './provider-versions.js';
import type { SignIn } from './sign-in.js';

/** missing: no copy found; otherwise the version judgement. */
export type InstallJudgement = VersionJudgement | 'missing';

export type ChatStart = { allowed: true; note?: string } | { allowed: false; message: string };

export const PROVIDER_NAMES: Record<ProviderProgram, string> = { claude: 'Claude', codex: 'Codex' };
const PROGRAM_NAMES: Record<ProviderProgram, string> = { claude: 'Claude Code', codex: 'Codex' };

const INSTALL: Record<ProviderProgram, string> = {
  claude: 'Install Claude Code, then run `claude` in a terminal once to sign in.',
  codex: 'Install Codex, then run `codex login` in a terminal to sign in.',
};
const UPDATE: Record<ProviderProgram, string> = {
  claude: 'run `claude update` in a terminal',
  codex: 'update it the way you installed it, for example `brew upgrade codex` or `npm install -g @openai/codex`',
};
const SIGN_IN: Record<ProviderProgram, string> = {
  claude: 'Sign in by running `claude auth login` in a terminal.',
  codex: 'Sign in by running `codex login` in a terminal.',
};

export function providerHelp(program: ProviderProgram, judgement: InstallJudgement, signIn: SignIn): string | null {
  if (judgement === 'missing') return INSTALL[program];
  if (judgement === 'too-old') return `Conduit needs ${PROGRAM_NAMES[program]} ${OLDEST_VERSIONS[program]} or newer. To update, ${UPDATE[program]}.`;
  if (signIn.state === 'signed-out') return SIGN_IN[program];
  return null;
}

/** What a chat says when the program's own sign-in is gone: how to sign in, then to send again. */
export function signedOutChatMessage(program: ProviderProgram): string {
  const how = providerHelp(program, 'tested', { state: 'signed-out' })!.replace(/\.$/, '');
  return `${PROGRAM_NAMES[program]} is not signed in, or its sign-in has ended. ${how}, then send the message again.`;
}

const SIGN_IN_FAILURE = /not logged in|please run \/login|authentication_failed|invalid authentication credentials|oauth token has expired|invalid api key/i;

/** Whether text from Claude Code says its own sign-in is missing or ended (the SDK's "Not logged in · Please run /login"). */
export function isSignInFailure(text: string): boolean {
  return SIGN_IN_FAILURE.test(text);
}

// Conduit never asks for, stores or passes on a provider key: the user signs the program itself in
// with one, and the sign-in check then shows it as the active method.
const OWN_KEY: Record<ProviderProgram, string> = {
  claude: 'To use your own Anthropic API key instead, run `claude auth login --console` in a terminal.',
  codex: 'To use your own OpenAI API key instead, run `printenv OPENAI_API_KEY | codex login --with-api-key` in a terminal where the key is set.',
};

/** How to switch the program to the user's own API key, or null when it is not usable or already on one. */
export function ownKeyHelp(program: ProviderProgram, judgement: InstallJudgement, signIn: SignIn): string | null {
  if (judgement === 'missing' || judgement === 'too-old') return null;
  if (signIn.state === 'signed-in' && signIn.method === 'api-key') return null;
  return `${OWN_KEY[program]} ${PROGRAM_NAMES[program]} keeps the key; Conduit never sees it.`;
}

/** How the refusal of a version older than the oldest supported one begins. */
const tooOldStart = (program: ProviderProgram) => `Conduit needs ${PROGRAM_NAMES[program]} ${OLDEST_VERSIONS[program]} or newer, and this computer has `;

/**
 * Whether a chat was refused because the program is older than Conduit supports. Errors cross the IPC
 * boundary as text only, so the chat pane reads the refusal this module wrote.
 */
export function isVersionRefusal(message: string): boolean {
  return (Object.keys(PROGRAM_NAMES) as ProviderProgram[]).some((program) => message.startsWith(tooOldStart(program)));
}

export function chatStart(program: ProviderProgram, judgement: InstallJudgement, version: string | null): ChatStart {
  const name = PROGRAM_NAMES[program];
  const tested = TESTED_VERSIONS[program];
  switch (judgement) {
    case 'missing':
      return { allowed: false, message: `${name} is not installed on this computer. ${INSTALL[program]}` };
    case 'too-old':
      return {
        allowed: false,
        message: `${tooOldStart(program)}${version}. To update, ${UPDATE[program]}, then start the chat again.`,
      };
    case 'newer':
      return { allowed: true, note: `${name} ${version} is newer than the version Conduit was tested with (${tested}). If something in this chat looks wrong, this may be why.` };
    case 'unknown':
      return { allowed: true, note: `Conduit could not read the ${name} version, so it cannot say whether this version was tested.` };
    case 'tested':
      return { allowed: true };
  }
}

/** The chat start's note, the first time only for this program and version; `shown` is what to save. */
export function noteOnce(
  start: ChatStart,
  program: ProviderProgram,
  version: string | null,
  shown: string[],
): { note: string | undefined; shown: string[] } {
  if (!start.allowed || !start.note) return { note: undefined, shown };
  const key = `${program}@${version ?? 'unknown'}`;
  if (shown.includes(key)) return { note: undefined, shown };
  return { note: start.note, shown: [...shown, key] };
}

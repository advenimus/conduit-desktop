// Why a chat cannot start on a provider yet, read from its install and sign-in check. Pure, so the
// desktop's start view and the host's answers to a paired phone say the same.

import type { ProviderProgram } from './provider-versions.js';

const PROGRAM_NAMES: Readonly<Record<ProviderProgram, string>> = { claude: 'Claude Code', codex: 'Codex' };

/** The parts of a provider check (provider-check.ts ProviderStatus) the block reads. */
export interface BlockingStatus {
  readonly judgement: string;
  readonly signIn: { readonly state: string };
  readonly help: string | null;
  readonly chatStart: { readonly allowed: true } | { readonly allowed: false; readonly message: string };
}

export interface ProviderBlock {
  readonly title: string;
  readonly text: string;
  readonly missing: boolean;
  readonly signedOut: boolean;
}

/** Null when a chat can start on the provider, or nothing is known yet. */
export function providerBlock(provider: ProviderProgram, status: BlockingStatus | null): ProviderBlock | null {
  if (status === null) return null;
  const program = PROGRAM_NAMES[provider];
  if (!status.chatStart.allowed) {
    if (status.judgement === 'missing') return { title: `${program} is not installed`, text: status.help ?? status.chatStart.message, missing: true, signedOut: false };
    return { title: `${program} needs an update`, text: status.chatStart.message, missing: false, signedOut: false };
  }
  if (status.signIn.state === 'signed-out') return { title: `${program} is not signed in`, text: status.help ?? '', missing: false, signedOut: true };
  return null;
}

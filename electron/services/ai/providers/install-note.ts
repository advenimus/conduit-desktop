// The user's Claude Code or Codex as a chat starts it, with the newer-version note only the first
// time that program and version start a chat on this computer.

import { readSettings, writeSettings } from '../../../ipc/settings.js';
import { findInstall } from './provider-check.js';
import { noteOnce } from './provider-help.js';
import type { ProviderProgram } from './provider-versions.js';

export async function installWithNoteOnce(program: ProviderProgram) {
  const install = await findInstall(program);
  const settings = readSettings();
  const { note, shown } = noteOnce(install.chatStart, program, install.version, settings.provider_version_notes_shown ?? []);
  if (note) writeSettings({ ...settings, provider_version_notes_shown: shown });
  return { ...install, note };
}

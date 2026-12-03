// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getExternalAgentsMd, getExternalClaudeMd } from '../instructions.js';

const OPTS = { mcpServerPath: '/app/mcp/index.js', socketPath: '/tmp/conduit.sock', conduitEnv: 'production' };

const VAULT_TOOLS = [
  'entry_info', 'entry_update_notes', 'entry_edit_notes', 'entry_list', 'entry_search', 'ssh_key_generate',
  'credential_list', 'credential_read', 'credential_create', 'credential_delete', 'connection_open', 'command_execute',
  'secret_create', 'secret_rotate', 'secret_commit', 'secret_discard', 'secret_capture', 'secret_reveal',
];

const DOCUMENT_AND_KNOWLEDGE_TOOLS = [
  'document_read', 'document_create', 'document_update', 'kb_context', 'kb_search', 'kb_read', 'kb_write', 'kb_log',
  'kb_verify', 'kb_archive', 'kb_import_notes', 'kb_dismiss_migration',
];

describe('agent instructions teach the vault parameter', () => {
  for (const [file, text] of [['CLAUDE.md', getExternalClaudeMd(OPTS)], ['AGENTS.md', getExternalAgentsMd(OPTS)]]) {
    it(`${file} explains how a call names its vault`, () => {
      expect(text).toContain('## Vaults');
      expect(text).toMatch(/several vaults are open/i);
      expect(text).toMatch(/`vault`/);
      expect(text).toMatch(/skipped_vaults/);
      expect(text).not.toContain('— ');
    });

    it(`${file} says on every document and knowledge base tool that it takes a vault`, () => {
      expect(text).toMatch(/kb_search covers every open vault/);
      for (const tool of DOCUMENT_AND_KNOWLEDGE_TOOLS) {
        const line = text.split('\n').find((l) => l.startsWith(`- **${tool}**`));
        expect([tool, line]).toEqual([tool, expect.stringMatching(/vault \(its id or name|vault names one/)]);
      }
    });

    it(`${file} says on every entry and credential tool that it takes a vault`, () => {
      for (const tool of VAULT_TOOLS) {
        const line = text.split('\n').find((l) => l.startsWith(`- **${tool}**`));
        expect([tool, line]).toEqual([tool, expect.stringMatching(/vault \(its id or name|vault names one/)]);
      }
    });
  }
});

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

const SESSION_VAULT_TOOLS = ['connection_open_entry', 'connection_list'];
const TYPING_TOOLS = ['terminal_execute', 'terminal_send_keys', 'rdp_type', 'vnc_type', 'website_type', 'website_fill_input'];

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

    it(`${file} says how sessions name their vault`, () => {
      for (const tool of SESSION_VAULT_TOOLS) {
        const line = text.split('\n').find((l) => l.startsWith(`- **${tool}**`));
        expect([tool, line]).toEqual([tool, expect.stringMatching(/vault \(its id or name|vault names one/)]);
      }
      for (const tool of TYPING_TOOLS) {
        const line = text.split('\n').find((l) => l.startsWith(`- **${tool}**`));
        expect([tool, line]).toEqual([tool, expect.stringMatching(/session's own vault/)]);
      }
      expect(text).toMatch(/connection_list.*vault/);
      expect(text).toMatch(/WRONG_VAULT/);
      expect(text).toMatch(/always asks/i);
    });
  }
});

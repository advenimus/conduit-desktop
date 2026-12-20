/** Registry entries for the knowledge base, secret and command tools (the MCP server holds the full schemas). */

import type { ToolRegistryEntry } from './tool-registry.js';
import { EVERY_VAULT_NOTE, LIST_VAULT_PARAM, ONE_VAULT_NOTE, VAULT_PARAM } from './tool-registry-vault.js';
import { MEMORY_TEXT_MAX } from '../memory/memory-model.js';

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const s = (description: string) => ({ type: 'string', description });

export const KB_AND_SECRET_TOOLS: ToolRegistryEntry[] = [
  {
    name: 'command_execute',
    description: 'Run a saved command entry (its command, shell and run-as credential come from the vault) and return its output.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, entry_id: s('Command entry id'), timeout_ms: { type: 'number' } }, ['entry_id']),
    ipcType: 'CommandExecute',
  },
  {
    name: 'kb_context',
    description: 'List the knowledge articles that apply to an asset (own, folders, vault playbooks) or a folder. Call before working.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, entry_id: s('Asset entry id'), folder_id: s('Folder id') }),
    ipcType: 'KbContext',
  },
  {
    name: 'kb_search',
    description: 'Search knowledge articles by title, tags, summary and body. With entry_id, name its vault while several are open.' + EVERY_VAULT_NOTE,
    parameters: obj({ vault: LIST_VAULT_PARAM, query: s('Words to look for'), kind: s('Only this kind'), entry_id: s('Only what applies to this asset') }, ['query']),
    ipcType: 'KbSearch',
  },
  {
    name: 'kb_read',
    description: 'Read one knowledge article with its revision list.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, article_id: s('Article id') }, ['article_id']),
    ipcType: 'KbRead',
  },
  {
    name: 'kb_write',
    description: 'Create or update a knowledge article. Saves at once; the user can review and undo. Use for findings, procedures, fixes and facts the user tells you, rather than your own memory.' + ONE_VAULT_NOTE,
    parameters: obj({
      vault: VAULT_PARAM,
      article_id: s('Article to update'),
      scope: s('asset, folder or vault (new articles)'),
      entry_id: s('Asset for a new asset article'),
      folder_id: s('Folder for a new folder article'),
      kind: s('overview, facts, procedure, troubleshooting, contact, playbook'),
      title: s('Title'),
      content: s('Markdown body'),
      summary: s('One-line summary'),
      reason: s('Why you changed it'),
    }),
    ipcType: 'KbWrite',
  },
  {
    name: 'kb_log',
    description: 'Add a dated line to the asset change log. Log every change you make on a system.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, entry_id: s('Asset entry id'), text: s('What changed') }, ['entry_id', 'text']),
    ipcType: 'KbLog',
  },
  {
    name: 'kb_verify',
    description: 'Mark an article verified (still true) or needs review.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, article_id: s('Article id'), still_true: { type: 'boolean' }, note: s('What you checked') }, ['article_id', 'still_true']),
    ipcType: 'KbVerify',
  },
  {
    name: 'kb_archive',
    description: 'Archive an article that no longer applies.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, article_id: s('Article id') }, ['article_id']),
    ipcType: 'KbArchive',
  },
  {
    name: 'kb_import_notes',
    description: 'Move an asset\'s notes into knowledge articles, after the user agrees. Keep secret tokens and refs as they appear.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, entry_id: s('Asset entry id'), articles: { type: 'array' }, notes_after: s('keep or pointer') }, ['entry_id', 'articles']),
    ipcType: 'KbImportNotes',
  },
  {
    name: 'kb_dismiss_migration',
    description: 'The user declined moving this asset\'s notes into articles; stop suggesting it.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, entry_id: s('Asset entry id') }, ['entry_id']),
    ipcType: 'KbDismissMigration',
  },
  {
    name: 'secret_create',
    description: 'Store a new encrypted secret on an entry and get a ref. Prefer generate so the value never passes through you.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, owner_id: s('Entry the secret belongs to'), label: s('Chip label'), generate: { type: 'object' }, value: s('Value, if you already have it') }, ['owner_id', 'label']),
    ipcType: 'SecretCreate',
  },
  {
    name: 'secret_rotate',
    description: 'Stage a new value for a secret; type {{secret:<id>.pending}} where the new password goes, then secret_commit.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, secret: s('Secret id or ref'), generate: { type: 'object' }, value: s('New value, if you already have it') }, ['secret']),
    ipcType: 'SecretRotate',
  },
  {
    name: 'secret_commit',
    description: 'Make the staged rotation value current; the old one goes to password history.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, secret: s('Secret id or ref') }, ['secret']),
    ipcType: 'SecretCommit',
  },
  {
    name: 'secret_discard',
    description: 'Drop a staged rotation value.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, secret: s('Secret id or ref') }, ['secret']),
    ipcType: 'SecretDiscard',
  },
  {
    name: 'secret_capture',
    description: 'Save a value shown in a terminal (pattern) or web page (selector) straight into a new secret, without seeing it.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, connection_id: s('Session id'), owner_id: s('Owner entry'), label: s('Chip label'), pattern: s('Terminal regex'), selector: s('Web CSS selector') }, ['connection_id', 'owner_id', 'label']),
    ipcType: 'SecretCapture',
  },
  {
    name: 'secret_reveal',
    description: 'Ask the user to show a secret\'s plain value (they approve in a dialog). Only when the value itself must be shown.' + ONE_VAULT_NOTE,
    parameters: obj({ vault: VAULT_PARAM, secret: s('Secret id or ref'), purpose: s('Why it is needed') }, ['secret', 'purpose']),
    ipcType: 'CredentialGet',
  },
  {
    name: 'memory_save',
    description: 'Save one short line about the user and how they work, for every later chat: lasting things the user said or showed; never one-time tasks, guesses or a fact about one machine (use kb_write). No secrets. Conduit chats only.',
    parameters: obj({ text: s(`One line, at most ${MEMORY_TEXT_MAX} characters`), about: s('you or vault'), vault: s('For about vault: the vault id or name'), replaces: { type: 'array', items: { type: 'string' } } }, ['text', 'about']),
    ipcType: 'MemorySave',
  },
  {
    name: 'memory_forget',
    description: 'Forget memories by id. The chat shows a note with Undo. Conduit chats only.',
    parameters: obj({ ids: { type: 'array', items: { type: 'string' } } }, ['ids']),
    ipcType: 'MemoryForget',
  },
  {
    name: 'memory_list',
    description: 'List the memories this chat may load, with id, vault, text, who saved it and when. Conduit chats only.',
    parameters: obj({ query: s('Only memories whose text holds these words') }),
    ipcType: 'MemoryList',
  },
  {
    name: 'memory_tidy',
    description: 'Merge repeats and drop stale or wrong memories in one call: one note and one Undo. Merges stay inside one vault. Conduit chats only.',
    parameters: obj({
      merge: { type: 'array', items: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, text: s('The merged line') }, required: ['ids', 'text'] } },
      forget: { type: 'array', items: { type: 'string' } },
    }),
    ipcType: 'MemoryTidy',
  },
];

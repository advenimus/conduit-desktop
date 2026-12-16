/**
 * Knowledge base tools: a structured, shared memory for each asset, folder and the whole vault.
 * Agents read it before working and write what they learn as they go. Writes save at once; the user
 * reviews agent edits in Conduit and can undo them.
 */

import type { ConduitClient } from '../ipc-client.js';
import { TAGS } from './limits.js';
import { applyTextEdits, MAX_TEXT_EDITS, parseTextEdits } from '../text-edits.js';
import { LIST_VAULT_PARAM, VAULT_PARAM, vaultArg } from './vault-param.js';

const KINDS = ['overview', 'facts', 'procedure', 'troubleshooting', 'contact', 'playbook', 'changelog'];
const KIND_HELP =
  'overview: what this is and what matters most (one per asset, pinned); facts: configuration, versions, IPs, roles; ' +
  'procedure: steps that work; troubleshooting: a problem, its cause and the fix; contact: people and vendors; ' +
  'playbook: a vault-wide routine that applies to many assets (use tags to say which).';
const SECRETS_HELP =
  'Never write a plain password: keep {{secret:<id>|Label}} refs as they are, or create one with secret_create. ' +
  'Any !!value!! you write is encrypted into a ref on save.';

const textOf = (v: unknown) => (typeof v === 'string' ? v : '');
const WRITTEN_HELP = 'The result says which vault was changed.';

// ---------- kb_context ----------

export function kbContextDefinition() {
  return {
    name: 'kb_context',
    description:
      'List the knowledge articles that apply to an asset (its own, then its folders\' from nearest up, then vault playbooks ' +
      'that share a tag or are pinned) or to a folder. Call this before working on an asset. Returns summaries; read the ' +
      'ones that matter with kb_read in the same vault. stale means not verified in 90 days; check it before relying on it. ' +
      'vault says which vault the articles are in.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        entry_id: { type: 'string', description: 'Asset entry id (or the id of its open session)' },
        folder_id: { type: 'string', description: 'Folder id, instead of entry_id' },
        vault: VAULT_PARAM,
      },
    },
  };
}

export async function kbContext(client: ConduitClient, args: { entry_id?: string; folder_id?: string; vault?: unknown }): Promise<unknown> {
  if (!args.entry_id && !args.folder_id) throw new Error('Give entry_id or folder_id.');
  return client.kbRequest('KbContext', args);
}

// ---------- kb_search ----------

export function kbSearchDefinition() {
  return {
    name: 'kb_search',
    description:
      'Search knowledge articles in every open vault, or in one vault, by words in the title, tags, summary and body. Use it to find how a ' +
      'problem was solved on other assets. Each hit says which vault it is in: pass that vault with the article id to other tools. ' +
      'skipped_vaults lists open vaults that were not searched because they are locked or outside the reach of this chat. ' +
      'Pass entry_id (with its vault while several are open) to search only what applies to one asset.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        query: { type: 'string', description: 'Words to look for' },
        kind: { type: 'string', enum: KINDS, description: 'Only this kind' },
        entry_id: { type: 'string', description: 'Only articles that apply to this asset' },
        vault: LIST_VAULT_PARAM,
      },
      required: ['query'],
    },
  };
}

export async function kbSearch(client: ConduitClient, args: { query: string; kind?: string; entry_id?: string; vault?: unknown }): Promise<unknown> {
  return client.kbRequest('KbSearch', args);
}

// ---------- kb_read ----------

export function kbReadDefinition() {
  return {
    name: 'kb_read',
    description:
      'Read one knowledge article: its body, metadata and revision list. Secrets show as refs you can type with. ' +
      'vault says which vault the article is in.',
    inputSchema: {
      type: 'object' as const,
      properties: { article_id: { type: 'string', description: 'Article id from kb_context or kb_search' }, vault: VAULT_PARAM },
      required: ['article_id'],
    },
  };
}

export async function kbRead(client: ConduitClient, args: { article_id: string; vault?: unknown }): Promise<unknown> {
  return client.kbRequest('KbRead', args);
}

// ---------- kb_write ----------

export function kbWriteDefinition() {
  return {
    name: 'kb_write',
    description:
      'Create or update a knowledge article. It saves right away (no need to ask first) and the user can review and undo ' +
      'your edit in Conduit, so write whenever you learn something a future session would need: what you found, what you ' +
      'changed, what fixed a problem, and facts the user tells you about their systems. Use this rather than your own memory ' +
      'or files: it is shared with the user\'s other devices and agents. Keep one topic per article and update an existing one rather than adding a near duplicate. ' +
      'To create: give scope (asset, folder or vault), entry_id or folder_id, kind, title and content. ' +
      'To update: give article_id plus content (a full rewrite) or edits (exact find-and-replace, like entry_edit_notes), ' +
      'and a short reason. ' + WRITTEN_HELP + ' ' + KIND_HELP + ' ' + SECRETS_HELP,
    inputSchema: {
      type: 'object' as const,
      properties: {
        article_id: { type: 'string', description: 'Article to update; leave out to create one' },
        scope: { type: 'string', enum: ['asset', 'folder', 'vault'], description: 'Where a new article lives (default asset)' },
        entry_id: { type: 'string', description: 'Asset for a new asset article' },
        folder_id: { type: 'string', description: 'Folder for a new folder article; every asset in it inherits the article' },
        kind: { type: 'string', enum: KINDS, description: 'Article kind' },
        title: { type: 'string', description: 'Short title' },
        summary: { type: 'string', description: 'One line (max 200 characters) shown in lists and to other agents' },
        content: { type: 'string', description: 'Markdown body (replaces the body when updating)' },
        edits: {
          type: 'array',
          maxItems: MAX_TEXT_EDITS,
          description: 'Instead of content: changes to make, applied in order, all or nothing',
          items: {
            type: 'object',
            properties: {
              old_string: { type: 'string' },
              new_string: { type: 'string' },
              replace_all: { type: 'boolean' },
            },
            required: ['old_string', 'new_string'],
          },
        },
        tags: { ...TAGS, description: 'Tags; a vault playbook applies to assets that share one' },
        pinned: { type: 'boolean', description: 'Pin to the top' },
        reason: { type: 'string', description: 'Why you made this change (shown in the article history)' },
        vault: VAULT_PARAM,
      },
    },
  };
}

export async function kbWrite(client: ConduitClient, args: Record<string, unknown>): Promise<unknown> {
  const { edits: rawEdits, ...rest } = args;
  if (rawEdits === undefined) return client.kbRequest('KbWrite', rest);
  if (typeof rest.article_id !== 'string') throw new Error('edits need an article_id');
  const current = await client.kbRequest('KbRead', { article_id: rest.article_id, ...vaultArg(rest) });
  const edited = applyTextEdits(textOf(current.content), parseTextEdits(rawEdits));
  const result = await client.kbRequest('KbWrite', { ...rest, content: edited.text });
  return { ...result, replacements: edited.replacements };
}

// ---------- kb_log ----------

export function kbLogDefinition() {
  return {
    name: 'kb_log',
    description:
      'Add one dated line to the asset\'s change log (created on first use), newest first. Log every change you make on a ' +
      'system: installs, config edits, restarts, password rotations. One short sentence per change. ' + WRITTEN_HELP,
    inputSchema: {
      type: 'object' as const,
      properties: {
        entry_id: { type: 'string', description: 'Asset entry id (or the id of its open session)' },
        text: { type: 'string', description: 'What changed, in one sentence' },
        vault: VAULT_PARAM,
      },
      required: ['entry_id', 'text'],
    },
  };
}

export async function kbLog(client: ConduitClient, args: { entry_id: string; text: string; vault?: unknown }): Promise<unknown> {
  return client.kbRequest('KbLog', args);
}

// ---------- kb_verify ----------

export function kbVerifyDefinition() {
  return {
    name: 'kb_verify',
    description:
      'Record that you checked an article against the real system. still_true: true stamps it verified; false marks it ' +
      'needs review (then fix it with kb_write if you know the right content). Verify stale articles you relied on. ' + WRITTEN_HELP,
    inputSchema: {
      type: 'object' as const,
      properties: {
        article_id: { type: 'string' },
        still_true: { type: 'boolean' },
        note: { type: 'string', description: 'What you checked or what is wrong' },
        vault: VAULT_PARAM,
      },
      required: ['article_id', 'still_true'],
    },
  };
}

export async function kbVerify(client: ConduitClient, args: { article_id: string; still_true: boolean; note?: string; vault?: unknown }): Promise<unknown> {
  return client.kbRequest('KbVerify', args);
}

// ---------- kb_archive ----------

export function kbArchiveDefinition() {
  return {
    name: 'kb_archive',
    description:
      'Archive an article that no longer applies (the asset was rebuilt, the issue is gone). Only the user can delete articles. ' + WRITTEN_HELP,
    inputSchema: { type: 'object' as const, properties: { article_id: { type: 'string' }, vault: VAULT_PARAM }, required: ['article_id'] },
  };
}

export async function kbArchive(client: ConduitClient, args: { article_id: string; vault?: unknown }): Promise<unknown> {
  return client.kbRequest('KbArchive', args);
}

// ---------- kb_import_notes ----------

export function kbImportNotesDefinition() {
  return {
    name: 'kb_import_notes',
    description:
      'Move an asset\'s notes into knowledge articles. Only after the user agrees (entry_info suggests it when notes look like ' +
      'a knowledge base). Read the notes with entry_info include_notes, split them into articles by topic, and keep any ' +
      '[SECRET_n] tokens or {{secret:...}} refs exactly as they appear so the secrets carry over. notes_after: keep leaves ' +
      'the notes as they are (default); pointer replaces them with a short line pointing to the Knowledge tab. ' +
      'The articles go in the same vault as the asset; the result says which vault was changed. ' + KIND_HELP,
    inputSchema: {
      type: 'object' as const,
      properties: {
        entry_id: { type: 'string' },
        articles: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              kind: { type: 'string', enum: KINDS },
              content: { type: 'string' },
              summary: { type: 'string' },
              pinned: { type: 'boolean' },
            },
            required: ['title', 'kind', 'content'],
          },
        },
        notes_after: { type: 'string', enum: ['keep', 'pointer'] },
        vault: VAULT_PARAM,
      },
      required: ['entry_id', 'articles'],
    },
  };
}

export async function kbImportNotes(
  client: ConduitClient,
  args: { entry_id: string; articles: Array<Record<string, unknown>>; notes_after?: string; vault?: unknown },
): Promise<unknown> {
  if (!Array.isArray(args.articles) || args.articles.length === 0) throw new Error('articles must be a non-empty list');
  return client.kbRequest('KbImportNotes', args);
}

// ---------- kb_dismiss_migration ----------

export function kbDismissMigrationDefinition() {
  return {
    name: 'kb_dismiss_migration',
    description: 'The user does not want this asset\'s notes moved into articles. Stops entry_info from suggesting it again.',
    inputSchema: { type: 'object' as const, properties: { entry_id: { type: 'string' }, vault: VAULT_PARAM }, required: ['entry_id'] },
  };
}

export async function kbDismissMigration(client: ConduitClient, args: { entry_id: string; vault?: unknown }): Promise<unknown> {
  return client.kbRequest('KbDismissMigration', args);
}

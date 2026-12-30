// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import type { ConduitClient } from '../../ipc-client.js';
import { documentRead, documentUpdate, entryEditNotes, entryInfo, entryUpdateNotes } from '../entry.js';

// The app masks notes before they reach the MCP server and restores tokens on write.
const NOTES = '## Access\nroot: [SECRET_1]\nport: 22\n';

function makeClient(notes: string | null, content: string | null = null) {
  const entryUpdateNotesFn = vi.fn(async (id: string) => ({ id, name: 'Server', updated_at: 'now' }));
  const documentUpdateFn = vi.fn(async (id: string) => ({ id, name: 'Doc', updated_at: 'now' }));
  const client = {
    entryGetInfo: vi.fn(async () => ({ id: 'e1', name: 'Server', entry_type: 'ssh', notes })),
    entryGetDocument: vi.fn(async () => ({ id: 'd1', name: 'Doc', content })),
    entryUpdateNotes: entryUpdateNotesFn,
    documentUpdate: documentUpdateFn,
  } as unknown as ConduitClient;
  return { client, entryUpdateNotesFn, documentUpdateFn };
}

describe('entry_info notes', () => {
  it('passes the notes on as the app sent them', async () => {
    const { client } = makeClient(NOTES);
    const out = (await entryInfo(client, { entry_id: 'e1', include_notes: true })) as { notes: string };
    expect(out.notes).toBe('## Access\nroot: [SECRET_1]\nport: 22\n');
  });
});

describe('entry_edit_notes', () => {
  it('edits one line and keeps the hidden secret', async () => {
    const { client, entryUpdateNotesFn } = makeClient(NOTES);
    const out = (await entryEditNotes(client, {
      entry_id: 'e1',
      edits: [{ old_string: 'port: 22', new_string: 'port: 2222' }],
    })) as Record<string, unknown>;
    expect(entryUpdateNotesFn).toHaveBeenCalledWith('e1', '## Access\nroot: [SECRET_1]\nport: 2222\n', undefined);
    expect(out).toMatchObject({ id: 'e1', replacements: 1 });
  });

  it('rewrites a line that holds a secret by reusing its token', async () => {
    const { client, entryUpdateNotesFn } = makeClient(NOTES);
    await entryEditNotes(client, {
      entry_id: 'e1',
      edits: [{ old_string: 'root: [SECRET_1]', new_string: 'root (sudo): [SECRET_1]' }],
    });
    expect(entryUpdateNotesFn).toHaveBeenCalledWith('e1', '## Access\nroot (sudo): [SECRET_1]\nport: 22\n', undefined);
  });

  it('writes nothing when an edit fails', async () => {
    const { client, entryUpdateNotesFn } = makeClient(NOTES);
    await expect(
      entryEditNotes(client, { entry_id: 'e1', edits: [{ old_string: 'port: 23', new_string: 'x' }] }),
    ).rejects.toThrow(/not found/);
    expect(entryUpdateNotesFn).not.toHaveBeenCalled();
  });

  it('works on an entry with no notes yet', async () => {
    const { client, entryUpdateNotesFn } = makeClient(null);
    await entryEditNotes(client, { entry_id: 'e1', edits: [{ old_string: '', new_string: '# Server' }] });
    expect(entryUpdateNotesFn).toHaveBeenCalledWith('e1', '# Server', undefined);
  });

  it('rejects a missing or malformed edits list', async () => {
    const { client } = makeClient(NOTES);
    await expect(entryEditNotes(client, { entry_id: 'e1', edits: 'nope' as never })).rejects.toThrow(/edits/);
    await expect(
      entryEditNotes(client, { entry_id: 'e1', edits: [{ old_string: 'port', new_string: 5 as never }] }),
    ).rejects.toThrow(/new_string/);
  });
});

describe('entry_update_notes', () => {
  it('sends the notes with their tokens for the app to restore', async () => {
    const { client, entryUpdateNotesFn } = makeClient(NOTES);
    await entryUpdateNotes(client, { entry_id: 'e1', notes: '## Access\nroot: [SECRET_1]\n' });
    expect(entryUpdateNotesFn).toHaveBeenCalledWith('e1', '## Access\nroot: [SECRET_1]\n', undefined);
  });

  it('refuses notes that are not a string', async () => {
    const { client, entryUpdateNotesFn } = makeClient(NOTES);
    await expect(entryUpdateNotes(client, { entry_id: 'e1', notes: 5 as never })).rejects.toThrow(/notes must be a string/);
    expect(entryUpdateNotesFn).not.toHaveBeenCalled();
  });
});

describe('document_read and document_update', () => {
  const CONTENT = 'API key: [SECRET_1]';

  it('round-trips a document token as the app sent it', async () => {
    const { client, documentUpdateFn } = makeClient(null, CONTENT);
    const read = (await documentRead(client, { entry_id: 'd1' })) as { content: string };
    expect(read.content).toBe('API key: [SECRET_1]');
    await documentUpdate(client, { entry_id: 'd1', content: `${read.content}\nRotated: 2026-10` });
    expect(documentUpdateFn).toHaveBeenCalledWith('d1', 'API key: [SECRET_1]\nRotated: 2026-10', null, undefined);
  });
});

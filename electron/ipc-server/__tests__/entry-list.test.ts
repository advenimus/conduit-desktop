// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('../entry-helpers.js', () => ({ notifyRendererEntryChanged: () => undefined, resolveEntryId: (id: string) => id }));

const { handleEntryRequest } = await import('../handlers/entries.js');
const { handleDocumentRequest } = await import('../handlers/documents.js');

const entry = (id: string, folder_id: string | null | undefined) => ({ id, name: id, entry_type: 'ssh', host: null, port: null, folder_id, tags: [] });
const ENTRIES = [entry('root', null), entry('unset', undefined), entry('in-a', 'folder-a'), entry('in-b', 'folder-b')];

function list(folderId: string | null): string[] {
  const vault = { listEntries: () => ENTRIES };
  const reached = { reached: () => [{ vault, label: null }], skipped: () => [] };
  const response = handleEntryRequest({ type: 'EntryList', payload: { folder_id: folderId, entry_type: null, tags: null, limit: null } }, {} as never, reached as never);
  return (response.payload as { entries: { id: string }[] }).entries.map((e) => e.id);
}

describe('listing entries by folder', () => {
  it('lists the root, the entries in no folder, for empty text', () => {
    expect(list('')).toEqual(['root', 'unset']);
  });

  it('lists one folder for its id, and every entry for none', () => {
    expect(list('folder-a')).toEqual(['in-a']);
    expect(list(null)).toEqual(['root', 'unset', 'in-a', 'in-b']);
  });
});

describe('creating a document in a folder', () => {
  function created(folderId: string | null): unknown {
    const made: { folder_id?: unknown }[] = [];
    const vault = {
      listFolders: () => [{ id: 'folder-a' }],
      runNonInteractive: <T>(run: () => T) => run(),
      createEntry: (input: { id: string; name: string; folder_id?: unknown }) => {
        made.push(input);
        return { id: input.id, name: input.name, created_at: 'now' };
      },
    };
    const reached = { unlocked: () => vault, reached: () => [{ vault, label: null }] };
    const payload = { name: 'Doc', content: 'text', folder_id: folderId, tags: [] };
    expect(handleDocumentRequest({ type: 'DocumentCreate', payload }, {} as never, null, reached as never).type).toBe('Success');
    return made[0].folder_id;
  }

  it('puts it at the root for empty text, as for none, not in a folder named by empty text', () => {
    expect(created('')).toBeUndefined();
    expect(created(null)).toBeUndefined();
    expect(created('folder-a')).toBe('folder-a');
  });
});

import { describe, expect, it } from 'vitest';
import { TBL } from '../../sync/types.js';
import { changedRows, uploadOrder } from '../team-upload-order.js';

const refs = {
  folderParent: (id: string) => ({ child: 'parent' } as Record<string, string>)[id] ?? null,
  entryRefs: (id: string) => ({ ssh: [null, 'cred'], article: ['asset', null], cred: [null, null] } as Record<string, (string | null)[]>)[id] ?? [null, null],
};

describe('uploadOrder', () => {
  it('sends folders, then entries, then history, and what a row points at before the row', () => {
    const order = uploadOrder(
      ['password_history:h', 'entry:ssh', 'entry:article', 'folder:child', 'entry:asset', 'entry:cred', 'folder:parent', 'other:x'],
      refs,
    );
    expect(order.indexOf('folder:parent')).toBeLessThan(order.indexOf('folder:child'));
    expect(order.indexOf('folder:child')).toBeLessThan(order.indexOf('entry:ssh'));
    expect(order.indexOf('entry:cred')).toBeLessThan(order.indexOf('entry:ssh'));
    expect(order.indexOf('entry:asset')).toBeLessThan(order.indexOf('entry:article'));
    expect(order.slice(-2)).toEqual(['password_history:h', 'other:x']);
    expect([...order].sort()).toEqual(['entry:article', 'entry:asset', 'entry:cred', 'entry:ssh', 'folder:child', 'folder:parent', 'other:x', 'password_history:h']);
  });

  it('keeps rows that point outside the batch where they are, and survives a cycle', () => {
    expect(uploadOrder(['entry:ssh'], refs)).toEqual(['entry:ssh']);
    const cyc = { folderParent: () => null, entryRefs: (id: string) => [id === 'a' ? 'b' : 'a'] };
    expect(uploadOrder(['entry:a', 'entry:b'], cyc).sort()).toEqual(['entry:a', 'entry:b']);
  });
});

describe('changedRows', () => {
  it('lists the named row and each content row the write touched, once', () => {
    expect(changedRows({
      type: 'folder',
      id: 'f1',
      rows: [
        { tbl: TBL.folders, rowId: 'f1' },
        { tbl: TBL.folders, rowId: 'f2' },
        { tbl: TBL.entries, rowId: 'e1' },
        { tbl: TBL.history, rowId: 'h1' },
        { tbl: TBL.meta, rowId: 'm' },
      ],
    })).toEqual([
      { type: 'folder', id: 'f1' },
      { type: 'folder', id: 'f2' },
      { type: 'entry', id: 'e1' },
      { type: 'password_history', id: 'h1' },
    ]);
  });

  it('is the named row alone when the write lists no rows', () => {
    expect(changedRows({ type: 'entry', id: 'e1' })).toEqual([{ type: 'entry', id: 'e1' }]);
  });
});

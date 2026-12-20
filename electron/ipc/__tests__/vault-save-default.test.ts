// @vitest-environment node
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultSavePath } from '../vault-save-default.js';

describe('where the new vault dialog starts', () => {
  it('is my-vault.conduit with no dir and no name, as it always was', () => {
    expect(defaultSavePath({})).toBe('my-vault.conduit');
  });

  it('is the dir given, when it is a full path', () => {
    expect(defaultSavePath({ defaultDir: '/cloud/Mine' })).toBe(path.join('/cloud/Mine', 'my-vault.conduit'));
    expect(defaultSavePath({ defaultDir: 'relative' })).toBe('my-vault.conduit');
  });

  it('carries the name asked for, which is the vault name too', () => {
    expect(defaultSavePath({ defaultName: 'My memories' })).toBe('My memories.conduit');
    expect(defaultSavePath({ defaultDir: '/cloud', defaultName: 'My memories' })).toBe(path.join('/cloud', 'My memories.conduit'));
  });

  it('keeps a name to one file name', () => {
    expect(defaultSavePath({ defaultName: '../../etc/passwd' })).toBe('passwd.conduit');
    expect(defaultSavePath({ defaultName: '   ' })).toBe('my-vault.conduit');
    expect(defaultSavePath({ defaultName: 42 })).toBe('my-vault.conduit');
    expect(defaultSavePath({ defaultName: 'a:b*c' })).toBe('abc.conduit');
  });
});

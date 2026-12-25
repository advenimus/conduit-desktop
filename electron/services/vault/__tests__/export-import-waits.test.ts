// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decryptAndPreview, exportVault, importIntoVault } from '../export-import.js';
import { ConduitVault } from '../vault.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-export-waits-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const file = () => path.join(dir, 'x.conduit-export');
const open = (name: string) => {
  const vault = new ConduitVault(path.join(dir, `${name}.conduit`));
  vault.initialize('pw-for-tests');
  return vault;
};
const withEntry = (name: string) => {
  const vault = open(name);
  vault.createEntry({ name: 'web-01', entry_type: 'ssh', host: 'h' });
  return vault;
};
const exportAll = (vault: ConduitVault) => exportVault(vault, { scope: 'full', passphrase: 'export-pass-1', outputPath: file() });

describe('an export or import while its key is being made', () => {
  it('leaves the app free', async () => {
    const vault = withEntry('src');
    for (const job of [() => exportAll(vault), () => decryptAndPreview(file(), 'export-pass-1'), () => importIntoVault(vault, file(), 'export-pass-1')]) {
      let othersRan = false;
      setImmediate(() => {
        othersRan = true;
      });
      await job();
      expect(othersRan).toBe(true);
    }
    vault.lock();
  });

  it('writes no file when the vault locks', async () => {
    const vault = withEntry('src');
    const exporting = exportAll(vault);
    vault.lock();
    await expect(exporting).rejects.toThrow('Vault must be unlocked to export');
    expect(fs.existsSync(file())).toBe(false);
  });

  it('imports nothing when the vault locks', async () => {
    const source = withEntry('src');
    await exportAll(source);
    source.lock();
    const vault = open('dst');
    const importing = importIntoVault(vault, file(), 'export-pass-1');
    vault.lock();
    await expect(importing).rejects.toThrow('Vault must be unlocked to import');
    vault.unlock('pw-for-tests');
    expect(vault.listEntries()).toEqual([]);
    vault.lock();
  });

  it('exports what the vault holds when the file is written', async () => {
    const vault = withEntry('src');
    const exporting = exportAll(vault);
    vault.createEntry({ name: 'web-02', entry_type: 'ssh', host: 'h' });
    expect(await exporting).toMatchObject({ entryCount: 2 });
    vault.lock();
  });
});

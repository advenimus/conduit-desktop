// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isAcceptableNewMasterPassword,
  masterPasswordTooShortMessage,
  MIN_MASTER_PASSWORD_LENGTH,
} from '../master-password-rules.js';

describe('the master password rule', () => {
  it('accepts a password of the minimum length and refuses a shorter one', () => {
    expect(isAcceptableNewMasterPassword('a'.repeat(MIN_MASTER_PASSWORD_LENGTH))).toBe(true);
    expect(isAcceptableNewMasterPassword('a'.repeat(MIN_MASTER_PASSWORD_LENGTH - 1))).toBe(false);
    expect(isAcceptableNewMasterPassword('')).toBe(false);
  });

  it('names the minimum in its message', () => {
    expect(masterPasswordTooShortMessage()).toContain(String(MIN_MASTER_PASSWORD_LENGTH));
  });

  it('is the one value the change-password window shows and checks', () => {
    const dialog = fs.readFileSync(path.resolve(__dirname, '../../../../src/components/vault/ChangePasswordDialog.tsx'), 'utf-8');
    expect(dialog).toContain('MIN_MASTER_PASSWORD_LENGTH');
    expect(dialog).not.toMatch(/MIN_PASSWORD_LENGTH\s*=\s*\d/);
  });
});

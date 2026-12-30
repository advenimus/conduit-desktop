import { describe, expect, it } from 'vitest';
import { judgeKeyStore, keyStoreNote, sessionCopyStep, teamKeyCopyStep, type KeyStoreVerdict } from '../key-store-rule.js';

const PROTECTED: KeyStoreVerdict = { usable: true, reason: 'ok', backend: 'gnome_libsecret' };
const WEAK: KeyStoreVerdict = { usable: false, reason: 'weak', backend: 'basic_text' };
const NO_KEY: KeyStoreVerdict = { usable: false, reason: 'no-key', backend: 'gnome_libsecret' };
const MISSING: KeyStoreVerdict = { usable: false, reason: 'unavailable', backend: 'unknown' };

describe('whether this computer has a key store that protects secrets', () => {
  it('macOS and Windows follow whether the OS store can encrypt, whatever backend is named', () => {
    expect(judgeKeyStore({ platform: 'darwin', available: true, backend: 'keychain' })).toEqual({ usable: true, reason: 'ok', backend: 'keychain' });
    expect(judgeKeyStore({ platform: 'win32', available: true, backend: 'basic_text' })).toEqual({ usable: true, reason: 'ok', backend: 'basic_text' });
    expect(judgeKeyStore({ platform: 'darwin', available: false, backend: 'keychain' })).toEqual({ usable: false, reason: 'unavailable', backend: 'keychain' });
    expect(judgeKeyStore({ platform: 'win32', available: false, backend: 'dpapi' })).toEqual({ usable: false, reason: 'unavailable', backend: 'dpapi' });
  });

  it('Linux protects only with one of the four system keyrings', () => {
    for (const backend of ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']) {
      expect(judgeKeyStore({ platform: 'linux', available: true, backend })).toEqual({ usable: true, reason: 'ok', backend });
    }
    for (const backend of ['basic_text', 'unknown', '', 'GNOME_LIBSECRET']) {
      expect(judgeKeyStore({ platform: 'linux', available: true, backend })).toEqual({ usable: false, reason: 'weak', backend });
    }
  });

  it('a store that cannot encrypt at all is unavailable before it is weak', () => {
    expect(judgeKeyStore({ platform: 'linux', available: false, backend: 'basic_text' })).toEqual({ usable: false, reason: 'unavailable', backend: 'basic_text' });
    expect(judgeKeyStore({ platform: 'linux', available: false, backend: 'gnome_libsecret' })).toEqual({ usable: false, reason: 'unavailable', backend: 'gnome_libsecret' });
  });

  it('other Unix systems follow the Linux rule', () => {
    expect(judgeKeyStore({ platform: 'freebsd', available: true, backend: 'basic_text' }).usable).toBe(false);
    expect(judgeKeyStore({ platform: 'freebsd', available: true, backend: 'kwallet6' }).usable).toBe(true);
  });
});

describe('the saved sign-in session at start', () => {
  it('opens a sealed copy where the key store protects it', () => {
    expect(sessionCopyStep(PROTECTED, 'sealed')).toBe('open');
  });

  it('removes an unsealed copy, wherever it is found', () => {
    expect(sessionCopyStep(PROTECTED, 'plain')).toBe('remove');
    expect(sessionCopyStep(WEAK, 'plain')).toBe('remove');
    expect(sessionCopyStep(MISSING, 'plain')).toBe('remove');
  });

  it('removes any copy where the key store does not protect it, so the user signs in again', () => {
    expect(sessionCopyStep(WEAK, 'sealed')).toBe('remove');
    expect(sessionCopyStep(MISSING, 'sealed')).toBe('remove');
  });

  it('keeps a sealed copy for a later start when the key store gave no key at this one, but not a copy anyone can open', () => {
    expect(sessionCopyStep(NO_KEY, 'sealed')).toBe('keep');
    expect(sessionCopyStep(NO_KEY, 'exposed')).toBe('remove');
    expect(sessionCopyStep(NO_KEY, 'plain')).toBe('remove');
    expect(sessionCopyStep(PROTECTED, 'exposed')).toBe('open');
  });

  it('does nothing when there is no copy', () => {
    expect(sessionCopyStep(PROTECTED, 'none')).toBe('nothing');
    expect(sessionCopyStep(WEAK, 'none')).toBe('nothing');
    expect(sessionCopyStep(MISSING, 'none')).toBe('nothing');
  });
});

describe('the saved team key at start', () => {
  it('opens a sealed copy where the key store protects it', () => {
    expect(teamKeyCopyStep(PROTECTED, 'sealed')).toBe('open');
  });

  it('seals an unsealed copy where the key store protects it, replacing the unsealed bytes', () => {
    expect(teamKeyCopyStep(PROTECTED, 'plain')).toBe('reseal');
  });

  it('holds an unsealed copy in memory for this run and removes the file where nothing protects it', () => {
    expect(teamKeyCopyStep(WEAK, 'plain')).toBe('hold-and-remove');
    expect(teamKeyCopyStep(MISSING, 'plain')).toBe('hold-and-remove');
  });

  it('under a weak store, a copy that opens was sealed weakly and goes; one that does not is kept for a keyring', () => {
    expect(teamKeyCopyStep(WEAK, 'sealed')).toBe('open-then-remove');
  });

  it('keeps a sealed copy it cannot open, since a keyring may open it on a later start', () => {
    expect(teamKeyCopyStep(MISSING, 'sealed')).toBe('keep');
  });

  it('when the key store gave no key at this start, keeps what it sealed and takes away what anyone can open', () => {
    expect(teamKeyCopyStep(NO_KEY, 'sealed')).toBe('keep');
    expect(teamKeyCopyStep(NO_KEY, 'exposed')).toBe('open-then-remove');
    expect(teamKeyCopyStep(NO_KEY, 'plain')).toBe('hold-and-remove');
    expect(teamKeyCopyStep(PROTECTED, 'exposed')).toBe('open');
  });

  it('does nothing when there is no copy', () => {
    expect(teamKeyCopyStep(PROTECTED, 'none')).toBe('nothing');
    expect(teamKeyCopyStep(WEAK, 'none')).toBe('nothing');
    expect(teamKeyCopyStep(MISSING, 'none')).toBe('nothing');
  });
});

describe('the note that says why nothing is saved', () => {
  it('is not shown where the key store protects secrets', () => {
    expect(keyStoreNote(PROTECTED, 'linux')).toBeNull();
    expect(keyStoreNote({ usable: true, reason: 'ok', backend: 'keychain' }, 'darwin')).toBeNull();
  });

  it('on Linux names the keyrings that fix it and what the user does each start', () => {
    const expected = {
      title: 'No system keyring found',
      message: "Conduit can't find a system keyring, such as GNOME Keyring or KWallet, so it saves no sign-in or keys on this computer. Sign in and unlock again each time Conduit starts.",
    };
    expect(keyStoreNote(WEAK, 'linux')).toEqual(expected);
    expect(keyStoreNote(MISSING, 'linux')).toEqual(expected);
  });

  it('when the store gave no key at this start, says what is saved is kept and how to get it back', () => {
    expect(keyStoreNote(NO_KEY, 'linux')).toMatchObject({ title: "Can't open the system keyring", message: expect.stringMatching(/What is sealed with that key is kept\. Quit Conduit, open it again, and unlock the keyring/) });
    expect(keyStoreNote(NO_KEY, 'darwin')).toMatchObject({ title: "Can't open the system keychain", message: expect.stringMatching(/open it again, and allow access/) });
    expect(keyStoreNote(NO_KEY, 'win32')).toMatchObject({ title: "Can't open the Windows credential store" });
  });

  it('on macOS and Windows names their own store', () => {
    expect(keyStoreNote(MISSING, 'darwin')).toEqual({
      title: "Can't use the system keychain",
      message: "Conduit can't use the system keychain right now, so it saves no sign-in or keys on this computer. Sign in and unlock again each time Conduit starts.",
    });
    expect(keyStoreNote(MISSING, 'win32')).toEqual({
      title: "Can't use the Windows credential store",
      message: "Conduit can't use the Windows credential store right now, so it saves no sign-in or keys on this computer. Sign in and unlock again each time Conduit starts.",
    });
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { listenAccess } from '../listen-access.js';

const PIPE = '\\\\.\\pipe\\conduit';
const SOCKET = '/Users/sam/Library/Application Support/conduit/conduit.sock';

describe('who the app listens to', () => {
  it('on Windows never opens the named pipe to every user, so other accounts keep the system\'s read-only default and cannot send a request', () => {
    expect(listenAccess(PIPE)).toEqual({
      options: { path: PIPE, readableAll: false, writableAll: false },
      ownerOnlyMode: null,
    });
  });

  it('on macOS and Linux never opens the socket to every user, and makes the socket file readable and writable by its owner only', () => {
    expect(listenAccess(SOCKET)).toEqual({
      options: { path: SOCKET, readableAll: false, writableAll: false },
      ownerOnlyMode: 0o600,
    });
  });
});

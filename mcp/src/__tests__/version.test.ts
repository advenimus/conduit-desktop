import { describe, expect, it } from 'vitest';
import { SERVER_VERSION, UNBUNDLED_VERSION } from '../version.js';

describe('SERVER_VERSION', () => {
  it('says the server was not built by the agent helper build when nothing set the app version', () => {
    expect(SERVER_VERSION).toBe(UNBUNDLED_VERSION);
  });
});

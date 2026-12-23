// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ptyEnv } from '../pty-env.js';

const parent = { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'stray-key-for-test' };

describe('the environment a terminal starts with', () => {
  it("adds the given variables to the app's own environment by default, as a shell expects", () => {
    expect(ptyEnv({ env: { CONDUIT_AGENT_TOKEN: 't1' } }, parent)).toEqual({ ...parent, CONDUIT_AGENT_TOKEN: 't1' });
    expect(ptyEnv({}, parent)).toEqual(parent);
  });

  it("is exactly the given variables when the app's own are not inherited", () => {
    expect(ptyEnv({ env: { PATH: '/bin', CONDUIT_AGENT_TOKEN: 't1' }, inheritEnv: false }, parent)).toEqual({ PATH: '/bin', CONDUIT_AGENT_TOKEN: 't1' });
    expect(ptyEnv({ inheritEnv: false }, parent)).toEqual({});
  });
});

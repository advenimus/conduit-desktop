// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SIGN_IN_WINDOW_MS, SignInRequests } from '../sign-in-handoff.js';

function requests() {
  let now = 1_000_000;
  let n = 0;
  const r = new SignInRequests(() => now, () => `state-${++n}`);
  return { r, advance: (ms: number) => (now += ms) };
}

describe('when a sign-in handed over by a link is taken without asking', () => {
  it('a sign-in this app opened in the last 10 minutes is taken when no one else is signed in', () => {
    const { r } = requests();
    const state = r.begin();
    expect(r.judge({ state, handoffUser: 'u1', signedInUser: null })).toBe('adopt');
    expect(r.judge({ state, handoffUser: 'u1', signedInUser: 'u1' })).toBe('adopt');
  });

  it('a link without a state is asked about, even right after this app opened a sign-in', () => {
    const { r } = requests();
    r.begin();
    expect(r.judge({ state: null, handoffUser: 'u1', signedInUser: null })).toBe('ask');
    expect(r.judge({ state: null, handoffUser: 'u1', signedInUser: 'u1' })).toBe('ask');
  });

  it('with no sign-in opened by this app, the user is asked', () => {
    const { r } = requests();
    expect(r.judge({ state: null, handoffUser: 'u1', signedInUser: null })).toBe('ask');
  });

  it('a sign-in opened more than 10 minutes ago is asked about', () => {
    const { r, advance } = requests();
    const state = r.begin();
    advance(SIGN_IN_WINDOW_MS + 1);
    expect(r.judge({ state: null, handoffUser: 'u1', signedInUser: null })).toBe('ask');
    expect(r.judge({ state, handoffUser: 'u1', signedInUser: null })).toBe('ask');
  });

  it('a different account than the one signed in is asked about', () => {
    const { r } = requests();
    const state = r.begin();
    expect(r.judge({ state, handoffUser: 'u2', signedInUser: 'u1' })).toBe('ask');
  });

  it('a state this app never gave out is refused', () => {
    const { r } = requests();
    r.begin();
    expect(r.judge({ state: 'forged', handoffUser: 'u1', signedInUser: null })).toBe('refuse');
    expect(r.judge({ state: 'forged', handoffUser: 'u1', signedInUser: 'u1' })).toBe('refuse');
  });

  it('a finished sign-in is used up', () => {
    const { r } = requests();
    const state = r.begin();
    r.finish();
    expect(r.judge({ state: null, handoffUser: 'u1', signedInUser: null })).toBe('ask');
    expect(r.judge({ state, handoffUser: 'u1', signedInUser: null })).toBe('refuse');
  });

  it('each sign-in gets its own state', () => {
    const { r } = requests();
    expect(r.begin()).not.toBe(r.begin());
  });
});

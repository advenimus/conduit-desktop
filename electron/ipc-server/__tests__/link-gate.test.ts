// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { linkGate } from '../link-gate.js';
import { appProof, helloLine, helperProof } from '../../services/agent-link/link-proof.js';

const KEY = '11'.repeat(32);
const OTHER_KEY = '22'.repeat(32);
const CHALLENGE = 'ab'.repeat(32);
const APP_CHALLENGE = 'cd'.repeat(32);

function request(link: unknown): string {
  return JSON.stringify({ type: 'ConnectionList', payload: {}, token: 't', link });
}

function greeted() {
  const step = linkGate(KEY, APP_CHALLENGE);
  step(helloLine(CHALLENGE).trim());
  return step;
}

describe('the agent link gate on each connection', () => {
  it("answers the helper's hello with the app's proof and a challenge of its own", () => {
    const step = linkGate(KEY, APP_CHALLENGE);
    const answer = step(helloLine(CHALLENGE).trim());
    expect(answer.kind).toBe('answer');
    expect(answer.kind === 'answer' && JSON.parse(answer.line)).toEqual({ type: 'LinkAnswer', proof: appProof(KEY, CHALLENGE), challenge: APP_CHALLENGE });
    expect(answer.kind === 'answer' && answer.line.endsWith('\n')).toBe(true);
  });

  it("passes on the request, without its proof, when the helper proves the app's challenge", () => {
    const step = greeted();
    expect(step(request(helperProof(KEY, APP_CHALLENGE)))).toEqual({
      kind: 'request',
      request: { type: 'ConnectionList', payload: {}, token: 't' },
    });
  });

  it('refuses a first line that is not a hello, as from a helper older than the app', () => {
    const step = linkGate(KEY, APP_CHALLENGE);
    expect(step(JSON.stringify({ type: 'ConnectionList', payload: {}, token: 't' }))).toEqual({
      kind: 'refuse',
      response: { type: 'Error', payload: { code: 'AGENT_LINK_REQUIRED', message: expect.stringMatching(/Restart the agent/) } },
    });
  });

  it('refuses a request proved with another key', () => {
    expect(greeted()(request(helperProof(OTHER_KEY, APP_CHALLENGE)))).toEqual({
      kind: 'refuse',
      response: { type: 'Error', payload: { code: 'AGENT_LINK_REFUSED', message: "Conduit only takes requests from an agent helper that holds this user's agent link key." } },
    });
  });

  it("refuses a request that repeats the app's own proof", () => {
    expect(greeted()(request(appProof(KEY, APP_CHALLENGE)))).toMatchObject({ kind: 'refuse', response: { payload: { code: 'AGENT_LINK_REFUSED' } } });
  });

  it("refuses a request that proves the helper's challenge instead of the app's", () => {
    expect(greeted()(request(helperProof(KEY, CHALLENGE)))).toMatchObject({ kind: 'refuse', response: { payload: { code: 'AGENT_LINK_REFUSED' } } });
  });

  it('refuses a request without a proof', () => {
    expect(greeted()(JSON.stringify({ type: 'ConnectionList', payload: {} }))).toMatchObject({ kind: 'refuse', response: { payload: { code: 'AGENT_LINK_REFUSED' } } });
  });

  it('refuses a request line that is not a JSON object', () => {
    expect(greeted()('{')).toEqual({ kind: 'refuse', response: { type: 'Error', payload: { code: 'PARSE_ERROR', message: 'The request is not a JSON object' } } });
    expect(greeted()('"text"')).toMatchObject({ kind: 'refuse', response: { payload: { code: 'PARSE_ERROR' } } });
    expect(greeted()('null')).toMatchObject({ kind: 'refuse', response: { payload: { code: 'PARSE_ERROR' } } });
  });

  it('uses a new challenge for each connection', () => {
    const first = linkGate(KEY)(helloLine(CHALLENGE).trim());
    const second = linkGate(KEY)(helloLine(CHALLENGE).trim());
    const challengeOf = (s: typeof first) => (s.kind === 'answer' ? JSON.parse(s.line).challenge : null);
    expect(challengeOf(first)).toMatch(/^[0-9a-f]{64}$/);
    expect(challengeOf(first)).not.toBe(challengeOf(second));
  });
});

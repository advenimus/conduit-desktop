// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  answerLine,
  appProof,
  helloLine,
  helperProof,
  isLinkValue,
  newChallenge,
  newLinkKey,
  parseHello,
  proofMatches,
  readAnswer,
} from '../link-proof.js';

const KEY = '11'.repeat(32);
const OTHER_KEY = '22'.repeat(32);
const CHALLENGE = 'ab'.repeat(32);
const APP_CHALLENGE = 'cd'.repeat(32);

describe('link values', () => {
  it('makes a new 32-byte key and challenge each time', () => {
    const keys = new Set([newLinkKey(), newLinkKey(), newLinkKey()]);
    const challenges = new Set([newChallenge(), newChallenge()]);
    expect(keys.size).toBe(3);
    expect(challenges.size).toBe(2);
    for (const v of [...keys, ...challenges]) expect(v).toMatch(/^[0-9a-f]{64}$/);
  });

  it('takes only 64 lowercase hex characters as a key, challenge or proof', () => {
    expect(isLinkValue(KEY)).toBe(true);
    expect(isLinkValue('1'.repeat(63))).toBe(false);
    expect(isLinkValue('1'.repeat(65))).toBe(false);
    expect(isLinkValue(`x${'1'.repeat(64)}`)).toBe(false);
    expect(isLinkValue(`${'1'.repeat(64)}x`)).toBe(false);
    expect(isLinkValue('AB'.repeat(32))).toBe(false);
    expect(isLinkValue(64)).toBe(false);
    expect(isLinkValue(null)).toBe(false);
    expect(isLinkValue([KEY])).toBe(false);
    expect(isLinkValue({ toString: () => KEY })).toBe(false);
  });
});

describe('proofs', () => {
  it('is an HMAC-SHA256 of the challenge under the link key, named for the side that answers', () => {
    const app = createHmac('sha256', Buffer.from(KEY, 'hex')).update(`conduit-agent-link/app/${CHALLENGE}`).digest('hex');
    const helper = createHmac('sha256', Buffer.from(KEY, 'hex')).update(`conduit-agent-link/helper/${CHALLENGE}`).digest('hex');
    expect(appProof(KEY, CHALLENGE)).toBe(app);
    expect(helperProof(KEY, CHALLENGE)).toBe(helper);
  });

  it('never lets one side answer for the other', () => {
    expect(appProof(KEY, CHALLENGE)).not.toBe(helperProof(KEY, CHALLENGE));
  });

  it('differs for another key or another challenge', () => {
    expect(appProof(OTHER_KEY, CHALLENGE)).not.toBe(appProof(KEY, CHALLENGE));
    expect(appProof(KEY, APP_CHALLENGE)).not.toBe(appProof(KEY, CHALLENGE));
  });

  it('matches only the exact expected proof', () => {
    const proof = appProof(KEY, CHALLENGE);
    expect(proofMatches(proof, proof)).toBe(true);
    expect(proofMatches(proof, appProof(OTHER_KEY, CHALLENGE))).toBe(false);
    expect(proofMatches(proof, proof.slice(0, 62))).toBe(false);
    expect(proofMatches(proof, proof.toUpperCase())).toBe(false);
    expect(proofMatches(proof, undefined)).toBe(false);
    expect(proofMatches(proof, 42)).toBe(false);
  });
});

describe('the hello line the helper sends first', () => {
  it('carries only the challenge, and reads back', () => {
    const line = helloLine(CHALLENGE);
    expect(line.endsWith('\n')).toBe(true);
    expect(JSON.parse(line)).toEqual({ type: 'LinkHello', challenge: CHALLENGE });
    expect(parseHello(line.trim())).toBe(CHALLENGE);
  });

  it('is not a hello unless it has the hello type and a valid challenge', () => {
    expect(parseHello(JSON.stringify({ type: 'LinkHello', challenge: 'short' }))).toBeNull();
    expect(parseHello(JSON.stringify({ type: 'ConnectionList', challenge: CHALLENGE }))).toBeNull();
    expect(parseHello(JSON.stringify({ type: 'ConnectionList', payload: {} }))).toBeNull();
    expect(parseHello('not json')).toBeNull();
    expect(parseHello('null')).toBeNull();
    expect(parseHello('"LinkHello"')).toBeNull();
  });
});

describe("the app's answer", () => {
  it("proves the helper's challenge and sends the app's own", () => {
    const line = answerLine(KEY, CHALLENGE, APP_CHALLENGE);
    expect(line.endsWith('\n')).toBe(true);
    expect(JSON.parse(line)).toEqual({ type: 'LinkAnswer', proof: appProof(KEY, CHALLENGE), challenge: APP_CHALLENGE });
    expect(readAnswer(KEY, CHALLENGE, line.trim())).toBe(APP_CHALLENGE);
  });

  it('is refused when made with another key', () => {
    expect(readAnswer(KEY, CHALLENGE, answerLine(OTHER_KEY, CHALLENGE, APP_CHALLENGE).trim())).toBeNull();
  });

  it('is refused when it answers another challenge', () => {
    expect(readAnswer(KEY, CHALLENGE, answerLine(KEY, APP_CHALLENGE, APP_CHALLENGE).trim())).toBeNull();
  });

  it("is refused when it gives the helper's side of the proof", () => {
    const line = JSON.stringify({ type: 'LinkAnswer', proof: helperProof(KEY, CHALLENGE), challenge: APP_CHALLENGE });
    expect(readAnswer(KEY, CHALLENGE, line)).toBeNull();
  });

  it('is refused without a valid challenge of its own, the answer type, or valid JSON', () => {
    const proof = appProof(KEY, CHALLENGE);
    expect(readAnswer(KEY, CHALLENGE, JSON.stringify({ type: 'LinkAnswer', proof, challenge: 'x' }))).toBeNull();
    expect(readAnswer(KEY, CHALLENGE, JSON.stringify({ type: 'LinkAnswer', proof }))).toBeNull();
    expect(readAnswer(KEY, CHALLENGE, JSON.stringify({ type: 'Success', proof, challenge: APP_CHALLENGE }))).toBeNull();
    expect(readAnswer(KEY, CHALLENGE, JSON.stringify({ type: 'Success', payload: {} }))).toBeNull();
    expect(readAnswer(KEY, CHALLENGE, '{')).toBeNull();
    expect(readAnswer(KEY, CHALLENGE, 'null')).toBeNull();
  });
});

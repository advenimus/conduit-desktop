/**
 * Proof that both ends of the agent link belong to the same user. The app writes a fresh random key to
 * a file only that user can read; each side then answers the other's random challenge with an HMAC of
 * it under that key, so the helper sends nothing until the app has proved it holds the key.
 * This file exists twice, in mcp/src/agent-link and electron/services/agent-link, because the MCP and
 * main-process builds cannot share a source file. A test keeps the two copies byte for byte equal: edit both.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const VALUE_BYTES = 32;
const LINK_VALUE = /^[0-9a-f]{64}$/;
const HELLO = 'LinkHello';
const ANSWER = 'LinkAnswer';

export function newLinkKey(): string {
  return randomBytes(VALUE_BYTES).toString('hex');
}

export function newChallenge(): string {
  return randomBytes(VALUE_BYTES).toString('hex');
}

/** A key, challenge or proof: 32 bytes as lowercase hex. */
export function isLinkValue(value: unknown): value is string {
  return typeof value === 'string' && LINK_VALUE.test(value);
}

function proof(key: string, side: 'app' | 'helper', challenge: string): string {
  return createHmac('sha256', Buffer.from(key, 'hex')).update(`conduit-agent-link/${side}/${challenge}`).digest('hex');
}

export function appProof(key: string, challenge: string): string {
  return proof(key, 'app', challenge);
}

export function helperProof(key: string, challenge: string): string {
  return proof(key, 'helper', challenge);
}

export function proofMatches(expected: string, given: unknown): boolean {
  if (!isLinkValue(given)) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(given, 'hex'));
}

/** A line's fields; any JSON that is not an object simply has none of them. */
function parseFields(line: string): Readonly<Record<string, unknown>> | null {
  try {
    return JSON.parse(line) as Readonly<Record<string, unknown>> | null;
  } catch {
    return null;
  }
}

/** The helper's first line: its challenge, and nothing else. */
export function helloLine(challenge: string): string {
  return `${JSON.stringify({ type: HELLO, challenge })}\n`;
}

/** The helper's challenge, or null when the line is not a hello. */
export function parseHello(line: string): string | null {
  const hello = parseFields(line);
  return hello?.type === HELLO && isLinkValue(hello.challenge) ? hello.challenge : null;
}

/** The app's reply to a hello: its proof for the helper's challenge, and a challenge of its own. */
export function answerLine(key: string, challenge: string, appChallenge: string): string {
  return `${JSON.stringify({ type: ANSWER, proof: appProof(key, challenge), challenge: appChallenge })}\n`;
}

/** The app's challenge when the line proves the app holds the key, else null. */
export function readAnswer(key: string, challenge: string, line: string): string | null {
  const answer = parseFields(line);
  if (answer?.type !== ANSWER || !isLinkValue(answer.challenge)) return null;
  return proofMatches(appProof(key, challenge), answer.proof) ? answer.challenge : null;
}

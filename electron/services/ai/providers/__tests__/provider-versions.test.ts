// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OLDEST_VERSIONS, TESTED_VERSIONS, judgeVersion, readVersion } from '../provider-versions.js';

describe('which provider versions Conduit supports', () => {
  it('reads the version each program prints', () => {
    expect(readVersion('2.1.335 (Claude Code)\n')).toBe('2.1.335');
    expect(readVersion('codex-cli 0.173.0\n')).toBe('0.173.0');
    expect(readVersion('something else')).toBeNull();
  });

  it('calls the tested version supported', () => {
    expect(judgeVersion('claude', '2.1.335')).toBe('tested');
    expect(judgeVersion('codex', '0.173.0')).toBe('tested');
  });

  it("supports Claude Code from its stable channel's version up to the recorded one", () => {
    expect(OLDEST_VERSIONS.claude).toBe('2.1.332');
    expect(judgeVersion('claude', '2.1.332')).toBe('tested');
    expect(judgeVersion('claude', '2.1.334')).toBe('tested');
  });

  it('calls a version older than the oldest supported one too old, comparing each part as a number', () => {
    expect(judgeVersion('claude', '2.1.331')).toBe('too-old');
    expect(judgeVersion('claude', '2.0.999')).toBe('too-old');
    expect(judgeVersion('claude', '1.9.400')).toBe('too-old');
    expect(judgeVersion('codex', '0.99.0')).toBe('too-old');
  });

  it('calls a newer version untested', () => {
    expect(judgeVersion('claude', '2.1.336')).toBe('newer');
    expect(judgeVersion('claude', '2.2.0')).toBe('newer');
    expect(judgeVersion('codex', '1.0.0')).toBe('newer');
  });

  it('cannot judge a version it could not read', () => {
    expect(judgeVersion('claude', null)).toBe('unknown');
  });

  it('match the versions the provider stand-ins were recorded with', () => {
    const file = path.resolve(__dirname, '../../../../../scripts/provider-stand-ins/versions.json');
    const recorded = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(TESTED_VERSIONS.claude).toBe(readVersion(recorded.claude.claudeCodeVersion));
    expect(TESTED_VERSIONS.codex).toBe(readVersion(recorded.codex.codexVersion));
  });

  it('never supports a version older than the oldest one it was checked with', () => {
    expect(OLDEST_VERSIONS.codex).toBe(TESTED_VERSIONS.codex);
    expect(judgeVersion('claude', OLDEST_VERSIONS.claude)).toBe('tested');
  });
});

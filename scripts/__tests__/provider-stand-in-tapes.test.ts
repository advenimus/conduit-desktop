// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

type Shapes = Record<string, string[]>;
interface Versions { claude: { claudeCodeVersion: string; agentSdkVersion: string }; codex: { codexVersion: string } }
const { computeShapes, readShapes, diffShapes } = (await import('../provider-stand-ins/shapes.mjs' as string)) as {
  computeShapes(): Shapes;
  readShapes(): Shapes;
  diffShapes(reviewed: Shapes, current: Shapes): string[];
};
const { pinnedVersions } = (await import('../provider-stand-ins/errors.mjs' as string)) as { pinnedVersions(): Versions };
const claudeTapes = (await import('../provider-stand-ins/claude/tape.mjs' as string)) as {
  RECORDED_LATER: Record<string, string>;
  listClaudeTapes(): string[];
  loadClaudeTape(name: string): { header: Record<string, unknown>; constructed: boolean };
  segmentTape(tape: unknown): Array<{ turns: unknown[][] }>;
};
const codexTapes = (await import('../provider-stand-ins/codex/tape.mjs' as string)) as {
  listCodexTapes(): string[];
  loadCodexTape(name: string): { header: Record<string, unknown> };
};

const temp: string[] = [];
afterEach(() => {
  for (const dir of temp.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface TapeHeader {
  codex?: string;
  data: { claudeCodeVersion?: string };
}

function copyWithHeader(source: string, change: (header: TapeHeader) => void): string {
  const [first, ...rest] = fs.readFileSync(source, 'utf8').split('\n');
  const header = JSON.parse(first);
  change(header);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-tape-'));
  temp.push(dir);
  const file = path.join(dir, path.basename(source));
  fs.writeFileSync(file, [JSON.stringify(header), ...rest].join('\n'));
  return file;
}

const here = path.dirname(new URL(import.meta.url).pathname);
const tapeFile = (provider: string, name: string) => path.join(here, '..', 'provider-stand-ins', provider, 'tapes', `${name}.jsonl`);

describe('provider recordings', () => {
  it('are stamped with the Claude Code and Agent SDK versions the installed SDK pins', () => {
    const sdk = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'), 'utf8')) as { version: string; claudeCodeVersion: string };
    expect(pinnedVersions().claude).toEqual({ agentSdkVersion: sdk.version, claudeCodeVersion: sdk.claudeCodeVersion });
    const later = claudeTapes.RECORDED_LATER;
    for (const name of claudeTapes.listClaudeTapes()) expect([name, claudeTapes.loadClaudeTape(name).header.claudeCodeVersion]).toEqual([name, later[name] ?? sdk.claudeCodeVersion]);
    expect(Object.keys(later).sort()).toEqual(['killed-with-waiting', 'restart-with-waiting', 'stop-then-replies', 'stop-with-waiting', 'waiting-read-mid-reply', 'waiting-runs-after-reply']);
  });

  it('fail loudly when a recording carries another version stamp', () => {
    const claude = copyWithHeader(tapeFile('claude', 'mode-ask'), (h) => (h.data.claudeCodeVersion = '2.1.400'));
    expect(() => claudeTapes.loadClaudeTape(claude)).toThrow('was made with Claude Code 2.1.400 and Agent SDK 0.3.335, but the stand-ins are pinned to Claude Code 2.1.335');
    const later = copyWithHeader(tapeFile('claude', 'stop-with-waiting'), (h) => (h.data.claudeCodeVersion = '2.1.335'));
    expect(() => claudeTapes.loadClaudeTape(later)).toThrow('was made with Claude Code 2.1.335 and Agent SDK 0.3.335, but the stand-ins are pinned to Claude Code 2.1.358');
    const codex = copyWithHeader(tapeFile('codex', 'stream-reply'), (h) => (h.codex = 'codex-cli 0.180.0'));
    expect(() => codexTapes.loadCodexTape(codex)).toThrow('was made with codex-cli 0.180.0, but the stand-ins are pinned to codex-cli 0.173.0');
  });

  it('every Codex recording carries the pinned Codex version', () => {
    for (const name of codexTapes.listCodexTapes()) expect(codexTapes.loadCodexTape(name).header.codex).toBe('codex-cli 0.173.0');
  });

  it('match the reviewed message shapes', () => {
    expect(diffShapes(readShapes(), computeShapes())).toEqual([]);
  });

  it('report a changed shape field by field', () => {
    const reviewed = { 'claude result/success': ['result', 'session_id'], 'codex in notification turn/completed': ['threadId'] };
    const current = { 'claude result/success': ['result', 'session_uuid'], 'codex in notification turn/finished': ['threadId'] };
    expect(diffShapes(reviewed, current)).toEqual([
      'claude result/success: field gone session_id',
      'claude result/success: new field session_uuid',
      'message kind gone: codex in notification turn/completed',
      'new message kind: codex in notification turn/finished',
    ]);
  });

  it('cover approvals per mode, resume, fork rewind and a process dying mid-approval for both providers', () => {
    const claude = claudeTapes.listClaudeTapes();
    const codex = codexTapes.listCodexTapes();
    for (const name of ['mode-ask', 'mode-ask-for-changes', 'mode-full-auto', 'ask-allow-deny', 'resume-after-restart', 'fork-rewind', 'process-dies-mid-approval']) {
      expect(claude).toContain(name);
    }
    for (const name of ['approval-ask-every-time', 'approval-reads-run-writes-ask', 'approval-full-auto', 'resume-part1', 'resume-part2', 'fork-rewind', 'process-dies-mid-approval-part1', 'process-dies-mid-approval-part2']) {
      expect(codex).toContain(name);
    }
    const dying = claudeTapes.segmentTape(claudeTapes.loadClaudeTape('process-dies-mid-approval'));
    expect(dying.map((s) => s.turns.length)).toEqual([1, 1]);
  });

  it('mark every constructed recording as constructed', () => {
    expect(claudeTapes.loadClaudeTape('error-result').constructed).toBe(true);
    expect(claudeTapes.loadClaudeTape('signed-out').constructed).toBe(true);
    expect(claudeTapes.loadClaudeTape('restart-mid-approval').constructed).toBe(true);
    expect(claudeTapes.loadClaudeTape('stop-then-replies').constructed).toBe(true);
    expect(claudeTapes.loadClaudeTape('restart-with-waiting').constructed).toBe(true);
    expect(claudeTapes.loadClaudeTape('mode-ask').constructed).toBe(false);
  });
});

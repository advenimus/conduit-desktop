// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

interface Scenario { id: string; pending?: string }
interface Suite { id: string; optIn?: boolean; scenarios: Scenario[] }

const REPO = path.resolve(__dirname, '..', '..');
const { loadSuites } = (await import('../verify/run.mjs' as string)) as { loadSuites(): Promise<Suite[]> };
const suites = await loadSuites();
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), 'utf8');

const SKILLS: Record<string, string[]> = {
  'verify-agents': ['approvals', 'external-agents'],
  'verify-chats': ['chats'],
  'verify-data': ['backup', 'copies', 'lifecycle', 'password', 'resilience', 'startup'],
  'verify-mcp': ['mcp'],
  'verify-ownership': ['ownership'],
  'verify-pairing': ['pairing'],
  'verify-scheduled': ['scheduled'],
  'verify-sync': ['sync'],
  'verify-trust': ['trust'],
};

describe('the live verify docs match the suites', () => {
  it('README lists every suite with its real scenario count', () => {
    const rows = [...read('scripts/verify/README.md').matchAll(/^\| `([a-z-]+)`(?: \(opt-in\))? \| (\d+)/gm)].map((m) => [m[1], Number(m[2])]);
    expect(Object.fromEntries(rows)).toEqual(Object.fromEntries(suites.map((s) => [s.id, s.scenarios.length])));
  });

  it('the full-run skill names the real total of default scenarios', () => {
    const total = suites.filter((s) => !s.optIn).reduce((n, s) => n + s.scenarios.length, 0);
    expect(read('.claude/skills/verify/SKILL.md')).toContain(`${total} scenarios`);
  });

  it('the full-run skill has Pending lines only while a scenario is pending', () => {
    const anyPending = suites.some((s) => s.scenarios.some((sc) => sc.pending));
    expect(/^- Pending:/m.test(read('.claude/skills/verify/SKILL.md'))).toBe(anyPending);
  });

  for (const [skill, ids] of Object.entries(SKILLS)) {
    it(`${skill} names each of its scenarios and marks none pending that runs`, () => {
      const text = read(`.claude/skills/${skill}/SKILL.md`);
      const scenarios = suites.filter((s) => ids.includes(s.id)).flatMap((s) => s.scenarios);
      expect(scenarios.filter((sc) => !text.includes(`\`${sc.id}\``)).map((sc) => sc.id)).toEqual([]);
      const pendingRows = [...text.matchAll(/^\| (?:`[a-z-]+` \| )?`([a-z0-9-]+)` \| pending \|/gm)].map((m) => m[1]);
      const stillPending = new Set(scenarios.filter((sc) => sc.pending).map((sc) => sc.id));
      expect(pendingRows.filter((id) => !stillPending.has(id))).toEqual([]);
    });
  }
});

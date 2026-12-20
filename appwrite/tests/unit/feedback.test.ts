import { describe, expect, it } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { u, World } from './harness.ts';
import { ins } from './requests.ts';

const feedback = (who: string, extra: Record<string, unknown> = {}): ApiRequest =>
  ins('feedback_submissions', {
    id: u(`fb:${who}`), user_id: u(who), user_email: 'ceo@plan.test', type: 'bug', title: 't', description: 'd', ...extra,
  });

describe('feedback submissions', () => {
  it('carry the sender\'s own confirmed address', async () => {
    const w = await World.create();
    await w.mkUser('alice');
    await w.mkUser('bob');
    await w.ok('alice', feedback('alice'));
    expect(await w.row('feedback_submissions', { id: u('fb:alice') })).toMatchObject({ user_email: 'alice@plan.test' });
    w.unverified.add('bob');
    await w.ok('bob', feedback('bob'));
    expect(await w.row('feedback_submissions', { id: u('fb:bob') })).toMatchObject({ user_email: '' });
  });

  it('attach only files from the sender\'s own folder', async () => {
    const w = await World.create();
    await w.mkUser('alice');
    await w.mkUser('bob');
    const mine = `${u('alice')}/2026-10-14-logs.txt`;
    const theirs = `${u('bob')}/2026-10-14-logs.txt`;
    expect(await w.err('alice', feedback('alice', { log_file_path: theirs }))).toMatch(/^42501/);
    expect(await w.err('alice', feedback('alice', { screenshot_paths: [`${u('alice')}/a.png`, `${u('bob')}/b.png`] }))).toMatch(/^42501/);
    expect(await w.err('alice', feedback('alice', { log_file_path: `${u('alice')}x/logs.txt` }))).toMatch(/^42501/);
    await w.ok('alice', feedback('alice', { log_file_path: mine, screenshot_paths: [`${u('alice')}/a.png`] }));
    expect(w.effects.filter((e) => e.kind === 'feedback')).toHaveLength(1);
  });
});

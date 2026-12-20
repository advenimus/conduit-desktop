// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import type { ConduitClient } from '../../ipc-client.js';
import { kbImportNotes, kbRead, kbSearch, kbWrite } from '../knowledge.js';

function client(article: Record<string, unknown>) {
  const kbRequest = vi.fn(async (type: string, payload: Record<string, unknown>) => (type === 'KbRead' ? article : { ok: true, type, payload }));
  return { kbRequest, c: { kbRequest } as unknown as ConduitClient };
}

describe('knowledge tools', () => {
  // The app masks bodies and snippets before they reach the MCP server and restores tokens on write.
  it('kb_read passes the article on as the app sent it', async () => {
    const { c } = client({ content: 'old: [SECRET_1] new: {{secret:11111111-2222-4333-8444-555555555555|x}}' });
    const out = (await kbRead(c, { article_id: 'a' })) as { content: string };
    expect(out.content).toBe('old: [SECRET_1] new: {{secret:11111111-2222-4333-8444-555555555555|x}}');
  });

  it('kb_search passes the results on as the app sent them', async () => {
    const kbRequest = vi.fn(async () => ({ results: [{ id: 'a', snippet: 'pw [SECRET_1]' }] }));
    const out = (await kbSearch({ kbRequest } as unknown as ConduitClient, { query: 'pw' })) as { results: Array<{ snippet: string }> };
    expect(out.results[0].snippet).toBe('pw [SECRET_1]');
  });

  it('kb_write applies edits to the body as the app sent it and keeps its tokens', async () => {
    const { c, kbRequest } = client({ content: 'root: [SECRET_1]\nport 22' });
    const out = (await kbWrite(c, { article_id: 'a', edits: [{ old_string: 'port 22', new_string: 'port 2222' }], reason: 'moved' })) as Record<string, unknown>;
    expect(kbRequest).toHaveBeenLastCalledWith('KbWrite', { article_id: 'a', reason: 'moved', content: 'root: [SECRET_1]\nport 2222' });
    expect(out.replacements).toBe(1);
  });

  it('kb_write sends a full rewrite of an article straight through', async () => {
    const { c, kbRequest } = client({});
    await kbWrite(c, { article_id: 'a', content: 'root: [SECRET_1]' });
    expect(kbRequest).toHaveBeenCalledTimes(1);
    expect(kbRequest).toHaveBeenLastCalledWith('KbWrite', { article_id: 'a', content: 'root: [SECRET_1]' });
  });

  it('kb_write passes a create straight through and refuses edits without an article', async () => {
    const { c, kbRequest } = client({});
    await kbWrite(c, { scope: 'vault', kind: 'playbook', title: 'Patch', content: 'x' });
    expect(kbRequest).toHaveBeenLastCalledWith('KbWrite', { scope: 'vault', kind: 'playbook', title: 'Patch', content: 'x' });
    await expect(kbWrite(c, { edits: [] })).rejects.toThrow(/article_id/);
  });

  it('kb_import_notes sends [SECRET_n] tokens for the app to restore from the notes', async () => {
    const { c, kbRequest } = client({});
    await kbImportNotes(c, { entry_id: 'e', articles: [{ title: 'Access', kind: 'facts', content: 'admin: [SECRET_1]' }] });
    expect(kbRequest).toHaveBeenLastCalledWith('KbImportNotes', { entry_id: 'e', articles: [{ title: 'Access', kind: 'facts', content: 'admin: [SECRET_1]' }] });
  });
});

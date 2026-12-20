// @vitest-environment node
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { inCheckedDocument, PAGE_CHANGED } from '../page-document.js';

class Contents extends EventEmitter {
  url = 'https://a.example/';
  loading = false;
  destroyed = false;
  isDestroyed = () => this.destroyed;
  getURL = () => this.url;
  isLoadingMainFrame = () => this.loading;
}

const outcome = (run: Promise<unknown>) => run.then((value) => ({ value }), (err: Error) => ({ error: err.message }));

describe('a page script run in the document it was checked on', () => {
  it('runs at once while nothing loads', async () => {
    const contents = new Contents();
    expect(await inCheckedDocument(contents, () => 1, async () => 'ran')).toBe('ran');
  });

  it('runs nothing, and says so, once another document came in while it waited', async () => {
    const contents = new Contents();
    let document = 1;
    let ran = false;
    contents.loading = true;
    const run = outcome(inCheckedDocument(contents, () => document, async () => void (ran = true)));
    document = 2;
    contents.loading = false;
    contents.emit('did-stop-loading');
    expect(await run).toEqual({ error: PAGE_CHANGED });
    expect(ran).toBe(false);
  });

  it('keeps waiting while the tab has no page yet, and runs nothing once the tab is gone', async () => {
    const contents = new Contents();
    contents.url = '';
    let ran = false;
    const run = outcome(inCheckedDocument(contents, () => 1, async () => void (ran = true)));
    contents.emit('did-stop-loading');
    await Promise.resolve();
    contents.destroyed = true;
    contents.emit('destroyed');
    expect(await run).toEqual({ error: PAGE_CHANGED });
    expect(ran).toBe(false);
    expect(contents.listenerCount('did-stop-loading') + contents.listenerCount('destroyed')).toBe(0);
  });
});

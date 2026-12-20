// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { capturePageReliably, CAPTURE_TIMEOUT_MS, type CapturableContents } from '../capture.js';

const IMAGE = { isEmpty: () => false, tag: 'frame' };
const SURFACE_GONE = new Error('Current display surface not available for capture');

function contents(captures: Array<() => Promise<unknown>>, opts: { attached?: boolean } = {}) {
  const calls: string[] = [];
  let attached = opts.attached ?? false;
  const wc: CapturableContents<typeof IMAGE> = {
    capturePage: () => {
      calls.push('capturePage');
      const next = captures.shift();
      if (!next) throw new Error('unexpected capture');
      return next() as Promise<typeof IMAGE>;
    },
    debugger: {
      isAttached: () => attached,
      attach: () => {
        calls.push('attach');
        attached = true;
      },
      detach: () => {
        calls.push('detach');
        attached = false;
      },
      sendCommand: async (method: string) => {
        calls.push(method);
        return { data: '' };
      },
    },
  };
  return { wc, calls };
}

describe('capturePageReliably', () => {
  it('returns the captured frame', async () => {
    const { wc } = contents([async () => IMAGE]);
    await expect(capturePageReliably(wc)).resolves.toBe(IMAGE);
  });

  it('gives up with a clear error when a capture never answers', async () => {
    vi.useFakeTimers();
    try {
      const { wc } = contents([() => new Promise(() => undefined)]);
      const result = capturePageReliably(wc);
      const settled = expect(result).rejects.toThrow(/did not finish within 5 s/);
      await vi.advanceTimersByTimeAsync(CAPTURE_TIMEOUT_MS);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws one frame through the DevTools screenshot, then captures again, when the surface is not available', async () => {
    const { wc, calls } = contents([() => Promise.reject(SURFACE_GONE), async () => IMAGE]);
    await expect(capturePageReliably(wc)).resolves.toBe(IMAGE);
    expect(calls).toEqual(['capturePage', 'attach', 'Page.captureScreenshot', 'detach', 'capturePage']);
  });

  it('leaves a debugger someone else attached in place', async () => {
    const { wc, calls } = contents([() => Promise.reject(SURFACE_GONE), async () => IMAGE], { attached: true });
    await expect(capturePageReliably(wc)).resolves.toBe(IMAGE);
    expect(calls).toEqual(['capturePage', 'Page.captureScreenshot', 'capturePage']);
  });

  it('tries the fallback only once', async () => {
    const { wc, calls } = contents([() => Promise.reject(SURFACE_GONE), () => Promise.reject(SURFACE_GONE)]);
    await expect(capturePageReliably(wc)).rejects.toThrow(/surface not available/);
    expect(calls.filter((c) => c === 'capturePage')).toHaveLength(2);
  });

  it('does not retry other failures', async () => {
    const { wc, calls } = contents([() => Promise.reject(new Error('Object has been destroyed'))]);
    await expect(capturePageReliably(wc)).rejects.toThrow(/destroyed/);
    expect(calls).toEqual(['capturePage']);
  });

  it('puts the timeout on the retry and on the DevTools screenshot too', async () => {
    vi.useFakeTimers();
    try {
      const { wc } = contents([() => Promise.reject(SURFACE_GONE), () => new Promise(() => undefined)]);
      const result = capturePageReliably(wc);
      const settled = expect(result).rejects.toThrow(/did not finish within 5 s/);
      await vi.advanceTimersByTimeAsync(CAPTURE_TIMEOUT_MS);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });
});

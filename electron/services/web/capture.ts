/**
 * A web view's screenshot that cannot hang an agent call. A page in a window that was never shown
 * can report its surface as not available until something draws a frame; one DevTools screenshot
 * draws it, then the capture is tried once more.
 */

export const CAPTURE_TIMEOUT_MS = 5_000;

export interface CapturableContents<I> {
  capturePage(): Promise<I>;
  readonly debugger: {
    isAttached(): boolean;
    attach(protocolVersion?: string): void;
    detach(): void;
    sendCommand(method: string, params?: object): Promise<unknown>;
  };
}

const SURFACE_NOT_AVAILABLE = /surface not available/i;

function withTimeout<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not finish within ${CAPTURE_TIMEOUT_MS / 1000} s`)), CAPTURE_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function drawOneFrame<I>(wc: CapturableContents<I>): Promise<void> {
  const ours = !wc.debugger.isAttached();
  if (ours) wc.debugger.attach('1.3');
  try {
    await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' });
  } finally {
    if (ours && wc.debugger.isAttached()) wc.debugger.detach();
  }
}

export async function capturePageReliably<I>(wc: CapturableContents<I>): Promise<I> {
  try {
    return await withTimeout(wc.capturePage(), 'The page screenshot');
  } catch (err) {
    if (!(err instanceof Error) || !SURFACE_NOT_AVAILABLE.test(err.message)) throw err;
  }
  await withTimeout(drawOneFrame(wc), 'Drawing the page for a screenshot');
  return withTimeout(wc.capturePage(), 'The page screenshot');
}

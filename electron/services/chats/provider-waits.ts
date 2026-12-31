// How long Conduit waits for a provider: no longer than a limit, and not past the user's Stop.

/** What `work` gives, or null when it takes longer than `limitMs`; rejects as it does. */
export async function within<T>(work: Promise<T>, limitMs: number): Promise<{ readonly value: T } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limitMs);
  });
  try {
    return await Promise.race([work.then((value) => ({ value })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** What `work` gives, unless the user stops the message first: that rejects at once, however long `work` takes. */
export async function unlessStopped<T>(work: Promise<T>, stopped: AbortSignal | undefined): Promise<T> {
  if (!stopped) return work;
  let leave = () => {};
  const left = new Promise<never>((_, reject) => {
    leave = () => reject(stopped.reason);
  });
  stopped.addEventListener('abort', leave, { once: true });
  if (stopped.aborted) leave();
  try {
    return await Promise.race([work, left]);
  } finally {
    stopped.removeEventListener('abort', leave);
  }
}

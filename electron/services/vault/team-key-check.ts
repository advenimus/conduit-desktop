/** A stale team vault must be opened again before another sync can start. */
export const KEY_CHANGED = 'The team vault key changed. Close and reopen the vault to sync your pending edits.';

export function staleKey(err: unknown): boolean {
  // Concurrent SQL writes also report 40001. Only the key-specific hint requires reopening.
  return typeof err === 'object' && err !== null && 'code' in err && err.code === '40001'
    && 'hint' in err && err.hint === 'vault_key_stale';
}

/**
 * Realtime sends raw table rows without the key version. Check the version after each group
 * arrives. A row arriving during that check belongs to the next group, even during a rotation.
 */
export function checkedBatches<T>(
  current: () => Promise<boolean>,
  apply: (item: T) => void,
  failed: (err: unknown) => void,
): (item: T) => void {
  let pending: T[] = [];
  let running = false;
  const flush = async () => {
    while (pending.length) {
      const batch = pending;
      pending = [];
      try {
        if (await current()) {
          for (const item of batch) apply(item);
        }
      } catch (err) {
        failed(err);
      }
    }
    running = false;
  };
  return (item) => {
    pending.push(item);
    if (running) return;
    running = true;
    queueMicrotask(() => void flush());
  };
}

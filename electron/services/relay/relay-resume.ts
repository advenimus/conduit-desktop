/**
 * Tells relay links the computer woke. Timers and the forward-only clock do not run while macOS or
 * Linux sleeps, so a link's spans (the live answer's grace, the next refresh) say nothing about time
 * slept: after a wake a link serves again only once the server says it is live (relay-link.ts).
 */

const listeners = new Set<() => void>();

/** Hears every wake; returns a stop. */
export function onSystemResume(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The computer woke (Electron's powerMonitor 'resume'). */
export function systemResumed(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (err) {
      console.error('[relay] a link could not take the wake', { name: err instanceof Error ? err.name : 'Error' });
    }
  }
}

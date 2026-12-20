// The memory limits the main process enforces (electron/services/memory), as the agent is told them.
// A main-process test holds these equal to the enforced values.

export const MEMORY_TEXT_MAX = 300;
export const LOAD_CAP = 4000;
export const STALE_DAYS = 180;

/** A count as the texts write it: 4,000. */
export const asCount = (n: number): string => n.toLocaleString('en-US');

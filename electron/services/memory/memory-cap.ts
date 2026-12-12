/** How much memory text a chat loads at most (spec M4.3), and what Settings warns about. Pure. */

export const MEMORY_LOAD_CAP = 4000;

/** Characters the way a memory's own limit counts them. */
export const lengthOf = (text: string): number => Array.from(text).length;

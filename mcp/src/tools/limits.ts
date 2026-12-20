/**
 * Limits the app's request check (electron/ipc-server/request-shapes.ts) holds every request to,
 * stated in the tools' input schemas so a call over a limit is refused before it is sent, with the
 * tool's own argument name. A test keeps the two in step.
 */

/** A session, entry, tab or credential id. */
export const ID = { minLength: 1 } as const;

/** A point or distance in screenshot or viewport pixels. */
export const COORDINATE = { minimum: -1_000_000, maximum: 1_000_000 } as const;

/** A screen width or height in pixels. */
export const PIXELS = { minimum: 1, maximum: 32_768 } as const;

export const IMAGE_QUALITY = { type: 'integer', minimum: 1, maximum: 100 } as const;

export const IMAGE_FORMATS = ['png', 'jpeg'] as const;
export const MOUSE_BUTTONS = ['left', 'right', 'middle'] as const;
export const KEY_ACTIONS = ['press', 'down', 'up'] as const;

/** The longest wait a Node timer keeps; a longer one fires at once. */
export const TIMER_MS = { minimum: 0, maximum: 2_147_483_647 } as const;

/** A key name ("Enter", "F1") or the character it types (" ", "a"). */
export const KEY = { minLength: 1, maxLength: 64 } as const;

export const MODIFIERS = { type: 'array', items: { type: 'string', maxLength: 32 }, maxItems: 16 } as const;

export const TAGS = { type: 'array', items: { type: 'string', maxLength: 256 }, maxItems: 500 } as const;

/** Short settings the app reads by name, such as a shell or an auth method. */
export const SETTING = { maxLength: 32 } as const;

/** A kind of entry, or a key curve. */
export const KIND = { maxLength: 64 } as const;

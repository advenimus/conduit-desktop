/** Hides the stored secrets in a text an agent will read. It finds only whole ones and whole lines of a key file, so it comes before any cut. */
export type HideSecrets = (text: string) => string;

export const HIDE_NOTHING: HideSecrets = (text) => text;

/** Read beyond the place where a text is cut, so a stored secret that lies across it, a key file too, is still whole. */
export const ROOM_FOR_SECRET = 16_000;

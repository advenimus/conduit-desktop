/** Joins class names. It does not merge them: of two classes for the same property the stylesheet's order decides, not the order here, so give an element only one. */
export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

/** Colors answer in --c-motion-fast. Not transition-colors: in Tailwind v4 it also fades outline-color, so a new focus ring would fade in from the text color. */
export const COLOR_TRANSITION = "transition-[color,background-color,border-color]";

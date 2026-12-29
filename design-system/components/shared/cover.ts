import { cx } from "./cx";

/**
 * What lies over the end of a row's or a card's words while its actions show. The words fade out across the empty start
 * of it. It takes no clicks itself, so beside the actions a click goes through to the row or the card.
 */
export const WORDS_COVER = "pointer-events-none absolute pl-8 [mask-image:linear-gradient(to_right,transparent,black_1.75rem)]";

/** The same for a card that is one button. The card adds its place, its surface and when it shows. */
export const CARD_COVER = cx(WORDS_COVER, "flex items-center gap-0.5 opacity-0 transition-opacity [:active+&]:bg-selected [&>button]:pointer-events-auto");

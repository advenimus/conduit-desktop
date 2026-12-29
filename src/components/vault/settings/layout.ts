/** A page of Vault settings, with the padding of a page of Settings. The scroll bar's room always stays free, so every page ends on one line. */
export const PAGE_SCROLL = "min-h-0 flex-1 overflow-y-auto py-6 pr-4 pl-6 [scrollbar-gutter:stable]";

/** Notices that stay above a page while it scrolls under their line. Past four fifths of the pane they scroll themselves, so their buttons can always be reached. */
export const PAGE_NOTICES = "max-h-4/5 shrink-0 space-y-3 overflow-y-auto border-b border-hairline py-4 pr-4 pl-6 [scrollbar-gutter:stable]";

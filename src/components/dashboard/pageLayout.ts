import { cx } from "@conduit/design-system";

/**
 * What every page in a tab shares (its root needs @container): the head and all that lies under it start on
 * one line, 24px from the pane's edge, or 16px in a pane narrower than 576px.
 */
export const PAGE_X = "px-4 @xl:px-6";

/** The title, its facts and its actions, over a line across the pane. */
export const PAGE_HEAD = cx("shrink-0 border-b border-hairline py-5", PAGE_X);

/** One column of an entry's page. */
export const PAGE_COLUMN = cx("py-5", PAGE_X);

/** A page with a list and a second column beside it (a folder). The line under its head still spans the pane. */
export const CONTENT_WIDTH = "mx-auto w-full max-w-384";

/** A page that is one list (all knowledge, agent activity): as wide as Home, so the end of a row is near its name. */
export const LIST_WIDTH = "mx-auto w-full max-w-page";

// Whole class names, so Tailwind's scanner sees them.
const WIDE_COLUMNS = {
  balanced: "@5xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]",
  sidebar: "@5xl:grid-cols-[minmax(0,1fr)_minmax(18rem,26rem)]",
} as const;

export type WideColumns = keyof typeof WIDE_COLUMNS;

/** Main content then a side panel, stacked on narrow panes and side by side on wide ones (the root needs @container). Null gives one full-width column. */
export const splitGrid = (columns: WideColumns | null) => cx("grid grid-cols-1 gap-x-6", columns && WIDE_COLUMNS[columns]);

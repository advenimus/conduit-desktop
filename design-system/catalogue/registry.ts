import { SHOW_GROUPS, type Show, type ShowGroup } from "./show";

export interface CataloguePage {
  /** The part's name, which is its folder's and what the address holds. */
  name: string;
  show: Show;
  /** The text of <Name>.md. */
  notes?: string;
}

const SHOWS = import.meta.glob<Show>(["../components/*/*.show.tsx", "./pages/*.show.tsx"], { eager: true, import: "default" });
const NOTES = import.meta.glob<string>("../components/*/*.md", { eager: true, query: "?raw", import: "default" });

const nameOf = (file: string): string => file.slice(file.lastIndexOf("/") + 1).replace(/\.(show\.tsx|md)$/, "");

const NOTES_BY_NAME = new Map(Object.entries(NOTES).map(([file, text]) => [nameOf(file), text]));

/** Pages that open the list, in this order; every other page is sorted by name. */
const FIRST = ["Overview", "Color", "Type", "Shape", "Icons", "Focus"];

function byPlace(a: CataloguePage, b: CataloguePage): number {
  const group = SHOW_GROUPS.indexOf(a.show.group) - SHOW_GROUPS.indexOf(b.show.group);
  if (group !== 0) return group;
  const [i, j] = [a, b].map((page) => (FIRST.includes(page.name) ? FIRST.indexOf(page.name) : FIRST.length));
  return i - j || a.name.localeCompare(b.name);
}

export const PAGES: readonly CataloguePage[] = Object.entries(SHOWS)
  .map(([file, show]) => ({ name: nameOf(file), show, notes: NOTES_BY_NAME.get(nameOf(file)) }))
  .sort(byPlace);

export const DEFAULT_PAGE = "Overview";

export function findPage(name: string | null): CataloguePage | undefined {
  return PAGES.find((page) => page.name.toLowerCase() === name?.toLowerCase());
}

/** What other people call a part, so its search finds it. */
export const OTHER_NAMES: Readonly<Record<string, readonly string[]>> = {
  Button: ["link"],
  Callout: ["alert"],
  Dialog: ["modal", "popup"],
  IconButton: ["tooltip"],
  Menu: ["dropdown"],
  Popover: ["popup"],
  Select: ["dropdown"],
  Switch: ["toggle"],
  Tag: ["badge", "count"],
  ToastCard: ["notification", "progress"],
};

/** The words of a part's name on their own, so "text input" finds TextInput. */
const spaced = (name: string): string => name.replace(/([a-z])([A-Z])/g, "$1 $2");

const namesOf = (name: string): readonly string[] => [name, spaced(name), ...(OTHER_NAMES[name] ?? [])];

export function searchPages(query: string): readonly CataloguePage[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return PAGES;
  return PAGES.filter(({ name, show }) => {
    const text = [...namesOf(name), show.group, show.summary].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** The page Enter opens: a part whose name fits comes before one that only mentions the words. */
export function bestMatch(query: string): CataloguePage | undefined {
  const found = searchPages(query);
  const words = query.trim().toLowerCase();
  return found.find(({ name }) => namesOf(name).some((text) => text.toLowerCase().startsWith(words))) ?? found[0];
}

export function groupPages(pages: readonly CataloguePage[]): ReadonlyArray<[ShowGroup, readonly CataloguePage[]]> {
  return SHOW_GROUPS.map((group): [ShowGroup, readonly CataloguePage[]] => [group, pages.filter((page) => page.show.group === group)]).filter(([, inGroup]) => inGroup.length > 0);
}

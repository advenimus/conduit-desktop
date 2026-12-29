/** What the switches say. All of it is in the address, so any page can be opened directly, or by a script that takes its picture. */
import { applyAppearanceAttributes, type ResolvedMode } from "../appearance";
import { DEFAULT_ICON_PACK, isIconPackId, setIconPack, type IconPackId } from "../icons";
import { DEFAULT_SCHEME, isSchemeId, type SchemeId } from "../schemes";
import { DEFAULT_PAGE, findPage } from "./registry";

export interface CatalogueState {
  /** The page's name: a part, or one of the foundations. */
  part: string;
  scheme: SchemeId;
  mode: ResolvedMode;
  pack: IconPackId;
  reducedMotion: boolean;
  /** The part alone, without the list and the switches. */
  bare: boolean;
}

export function readCatalogueState(search: string): CatalogueState {
  const params = new URLSearchParams(search);
  const scheme = params.get("scheme");
  const pack = params.get("pack");
  return {
    part: findPage(params.get("part"))?.name ?? DEFAULT_PAGE,
    scheme: isSchemeId(scheme) ? scheme : DEFAULT_SCHEME,
    mode: params.get("mode") === "dark" ? "dark" : "light",
    pack: isIconPackId(pack) ? pack : DEFAULT_ICON_PACK,
    reducedMotion: params.get("motion") === "reduced",
    bare: params.has("bare"),
  };
}

export function catalogueSearch(state: CatalogueState): string {
  const params = new URLSearchParams({ part: state.part, scheme: state.scheme, mode: state.mode, pack: state.pack });
  if (state.reducedMotion) params.set("motion", "reduced");
  if (state.bare) params.set("bare", "");
  return `?${params.toString()}`;
}

/** Puts the look on <html>, as the app does, without touching anything the app saved. */
export function applyCatalogueState(state: CatalogueState): Promise<void> {
  applyAppearanceAttributes(document.documentElement, { mode: state.mode, scheme: state.scheme });
  return setIconPack(state.pack);
}

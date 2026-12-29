import { phosphorGlyphs } from "../generated/phosphor";
import { createGlyphIcons } from "../glyph";
import type { IconMapping } from "../types";
import { createStateDotIcon } from "./state-dot";

export const mapping: IconMapping = {
  ...createGlyphIcons(phosphorGlyphs, "Phosphor"),
  circleFilled: createStateDotIcon("Phosphor"),
};

import { materialGlyphs } from "../generated/material";
import { createGlyphIcon, createGlyphIcons } from "../glyph";
import type { IconMapping } from "../types";
import { createStateDotIcon } from "./state-dot";

/**
 * Material Symbols keep a 2px padding on their 24px grid and drew about a third smaller than the other packs.
 * 1.35 is the widest trim that clips no mapped glyph (wifiOff reaches x 1.41 and 22.61); the registry test
 * checks every glyph against it.
 */
export const MATERIAL_TRIM = 1.35;

/** The two stars fill even less of the grid, 13.6 of 24px. Both take the same trim, so a star keeps its size when it is filled. */
export const MATERIAL_STAR_TRIM = 3.9;

/** Play, stop and skip fill about 10 of 24px, so the triangle came out half the size of the drawings beside it. One trim keeps play and stop a pair. */
export const MATERIAL_PLAYER_TRIM = 4.8;

const star = { trim: MATERIAL_STAR_TRIM };
const player = { trim: MATERIAL_PLAYER_TRIM };

export const mapping: IconMapping = {
  ...createGlyphIcons(materialGlyphs, "Material", { trim: MATERIAL_TRIM }),
  star: createGlyphIcon(materialGlyphs.star, "Material(star)", star),
  starFilled: createGlyphIcon(materialGlyphs.starFilled, "Material(starFilled)", star),
  playerPlay: createGlyphIcon(materialGlyphs.playerPlay, "Material(playerPlay)", player),
  playerStop: createGlyphIcon(materialGlyphs.playerStop, "Material(playerStop)", player),
  playerStopFilled: createGlyphIcon(materialGlyphs.playerStopFilled, "Material(playerStopFilled)", player),
  playerSkipForward: createGlyphIcon(materialGlyphs.playerSkipForward, "Material(playerSkipForward)", player),
  circleFilled: createStateDotIcon("Material"),
};

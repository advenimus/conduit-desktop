/** Which parts of the remote screen one VNC update changed, for the tab to redraw. */

import type { Update } from 'rfb2';

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Past this many areas one bounding box costs less than many small IPC regions. */
const MAX_AREAS = 32;

function clip(area: Area, width: number, height: number): Area | null {
  const x = Math.max(0, area.x);
  const y = Math.max(0, area.y);
  const right = Math.min(width, area.x + area.width);
  const bottom = Math.min(height, area.y + area.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

function boundingBox(areas: readonly Area[]): Area {
  const x = Math.min(...areas.map((a) => a.x));
  const y = Math.min(...areas.map((a) => a.y));
  const right = Math.max(...areas.map((a) => a.x + a.width));
  const bottom = Math.max(...areas.map((a) => a.y + a.height));
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * The areas of a `width` x `height` screen that `update` changed: the whole screen when it changed
 * size or most of it changed, else one area per drawn or copied rect.
 */
export function changedAreas(update: Update, width: number, height: number): Area[] {
  const whole: Area = { x: 0, y: 0, width, height };
  if (width === 0 || height === 0) return [];
  if (update.rects.some((r) => r.type === 'desktopSize' || r.type === 'extendedDesktopSize')) return [whole];
  const areas = update.rects
    .filter((r) => r.type === 'pixels' || r.type === 'copy')
    .map((r) => clip(r, width, height))
    .filter((a): a is Area => a !== null);
  if (areas.length === 0) return [];
  const total = areas.reduce((sum, a) => sum + a.width * a.height, 0);
  if (total >= width * height) return [whole];
  return areas.length > MAX_AREAS ? [boundingBox(areas)] : areas;
}

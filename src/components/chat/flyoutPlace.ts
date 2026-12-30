const EDGE = 8;
const GAP = 4;
const MENU_PAD = 4;

interface Box {
  left: number;
  right: number;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

/**
 * Where a side menu goes, in window pixels: beside the menu `box`, on the right when it fits (or has
 * more room than the left), its first item level with the row at `rowTop`, and always inside the window.
 */
export function flyoutPlace(box: Box, rowTop: number, size: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  const roomRight = view.width - EDGE - GAP - box.right;
  const roomLeft = box.left - GAP - EDGE;
  const x = roomRight >= size.width || roomRight >= roomLeft ? box.right + GAP : box.left - GAP - size.width;
  return {
    left: clamp(x, EDGE, view.width - EDGE - size.width),
    top: clamp(rowTop - MENU_PAD, EDGE, view.height - EDGE - size.height),
  };
}

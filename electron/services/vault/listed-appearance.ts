/**
 * The drawing and color a person set on an entry, as they may cross to a window that draws them. Both are free
 * text in the vault, so only the two forms the app writes get through: an icon's name and a hex color.
 */

const ICON_NAME = /^Icon[A-Za-z0-9]{1,48}$/;
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function only(pattern: RegExp, value: unknown): string | null {
  return typeof value === 'string' && pattern.test(value) ? value : null;
}

export function listedAppearance(row: { readonly icon: unknown; readonly color: unknown }): { icon: string | null; color: string | null } {
  return { icon: only(ICON_NAME, row.icon), color: only(HEX_COLOR, row.color) };
}

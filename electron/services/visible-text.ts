/**
 * Text an approval question shows, with characters that change how the rest reads made visible:
 * control bytes (other than a line break or tab) as `\xNN`; marks that reorder text, letters nobody can
 * see and the two line breaks of Unicode as `\uNNNN` or `\u{NNNNN}`. A command can't then hide or
 * reorder part of itself on screen.
 */

const HIDING = new RegExp(
  '[' +
    '\\u0000-\\u0008\\u000B-\\u001F\\u007F-\\u009F' +
    '\\u00AD\\u034F\\u061C\\u115F\\u1160\\u17B4\\u17B5\\u180E' +
    '\\u200B-\\u200F\\u2028-\\u202E\\u2060-\\u206F' +
    '\\u3164\\uFEFF\\uFFA0\\uFFF9-\\uFFFB' +
    '\\u{E0000}-\\u{E0FFF}' +
    ']',
  'gu',
);

function escapeOf(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  const hex = code.toString(16).toUpperCase();
  if (code < 0x100) return `\\x${hex.padStart(2, '0')}`;
  return code > 0xffff ? `\\u{${hex}}` : `\\u${hex.padStart(4, '0')}`;
}

export function visibleText(text: string): string {
  return text.replace(HIDING, escapeOf);
}

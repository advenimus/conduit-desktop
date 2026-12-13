/**
 * Text an approval question shows, with characters that change how the rest reads made visible:
 * C0 control bytes (other than a line break or tab) and DEL as `\xNN`, bidirectional overrides and
 * isolates as `\uNNNN`. A command can't then hide or reorder part of itself on screen.
 */

// eslint-disable-next-line no-control-regex
const HIDING = /[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g;

function escapeOf(ch: string): string {
  const code = ch.charCodeAt(0);
  return code < 0x100 ? `\\x${code.toString(16).toUpperCase().padStart(2, '0')}` : `\\u${code.toString(16).toUpperCase()}`;
}

export function visibleText(text: string): string {
  return text.replace(HIDING, escapeOf);
}

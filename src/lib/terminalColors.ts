import type { ITheme, Terminal } from "@xterm/xterm";

/** A color by the start of its escape sequence ("10", "11", "12" or "4;<0 to 255>"), and its new value or "?". */
type ColorRequest = [slot: string, spec: string];

const SPECIAL = ["foreground", "background", "cursor"] as const;
/** The sequence that sets the first of SPECIAL; the others follow it. */
const FIRST_SPECIAL = 10;
/** A sequence that takes a color back is numbered this much above the one that sets it. */
const RESET = 100;
const NAMES = ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"] as const;
const CUBE = [0, 95, 135, 175, 215, 255];
/** Of the 256 numbered colors, the 16 named ones come first, then the color cube, then the grays. */
const FIRST_IN_CUBE = 16;
const FIRST_GRAY = 232;

const hex = (channels: number[]) => channels.map((channel) => channel.toString(16).padStart(2, "0")).join("");

/** Reads a color the way xterm does: rgb:r/g/b with 1 to 4 digits each, or # with 3, 6, 9 or 12. */
function toHex(anyCase: string): string | undefined {
  const spec = anyCase.toLowerCase();
  const scaled = spec.startsWith("rgb:");
  const width = scaled ? spec.indexOf("/") - 4 : (spec.length - 1) / 3;
  if (![1, 2, 3, 4].includes(width)) return undefined;
  const part = `([\\da-f]{${width}})`;
  const parts = new RegExp(scaled ? `^rgb:${part}/${part}/${part}$` : `^#${part}${part}${part}$`).exec(spec)?.slice(1);
  if (!scaled) return parts && `#${parts.map((digits) => digits.padEnd(2, "0").slice(0, 2)).join("")}`;
  return parts && `#${hex(parts.map((digits) => Math.round((parseInt(digits, 16) / (16 ** width - 1)) * 255)))}`;
}

function themeColor(theme: ITheme, slot: string): string | undefined {
  if (!slot.startsWith("4;")) return theme[SPECIAL[Number(slot) - FIRST_SPECIAL]];
  const index = Number(slot.slice(2));
  if (index < 8) return theme[NAMES[index].toLowerCase() as Lowercase<(typeof NAMES)[number]>];
  if (index < FIRST_IN_CUBE) return theme[`bright${NAMES[index - 8]}`];
  if (index >= FIRST_GRAY) return `#${hex(Array(3).fill(8 + (index - FIRST_GRAY) * 10))}`;
  return `#${hex([36, 6, 1].map((step) => CUBE[Math.floor((index - FIRST_IN_CUBE) / step) % 6]))}`;
}

function numbered(index: string): string[] {
  return /^\d+$/.test(index) && Number(index) < 256 ? [`4;${Number(index)}`] : [];
}

function numberedRequests(data: string): ColorRequest[] {
  return data.split(";").flatMap((spec, i, parts) => (i % 2 ? numbered(parts[i - 1]).map((slot): ColorRequest => [slot, spec]) : []));
}

/** Keeps the colors a program sets while xterm has no screen for them; the returned call puts them on the opened terminal. */
export function keepColors(terminal: Terminal): () => void {
  const kept = new Map<string, string>();
  let replaying = false;

  const request = (requests: ColorRequest[]) => {
    if (replaying) return requests.some(([slot, spec]) => kept.get(slot) !== spec);
    for (const [slot, spec] of requests) {
      const color = toHex(spec);
      if (color) kept.set(slot, color);
      const answer = spec === "?" && (kept.get(slot) ?? themeColor(terminal.options.theme ?? {}, slot))?.match(/[\da-f]{2}/g);
      if (answer) terminal.input(`\x1b]${slot};rgb:${answer.map((byte) => byte + byte).join("/")}\x1b\\`, false);
    }
    return requests.some(([, spec]) => spec === "?");
  };
  const reset = (slots: string[]) => {
    slots.forEach((slot) => kept.delete(slot));
    return false;
  };

  const on = terminal.parser.registerOscHandler.bind(terminal.parser);
  const hooks = [
    on(4, (data) => request(numberedRequests(data))),
    on(4 + RESET, (data) => reset(data ? data.split(";").flatMap(numbered) : [...kept.keys()].filter((slot) => slot.startsWith("4;")))),
    ...SPECIAL.map((_, i) => FIRST_SPECIAL + i).flatMap((first) => [
      on(first, (data) => request(data.split(";", FIRST_SPECIAL + SPECIAL.length - first).map((spec, i) => [String(first + i), spec]))),
      on(first + RESET, () => reset([String(first)])),
    ]),
  ];

  // Output still waiting when the terminal opens is read before this, and its colors are newer.
  return () => {
    terminal.write("", () => (replaying = true));
    terminal.write([...kept].map(([slot, color]) => `\x1b]${slot};${color}\x07`).join(""), () => hooks.forEach((hook) => hook.dispose()));
  };
}

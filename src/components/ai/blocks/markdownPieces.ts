const BLANK = /^[ \t]*$/;
const STARTS_A_BLOCK = /^(?:#{1,6} |[A-Za-z])/;
const FENCE = /^(`{3,}|~{3,})(.*)$/;
const INDENTED_FENCE = /^[ \t]+(?:`{3,}|~{3,})/;
const HTML = /^ {0,3}</;
/** `[name]:`, also in a quote or a list: the address of a link, or a footnote. */
const DEFINITION = /^[ \t>*+\-\d.)]*\[(?:\\.|[^[\]\\])+\]:/;
/** A name still open at the end of its line, so the next line may make it a definition. */
const OPEN_NAME = /^[ \t>*+\-\d.)]*\[(?:\\.|[^[\]\\])*\\?$/;

/** `unknown`: an indented fence came before, and whether it opened code depends on the list around it. */
type Place = "text" | "code" | "unknown";

/** The marks of the code block still open after the line; null outside one. */
function fenceAfter(open: string | null, line: string): string | null {
  const [, marks, rest] = FENCE.exec(line) ?? [];
  if (marks === undefined) return open;
  if (open === null) return marks.startsWith("`") && rest.includes("`") ? null : marks;
  return marks.startsWith(open) && BLANK.test(rest) ? null : open;
}

function placesOf(lines: readonly string[]): Place[] {
  const indented = lines.findIndex((line) => INDENTED_FENCE.test(line));
  let open: string | null = null;
  return lines.map((line, i) => {
    if (indented !== -1 && i >= indented) return "unknown";
    const place = open === null ? "text" : "code";
    open = fenceAfter(open, line);
    return place;
  });
}

/** Whether the line can change how text far from it is read: HTML may run past blank lines, a definition is used anywhere. */
function reachesFar(line: string, isLast: boolean): boolean {
  return HTML.test(line) || DEFINITION.test(line) || (!isLast && OPEN_NAME.test(line));
}

/**
 * Cuts Markdown into pieces that give the same when each is parsed alone, side by side. More text at the end
 * changes only the last piece, except when a line that reaches far arrives: then the text is one piece.
 */
export function markdownPieces(text: string): string[] {
  // A bare carriage return also ends a line in Markdown.
  if (text.includes("\r")) return [text];
  const lines = text.split("\n");
  const places = placesOf(lines);
  if (lines.some((line, i) => places[i] !== "code" && reachesFar(line, i === lines.length - 1))) return [text];

  const first = lines.findIndex((line) => !BLANK.test(line));
  const startsPiece = (line: string, i: number) => i > first && places[i] === "text" && BLANK.test(lines[i - 1]) && STARTS_A_BLOCK.test(line);
  const starts = lines.flatMap((line, i) => (startsPiece(line, i) ? [i] : []));
  return [0, ...starts].map((from, i) => lines.slice(from, starts[i]).join("\n"));
}

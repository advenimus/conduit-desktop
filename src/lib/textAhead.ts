/** Two texts for one message box, the first ahead of what is typed there. */
export function textAhead(text: string, typed: string): string {
  return typed.trim() === "" ? text : `${text}\n\n${typed}`;
}

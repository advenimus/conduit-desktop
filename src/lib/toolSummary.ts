/** The keys a tool's input names what it acts on by, in the order the phone looks for them. */
const SUMMARY_KEYS = ["command", "summary", "url", "path", "query", "name", "target"] as const;

/** What a tool call acted on, in the words of its input: the command, the path, the entry's name. Null when the input names none. */
export function toolSummary(input: unknown): string | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const fields = input as Record<string, unknown>;
  for (const key of SUMMARY_KEYS) {
    const value = fields[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return null;
}

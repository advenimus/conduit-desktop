/** The one line of a failed or refused tool call worth showing beside its icon. */
export function toolErrorLine(output: string | null | undefined): string {
  const text = output?.trim() ?? "";
  if (text === "") return "";
  if (text.startsWith("{")) {
    try {
      const message: unknown = (JSON.parse(text) as { message?: unknown }).message;
      if (typeof message === "string" && message.trim() !== "") return message.trim().split("\n")[0].trim();
    } catch {
      // Not JSON after all: fall through to the first line.
    }
  }
  return text.split("\n").find((line) => line.trim() !== "")?.trim() ?? "";
}

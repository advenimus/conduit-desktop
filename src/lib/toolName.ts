/** Claude names a tool mcp__<server>__<tool>; Codex uses the bare tool name. Any server's prefix is dropped. */
export function toolDisplayName(name: string): string {
  return name.replace(/^mcp__[^_]+__(?=.)/, "");
}

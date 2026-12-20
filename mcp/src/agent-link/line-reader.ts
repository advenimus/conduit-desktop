/**
 * Splits text that arrives in chunks into newline-ended lines: the agent socket at both ends, and the
 * WebView2 helper's pipe. Only the text that just arrived is searched for a newline, so a line costs
 * time in proportion to its length however many chunks it came in.
 * This file exists twice, in mcp/src/agent-link and electron/services/agent-link, because the MCP and
 * main-process builds cannot share a source file. A test keeps the two copies byte for byte equal: edit both.
 */

export class LineReader {
  private parts: string[] = [];
  private partsLength = 0;

  /** The length of the line still waiting for its newline. */
  get pendingLength(): number {
    return this.partsLength;
  }

  /** Adds text and returns each line it completed, without the newline. */
  push(text: string): string[] {
    const lines: string[] = [];
    let start = 0;
    let newline: number;
    while ((newline = text.indexOf('\n', start)) !== -1) {
      const end = text.slice(start, newline);
      lines.push(this.parts.length === 0 ? end : this.parts.join('') + end);
      this.parts = [];
      this.partsLength = 0;
      start = newline + 1;
    }
    if (start < text.length) {
      this.parts.push(text.slice(start));
      this.partsLength += text.length - start;
    }
    return lines;
  }
}

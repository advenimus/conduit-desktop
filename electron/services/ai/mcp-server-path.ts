/** Where the agent helper program that runs Conduit's MCP server is, handed to each chat's provider. */
export class McpServerPath {
  private path: string | null = null;
  private gate: (() => boolean) | null = null;

  set(path: string): void {
    this.path = path;
  }

  /** The check that says whether MCP access is allowed at all; without it the path is not handed out. */
  setGate(gate: () => boolean): void {
    this.gate = gate;
  }

  /** The program's path, or null when it is not set or MCP access is not allowed. */
  get(): string | null {
    if (this.gate && !this.gate()) return null;
    return this.path;
  }
}

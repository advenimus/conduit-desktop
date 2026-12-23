import { useState, useEffect, useCallback } from "react";
import { invoke } from "../../lib/electron";
import { toast } from "../common/Toast";
import { MCP_TOOL_COMMANDS } from "./mcpCommands";
import type { McpServerLaunch } from "../../lib/ai-harnesses";
import { Button, CodeBlock, Dialog, FIELD_LABEL_CLASS, IconButton, Spinner, cx } from "../ui";
import { EXTERNAL_AGENTS_PLACE } from "../../../electron/services/settings-pages";

interface McpSetupDialogProps {
  onClose: () => void;
}

export default function McpSetupDialog({ onClose }: McpSetupDialogProps) {
  const [launch, setLaunch] = useState<McpServerLaunch | null>(null);
  const [socketPath, setSocketPath] = useState<string | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  useEffect(() => {
    invoke<McpServerLaunch | null>("engine_get_mcp_launch")
      .then(setLaunch)
      .catch((err) => console.warn("[mcp] could not read how the MCP server starts", err));
    invoke<string>("engine_get_socket_path").then(setSocketPath).catch(() => {});
  }, []);

  const handleCopy = useCallback(async (idx: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      console.error("Failed to copy the MCP command:", err);
      toast.error("Could not copy the command");
      return;
    }
    toast.success("Command copied");
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 2000);
  }, []);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Register MCP tools"
      width={448}
      layer="sync"
      closeOnScrim
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-3 py-2">
        <p className="text-body text-ink-secondary">
          Copy the command for your agent. Run it in your project folder using PowerShell on Windows or a terminal on macOS or Linux.
          Claude Code registers the server for this project. Codex registers it for your user account.
          It can use the tools only while Allow external agents is on in {EXTERNAL_AGENTS_PLACE}.
        </p>

        {!launch || !socketPath ? (
          <Spinner size={16} text="Loading MCP path..." className="text-meta text-ink-muted" />
        ) : (
          <div className="flex flex-col gap-3">
            {MCP_TOOL_COMMANDS.map((tool, idx) => {
              const cmd = tool.command(launch, socketPath);
              const copied = copiedIdx === idx;
              return (
                <div key={tool.label}>
                  <p className={cx("mb-1", FIELD_LABEL_CLASS)}>{tool.label}</p>
                  <CodeBlock
                    wrap
                    actions={
                      <IconButton
                        size="sm"
                        icon={copied ? "check" : "copy"}
                        label="Copy command"
                        tone={copied ? "inherit" : "default"}
                        className={copied ? "text-success" : undefined}
                        onClick={() => handleCopy(idx, cmd)}
                      />
                    }
                  >
                    {cmd}
                  </CodeBlock>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Dialog>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { invoke } from "../../lib/electron";
import { onSessionEvent } from "../../lib/sessionEvents";
import { getTerminalTheme } from "../../lib/terminalTheme";
import { useSessionStore, vaultOfTab } from "../../stores/sessionStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { buildTerminalFontStack } from "../../lib/terminalFont";
import { useTerminalFontFamily } from "../../hooks/useTerminalFontFamily";
import { useTerminalDisplayRefresh } from "../../hooks/useTerminalDisplayRefresh";
import type { TerminalDisplay } from "../../lib/terminalDisplay";
import { createXtermDisplay } from "../../lib/xtermDisplay";
import "@xterm/xterm/css/xterm.css";
import { PlayerStopFilledIcon, RefreshIcon } from "@conduit/design-system/icons";
import { Button, StatusText } from "@conduit/design-system";
import SessionBar from "./SessionBar";
import { useTerminalTheme } from "./useTerminalTheme";

// Global registry to preserve Terminal instances across component unmount/remount.
interface CommandEntry {
  terminal: Terminal;
  display: TerminalDisplay;
  element: HTMLDivElement;
  started: boolean;
}
const commandRegistry = new Map<string, CommandEntry>();

/** Clean up a command terminal from the registry (call when session is actually closed) */
export function disposeCommandEntry(sessionId: string): void {
  const entry = commandRegistry.get(sessionId);
  if (entry) {
    entry.display.dispose();
    entry.terminal.dispose();
    commandRegistry.delete(sessionId);
  }
}

/** The terminal of a command, for a small picture of it. */
export function commandTerminal(sessionId: string): Terminal | undefined {
  return commandRegistry.get(sessionId)?.terminal;
}

interface CommandViewProps {
  sessionId: string;
  entryId: string;
  isActive?: boolean;
}

type CommandStatus = "running" | "exited" | "stopped" | "error" | "timeout";

export default function CommandView({
  sessionId,
  entryId,
  isActive = true,
}: CommandViewProps) {
  const terminalRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const displayRef = useRef<TerminalDisplay | null>(null);
  const startedRef = useRef(false);
  const stoppedRef = useRef(false);
  const [status, setStatus] = useState<CommandStatus>("running");
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [, setError] = useState<string | null>(null);

  // Create or reuse terminal instance
  useEffect(() => {
    if (!terminalRef.current) return;

    // Check if a preserved terminal exists from a previous mount
    const existing = commandRegistry.get(sessionId);
    if (existing) {
      terminalRef.current.appendChild(existing.element);
      displayRef.current = existing.display;
      startedRef.current = existing.started;
      termRef.current = existing.terminal;
      setTerminal(existing.terminal);
      requestAnimationFrame(() => existing.display.refresh());
      return () => {
        if (existing.element.parentNode) {
          existing.element.parentNode.removeChild(existing.element);
        }
      };
    }

    // First mount: create a new terminal
    const termElement = document.createElement("div");
    termElement.style.width = "100%";
    termElement.style.height = "100%";
    terminalRef.current.appendChild(termElement);

    const term = new Terminal({
      cursorBlink: false,
      fontSize: 14,
      fontFamily: buildTerminalFontStack(useSettingsStore.getState().sessionDefaultsTerminal.fontFamily),
      rescaleOverlappingGlyphs: true,
      theme: getTerminalTheme(),
      scrollback: 10000,
      convertEol: true,
      disableStdin: true,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);

    const display = createXtermDisplay(term, fitAddon, termElement);
    display.refresh();
    displayRef.current = display;
    termRef.current = term;
    setTerminal(term);

    // Store in registry for preservation
    commandRegistry.set(sessionId, {
      terminal: term,
      display,
      element: termElement,
      started: false,
    });

    return () => {
      // On unmount: detach (don't dispose) — preserve in registry
      if (termElement.parentNode) {
        termElement.parentNode.removeChild(termElement);
      }
    };
  }, [sessionId]);

  const refit = useCallback(() => displayRef.current?.fit(), []);
  useTerminalFontFamily(terminal, refit);
  useTerminalTheme(terminal);

  useTerminalDisplayRefresh(terminalRef, terminal ? displayRef.current : null);
  useEffect(() => {
    if (!isActive || !terminal) return;
    const frame = requestAnimationFrame(() => displayRef.current?.refresh());
    return () => cancelAnimationFrame(frame);
  }, [isActive, terminal]);

  // Listen for IPC events
  useEffect(() => {
    const unlisteners = [
      onSessionEvent<{ sessionId: string; data: string }>("command:data", sessionId, ({ data }) => {
        termRef.current?.write(data);
      }),
      onSessionEvent<{ sessionId: string; exitCode: number; status: CommandStatus }>("command:exit", sessionId, (exit) => {
        setExitCode(exit.exitCode);
        const ended = exit.status === "timeout" ? "timeout" : stoppedRef.current && exit.exitCode !== 0 ? "stopped" : "exited";
        setStatus(ended);
        const fault = ended === "timeout" ? "Timed out" : ended === "stopped" || exit.exitCode === 0 ? null : `Exited (${exit.exitCode})`;
        const { updateSessionStatus } = useSessionStore.getState();
        // The end can be told before the start, and the history keeps a run that never connected as a failed one.
        updateSessionStatus(sessionId, "connected");
        updateSessionStatus(sessionId, "disconnected", fault);
      }),
      onSessionEvent<{ sessionId: string; error: string }>("command:error", sessionId, ({ error }) => {
        setError(error);
        setStatus("error");
        termRef.current?.write(`\r\n\x1b[31mError: ${error}\x1b[0m\r\n`);
        useSessionStore.getState().updateSessionStatus(sessionId, "disconnected", error);
      }),
    ];

    return () => {
      unlisteners.forEach((u) => u());
    };
  }, [sessionId]);

  // Execute command on mount
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const entry = commandRegistry.get(sessionId);
    if (entry) entry.started = true;

    invoke("command_execute", { sessionId, vaultId: vaultOfTab(sessionId), entryId })
      .then(() => {
        const store = useSessionStore.getState();
        // A command that starts another program can end while it is being started, and its end is told first.
        if (store.sessions.find((s) => s.id === sessionId)?.status === "connecting") store.updateSessionStatus(sessionId, "connected");
      })
      .catch((err) => {
        const msg =
          err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus("error");
        termRef.current?.write(
          `\r\n\x1b[31mFailed to start: ${msg}\x1b[0m\r\n`,
        );
        useSessionStore
          .getState()
          .updateSessionStatus(sessionId, "disconnected", msg);
      });
  }, [sessionId, entryId]);

  const handleStop = async () => {
    stoppedRef.current = true;
    try {
      await invoke("command_cancel", { sessionId });
    } catch {
      // Already stopped
    }
  };

  const handleRerun = async () => {
    stoppedRef.current = false;
    setStatus("running");
    setExitCode(null);
    setError(null);
    termRef.current?.clear();
    termRef.current?.write("\x1b[2J\x1b[H"); // Clear screen

    useSessionStore
      .getState()
      .updateSessionStatus(sessionId, "connected");

    try {
      await invoke("command_execute", { sessionId, vaultId: vaultOfTab(sessionId), entryId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setStatus("error");
      termRef.current?.write(
        `\r\n\x1b[31mFailed to start: ${msg}\x1b[0m\r\n`,
      );
      useSessionStore
        .getState()
        .updateSessionStatus(sessionId, "disconnected", msg);
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-sheet">
      <SessionBar>
        <CommandStatusLabel status={status} exitCode={exitCode} />
        <span className="flex-1" />
        {status === "running" ? (
          <Button size="sm" icon={PlayerStopFilledIcon} onClick={handleStop}>
            Stop
          </Button>
        ) : (
          <Button size="sm" icon={RefreshIcon} onClick={handleRerun}>
            Re-run
          </Button>
        )}
      </SessionBar>

      {/* The terminal keeps its own room at the right for its scrollbar. */}
      <div className="min-h-0 flex-1 overflow-hidden py-2 pl-3">
        <div ref={terminalRef} className="h-full w-full" />
      </div>
    </div>
  );
}

/** The command's one state; only a running command moves. */
function CommandStatusLabel({ status, exitCode }: { status: CommandStatus; exitCode: number | null }) {
  switch (status) {
    case "running":
      return <StatusText spinner>Running</StatusText>;
    case "exited":
      return exitCode === 0 ? (
        <StatusText tone="success" icon="circleCheck">Exited (0)</StatusText>
      ) : (
        <StatusText tone="danger" icon="circleX">Exited ({exitCode})</StatusText>
      );
    case "stopped":
      return <StatusText icon={PlayerStopFilledIcon}>Stopped</StatusText>;
    case "timeout":
      return <StatusText tone="warning" icon="clock">Timed out</StatusText>;
    case "error":
      return <StatusText tone="danger" icon="circleX">Error</StatusText>;
  }
}

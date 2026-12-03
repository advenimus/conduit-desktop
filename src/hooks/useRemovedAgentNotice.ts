import { useEffect, useRef } from "react";
import { invoke } from "../lib/electron";
import { toast } from "../components/common/Toast";

/** Once, for a user whose saved default agent is no longer hosted: settings already fall back to Claude Code. */
export function useRemovedAgentNotice(ready: boolean, openSettings: () => void): void {
  const checked = useRef(false);
  const open = useRef(openSettings);
  open.current = openSettings;

  useEffect(() => {
    if (!ready || checked.current) return;
    checked.current = true;
    void (async () => {
      try {
        const settings = await invoke<{ removed_agent_notice?: string | null }>("settings_get");
        const removed = settings.removed_agent_notice;
        if (!removed) return;
        toast.info(`${removed} is no longer available`, {
          message:
            "Conduit now runs Claude Code and Codex only. New agents open in Claude Code. " +
            "To use Codex instead, pick it as the default engine in Settings, under AI.",
          persistent: true,
          actions: [{ label: "Open Settings", variant: "primary", onClick: () => open.current() }],
        });
        const fresh = await invoke<Record<string, unknown>>("settings_get");
        await invoke("settings_save", { settings: { ...fresh, removed_agent_notice: null } });
      } catch (err) {
        console.warn("[agents] Could not show the removed agent notice:", err);
      }
    })();
  }, [ready]);
}

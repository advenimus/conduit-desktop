import { useEffect, useRef } from "react";
import { invoke } from "../lib/electron";
import { toast } from "../components/common/Toast";
import { EXTERNAL_AGENTS_PLACE } from "../../electron/services/settings-pages";

/**
 * Once, for users from before "Allow external agents" existed: the switch starts off, so programs
 * they connected to Conduit's tools stop working until they turn it on.
 */
export function useExternalAgentsNotice(ready: boolean, openSettings: () => void): void {
  const checked = useRef(false);
  const open = useRef(openSettings);
  open.current = openSettings;

  useEffect(() => {
    if (!ready || checked.current) return;
    checked.current = true;
    void (async () => {
      try {
        const settings = await invoke<{ external_agents_notice_seen?: boolean }>("settings_get");
        if (settings.external_agents_notice_seen !== false) return;
        toast.info("External agents are now off", {
          message:
            "Programs outside Conduit, like Claude Code or Codex in your own terminal, can no longer use Conduit's tools. " +
            `To let them, turn on Allow external agents in ${EXTERNAL_AGENTS_PLACE}.`,
          persistent: true,
          actions: [{ label: "Open settings", variant: "primary", onClick: () => open.current() }],
        });
        const fresh = await invoke<Record<string, unknown>>("settings_get");
        await invoke("settings_save", { settings: { ...fresh, external_agents_notice_seen: true } });
      } catch (err) {
        console.warn("[external-agents] Could not show the update notice:", err);
      }
    })();
  }, [ready]);
}

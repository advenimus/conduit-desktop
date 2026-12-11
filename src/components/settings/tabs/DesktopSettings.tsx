import { useEffect, useState } from "react";
import { invoke } from "../../../lib/electron";
import { errorText } from "../../../lib/errorText";
import { toast } from "../../common/Toast";
import { SectionHeader, SettingsRow, Switch } from "../../ui";
import type { TabProps } from "../SettingsHelpers";

/**
 * Settings > General > Desktop. Start at login acts at once (it is the system's own entry, the same one
 * the tray menu switches); Desktop notifications is saved with Save like the other settings.
 */
export default function DesktopSettings({ settings, setSettings }: Pick<TabProps, "settings" | "setSettings">) {
  const [startAtLogin, setStartAtLogin] = useState<boolean | null>(null);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    let alive = true;
    invoke<boolean>("start_at_login_get")
      .then((on) => {
        if (alive) setStartAtLogin(on);
      })
      .catch((err) => console.warn("[settings] Could not read Start at login:", err));
    return () => {
      alive = false;
    };
  }, []);

  const changeStartAtLogin = async (on: boolean) => {
    setSwitching(true);
    try {
      setStartAtLogin(await invoke<boolean>("start_at_login_set", { on }));
    } catch (err) {
      toast.error("Couldn't change Start at login", errorText(err, "Try again."));
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div>
      <SectionHeader title="Desktop" />
      <SettingsRow
        title="Start at login"
        description="Open Conduit in the background when you sign in to this computer, so chats and trusted vaults are ready."
        toggle={<Switch checked={startAtLogin ?? false} onChange={(on) => void changeStartAtLogin(on)} disabled={startAtLogin === null || switching} />}
      />
      <SettingsRow
        title="Desktop notifications"
        description="Tell me when an agent needs me while the window is closed or behind other apps. The tray icon still counts what is waiting."
        toggle={<Switch checked={settings.desktop_notifications !== false} onChange={(on) => setSettings((s) => ({ ...s, desktop_notifications: on }))} />}
      />
    </div>
  );
}

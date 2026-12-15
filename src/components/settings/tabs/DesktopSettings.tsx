import { useEffect, useState } from "react";
import { invoke } from "../../../lib/electron";
import { errorText } from "../../../lib/errorText";
import { toast } from "../../common/Toast";
import { SettingsRow, Switch } from "../../ui";
import { SettingsSection } from "../SettingsSection";

/**
 * Settings > General > Desktop. Start at login acts at once (it is the system's own entry, the same one
 * the tray menu switches). The notification choices are in Chats and agents.
 */
export default function DesktopSettings() {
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
    <SettingsSection title="Desktop">
      <SettingsRow
        title="Start at login"
        description="Opens Conduit in the background when you sign in, so chats and trusted vaults are ready."
        toggle={<Switch checked={startAtLogin ?? false} onChange={(on) => void changeStartAtLogin(on)} disabled={startAtLogin === null || switching} />}
      />
    </SettingsSection>
  );
}

import { SettingsRow, Switch } from "@conduit/design-system";
import { SettingsSection } from "../SettingsSection";
import type { Settings, TabProps } from "../SettingsHelpers";

interface Kind {
  title: string;
  description: string;
  read(settings: Settings): boolean;
  write(on: boolean): Partial<Settings>;
}

const KINDS: readonly Kind[] = [
  {
    title: "Your agent needs you",
    description: "A question waits for your OK, or a scheduled run waits for a vault to unlock.",
    read: (settings) => settings.desktop_notifications !== false,
    write: (on) => ({ desktop_notifications: on }),
  },
  {
    title: "Your agent replied",
    description: "A chat you wrote to from this computer finished its reply.",
    read: (settings) => settings.notify_agent_replied === true,
    write: (on) => ({ notify_agent_replied: on }),
  },
  {
    title: "Your agent is done",
    description: "A scheduled chat finished a run.",
    read: (settings) => settings.notify_agent_done === true,
    write: (on) => ({ notify_agent_done: on }),
  },
];

/** Settings > Chats and agents > Notifications: which notices to show while the window is closed or behind other apps. */
export default function NotificationsSetting({ settings, setSettings }: Pick<TabProps, "settings" | "setSettings">) {
  return (
    <SettingsSection title="Notifications" description="Shown while Conduit is closed or behind other apps.">
      {KINDS.map((kind) => (
        <SettingsRow
          key={kind.title}
          title={kind.title}
          description={kind.description}
          toggle={<Switch label={kind.title} checked={kind.read(settings)} onChange={(on) => setSettings((s) => ({ ...s, ...kind.write(on) }))} />}
        />
      ))}
    </SettingsSection>
  );
}

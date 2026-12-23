import { NavList } from "../ui";
import { SETTINGS_NAV } from "./settingsPages";
import type { SettingsTab } from "./SettingsHelpers";

interface SettingsNavProps {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
}

/** The harness finds the nav by `data-cv-settings-nav` (B2) and, until wave 4, by `w-52`. */
export default function SettingsNav({ activeTab, onTabChange }: SettingsNavProps) {
  return (
    <NavList
      data-cv-settings-nav=""
      items={SETTINGS_NAV}
      value={activeTab}
      onChange={(id) => onTabChange(id as SettingsTab)}
      className="w-52 shrink-0 overflow-y-auto border-r border-divider p-2"
    />
  );
}

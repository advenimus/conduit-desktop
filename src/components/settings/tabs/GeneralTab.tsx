import type { TabProps } from "../SettingsHelpers";
import StartupVaultSetting from "./StartupVaultSetting";
import UpdatesSetting from "./UpdatesSetting";
import DesktopSettings from "./DesktopSettings";

export default function GeneralTab({ onNavigate }: TabProps) {
  return (
    <div className="space-y-6">
      <StartupVaultSetting onOpenSecurity={() => onNavigate?.("security")} />
      <DesktopSettings />
      <UpdatesSetting />
    </div>
  );
}

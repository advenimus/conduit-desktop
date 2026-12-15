import { Button, SettingsRow } from "../../ui";
import { SettingsSection } from "../SettingsSection";
import { openAgentActivityView } from "../../../lib/openDashboard";
import { shortcutText, SHORTCUTS } from "../../../lib/shortcuts";

const SHORTCUT = SHORTCUTS.find((s) => s.id === "agent-activity");

/** Agent activity has its own view; Chats and agents points there. */
export default function AgentActivitySetting({ onClose }: { onClose: () => void }) {
  return (
    <SettingsSection title="Agent activity" data-cv-agent-activity-link="">
      <SettingsRow
        title="Activity log"
        description={`What agents and paired phones did with Conduit's tools, kept encrypted on this computer for 90 days${SHORTCUT ? ` (${shortcutText(SHORTCUT)})` : ""}.`}
        control={
          <Button
            size="sm"
            onClick={() => {
              onClose();
              openAgentActivityView();
            }}
          >
            Open agent activity
          </Button>
        }
      />
    </SettingsSection>
  );
}

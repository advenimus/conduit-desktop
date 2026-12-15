import { Button, SettingsRow } from "../../ui";
import { openAgentActivityView } from "../../../lib/openDashboard";
import { shortcutText, SHORTCUTS } from "../../../lib/shortcuts";
import { RowActions } from "../SettingsSection";

const SHORTCUT = SHORTCUTS.find((s) => s.id === "agent-activity");

/** Agent activity has its own view now; Settings points there. */
export default function AgentActivityTab({ onClose }: { onClose: () => void }) {
  return (
    <div data-cv-agent-activity-link="">
      <SettingsRow
        title="Activity log"
        description={`What agents and paired phones did with Conduit's tools, kept encrypted on this computer for 90 days${SHORTCUT ? ` (${shortcutText(SHORTCUT)})` : ""}.`}
        titleAside={
          <RowActions>
            <Button
              size="sm"
              onClick={() => {
                onClose();
                openAgentActivityView();
              }}
            >
              Open agent activity
            </Button>
          </RowActions>
        }
      />
    </div>
  );
}

import { Button } from "../../ui";
import { openAgentActivityView } from "../../../lib/openDashboard";
import { shortcutText, SHORTCUTS } from "../../../lib/shortcuts";
import { HINT, SECTION_LABEL } from "../settings-styles";

const SHORTCUT = SHORTCUTS.find((s) => s.id === "agent-activity");

/** Agent activity has its own view now; Settings points there. */
export default function AgentActivityTab({ onClose }: { onClose: () => void }) {
  return (
    <div data-cv-agent-activity-link="" className="space-y-3">
      <div>
        <h3 className={`${SECTION_LABEL} mb-1`}>Agent activity</h3>
        <p className={HINT}>
          Every action AI agents and paired phones took with Conduit's tools on this computer: what they did, where, whether
          you were asked and who answered. Kept encrypted on this computer for 90 days, never synced.
        </p>
        {SHORTCUT && <p className={HINT}>Open it any time from Tools, Agent Activity ({shortcutText(SHORTCUT)}).</p>}
      </div>
      <Button
        icon="history"
        onClick={() => {
          onClose();
          openAgentActivityView();
        }}
      >
        Open Agent activity
      </Button>
    </div>
  );
}

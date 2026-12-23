// A scheduled chat in a question: an agent's call to set one up, change, pause, resume or delete it.

import type { ReactNode } from "react";
import type { ScheduleTiming } from "../../../electron/services/scheduled/schedule-timing";
import { timingLabel } from "../../lib/scheduleLabels";
import { modeLabel } from "../../lib/approvalModes";
import { useSettingsStore } from "../../stores/settingsStore";
import type { ApprovalMode } from "../../lib/chatEvents";
import ProviderName from "./ProviderName";
import { Tag } from "../ui";
import { effortLabel, type ChatEffort } from "../../lib/chatContext";

type ScheduleField = "name" | "instructions" | "provider" | "model" | "effort" | "approval_mode" | "vaults" | "timing" | "paused";

/** A scheduled chat in a question, as the main process's approval queue sends it. */
export interface ScheduleInQuestion {
  action: "create" | "change" | "pause" | "resume" | "delete";
  current_name: string | null;
  name: string;
  instructions: string;
  provider: "claude" | "codex";
  model: string | null;
  effort: ChatEffort | null;
  approval_mode: ApprovalMode;
  vaults: { kind: "all" } | { kind: "chosen"; vaults: { id: string; name: string }[] };
  timing: ScheduleTiming;
  paused: boolean;
  changes: ScheduleField[];
}

export { scheduleQuestionTitle } from "../../../electron/services/chats/question-words";

function Row({ label, changed, children }: { label: string; changed: boolean; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 wrap-anywhere text-ink-secondary allow-select">
        {children}
        {changed && (
          <Tag tone="warning" title="Changed by this call" className="ml-2">
            Changed
          </Tag>
        )}
      </dd>
    </>
  );
}

/** The scheduled chat's rows for a question's list of details, with what a change changes marked. */
export function ScheduleRows({ schedule }: { schedule: ScheduleInQuestion }) {
  const fullAutoAllowed = useSettingsStore((s) => s.fullAutoAllowed);
  const changed = (...fields: ScheduleField[]) => fields.some((f) => schedule.changes.includes(f));
  const vaults = schedule.vaults.kind === "all" ? "Every open vault" : schedule.vaults.vaults.map((v) => v.name).join(", ");
  const showState = schedule.paused || changed("paused");
  const runsOn = [schedule.model, schedule.effort && `${effortLabel(schedule.effort)} effort`].filter(Boolean).join(", ");
  return (
    <>
      <Row label="Name" changed={changed("name")}>{schedule.name}</Row>
      <Row label="Each run" changed={changed("instructions")}>
        <span className="whitespace-pre-wrap">{schedule.instructions}</span>
      </Row>
      <Row label="When" changed={changed("timing")}>{timingLabel(schedule.timing)}</Row>
      <Row label="Vaults" changed={changed("vaults")}>{vaults}</Row>
      <Row label="Mode" changed={changed("approval_mode")}>
        {schedule.approval_mode === "full_auto" && fullAutoAllowed ? (
          <span className="text-warning">Full auto: runs act without asking</span>
        ) : (
          modeLabel(schedule.approval_mode, fullAutoAllowed)
        )}
      </Row>
      <Row label="Agent" changed={changed("provider", "model", "effort")}>
        <ProviderName provider={schedule.provider} />
        {runsOn && ` (${runsOn})`}
      </Row>
      {showState && (
        <Row label="State" changed={changed("paused")}>{schedule.paused ? "Paused" : "Runs on its schedule"}</Row>
      )}
    </>
  );
}

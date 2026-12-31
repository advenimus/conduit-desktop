// A scheduled chat in a question: an agent's call to set one up, change, pause, resume or delete it.

import type { ReactNode } from "react";
import type { ScheduleTiming } from "../../../electron/services/scheduled/schedule-timing";
import { timingLabel } from "../../lib/scheduleLabels";
import { modeLabel } from "../../lib/approvalModes";
import { useSettingsStore } from "../../stores/settingsStore";
import type { ApprovalMode } from "../../lib/chatEvents";
import ProviderName from "./ProviderName";
import { actionText } from "./ActionText";
import { Fact, Tag, type ApprovalFact } from "@conduit/design-system";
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

function Changed() {
  return (
    <Tag tone="warning" title="Changed by this call" className="ml-2">
      Changed
    </Tag>
  );
}

function modeWords(mode: ApprovalMode, fullAutoAllowed: boolean): ReactNode {
  if (mode === "full_auto" && fullAutoAllowed) return <span className="text-warning">Full auto: runs act without asking</span>;
  return modeLabel(mode, fullAutoAllowed);
}

function scheduleFacts(schedule: ScheduleInQuestion, fullAutoAllowed: boolean): ApprovalFact[] {
  const isChanged = (...fields: ScheduleField[]) => fields.some((f) => schedule.changes.includes(f));
  const fact = (label: string, value: ReactNode, ...fields: ScheduleField[]): ApprovalFact => ({
    label,
    value: (
      <>
        {value}
        {isChanged(...fields) && <Changed />}
      </>
    ),
  });
  const vaults = schedule.vaults.kind === "all" ? "Every open vault" : schedule.vaults.vaults.map((v) => v.name).join(", ");
  const runsOn = [schedule.model && actionText(schedule.model), schedule.effort && `${effortLabel(schedule.effort)} effort`].filter(Boolean).join(", ");
  const agent = (
    <>
      <ProviderName provider={schedule.provider} />
      {runsOn && ` (${runsOn})`}
    </>
  );
  const showsState = schedule.paused || isChanged("paused");
  return [
    fact("Name", actionText(schedule.name), "name"),
    fact("Each run", <span className="whitespace-pre-wrap">{actionText(schedule.instructions)}</span>, "instructions"),
    fact("When", timingLabel(schedule.timing), "timing"),
    fact("Vaults", vaults, "vaults"),
    fact("Mode", modeWords(schedule.approval_mode, fullAutoAllowed), "approval_mode"),
    fact("Agent", agent, "provider", "model", "effort"),
    ...(showsState ? [fact("State", schedule.paused ? "Paused" : "Runs on its schedule", "paused")] : []),
  ];
}

/** The scheduled chat's facts for a question, with what a change changes marked; none for a question about something else. */
export function useScheduleFacts(schedule: ScheduleInQuestion | undefined): readonly ApprovalFact[] {
  const fullAutoAllowed = useSettingsStore((s) => s.fullAutoAllowed);
  return schedule ? scheduleFacts(schedule, fullAutoAllowed) : [];
}

/** The scheduled chat's facts, for a question's FactList. */
export function ScheduleFacts({ schedule }: { schedule: ScheduleInQuestion }) {
  return useScheduleFacts(schedule).map(({ label, value }) => (
    <Fact key={label} label={label}>
      {value}
    </Fact>
  ));
}

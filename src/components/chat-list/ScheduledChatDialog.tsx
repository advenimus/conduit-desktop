import { useRef, useState } from "react";
import { Button, Callout, Checkbox, Dialog, DialogBody, DialogFooter, DialogHeader, FIELD_LABEL_CLASS, FormField, Select, TextInput, Textarea, cx } from "@conduit/design-system";
import ChatReachPicker from "../chat/ChatReachPicker";
import { FULL_AUTO_NOTE, MODE_HINTS, fullAutoLockedNote, modeChoices } from "../../lib/approvalModes";
import { WEEKDAYS } from "../../lib/scheduleLabels";
import type { ApprovalMode, ChatProvider, VaultReach } from "../../lib/chatEvents";
import { defaultEffort, defaultEffortFor, effortLabel, effortsFor, startingChoice, type ChatDefaults, type ChatEffort } from "../../lib/chatContext";
import { useSettingsStore } from "../../stores/settingsStore";
import { modelLabel, startingRows } from "../chat/chatModelMenu";
import type { ScheduledChat, ScheduledChatForm } from "../../stores/scheduledChatsStore";
import { useAiStore } from "../../stores/aiStore";
import { planNote } from "../../lib/planCopy";
import PlanBadge from "../settings/PlanBadge";
import SeePlansLink from "../upgrade/SeePlansLink";

const NAME_MAX = 80;
const HOURS_MAX = 24;
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
const PROVIDERS: ReadonlyArray<{ value: ChatProvider; label: string }> = [
  { value: "claude", label: "Claude" },
  { value: "codex", label: "Codex" },
];
const REPEATS = [
  { value: "daily", label: "Every day" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
  { value: "hours", label: "Every so many hours" },
] as const;
type Repeats = (typeof REPEATS)[number]["value"];

interface Draft {
  name: string;
  instructions: string;
  provider: ChatProvider;
  model: string | null;
  effort: ChatEffort | null;
  approvalMode: ApprovalMode;
  reach: VaultReach;
  memoryOff: boolean;
  repeats: Repeats;
  time: string;
  weekday: number;
  day: number;
  every: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A new scheduled chat starts on the provider, model and effort set for new chats. */
function draftOf(chat: ScheduledChat | null, defaults: ChatDefaults): Draft {
  const provider = defaults.provider ?? "claude";
  const blank: Draft = { name: "", instructions: "", provider, ...startingChoice(defaults, provider), approvalMode: "ask_for_changes", reach: { kind: "all" }, memoryOff: false, repeats: "daily", time: "09:00", weekday: 1, day: 1, every: 6 };
  if (!chat) return blank;
  const t = chat.timing;
  const timed = t.kind === "hours" ? {} : { time: `${pad(t.hour)}:${pad(t.minute)}` };
  return {
    ...blank,
    ...timed,
    name: chat.name,
    instructions: chat.instructions,
    provider: chat.provider,
    model: chat.model,
    effort: chat.effort,
    approvalMode: chat.approvalMode,
    reach: chat.reach,
    memoryOff: chat.memoryOff,
    repeats: t.kind,
    ...(t.kind === "weekly" ? { weekday: t.weekday } : {}),
    ...(t.kind === "monthly" ? { day: t.day } : {}),
    ...(t.kind === "hours" ? { every: t.every } : {}),
  };
}

function timingOf(d: Draft): ScheduledChatForm["timing"] {
  if (d.repeats === "hours") return { kind: "hours", every: d.every };
  const [hour, minute] = d.time.split(":").map(Number);
  if (d.repeats === "weekly") return { kind: "weekly", weekday: d.weekday, hour, minute };
  if (d.repeats === "monthly") return { kind: "monthly", day: d.day, hour, minute };
  return { kind: "daily", hour, minute };
}

function formOf(d: Draft): ScheduledChatForm {
  return {
    name: d.name,
    instructions: d.instructions,
    provider: d.provider,
    model: d.model,
    effort: d.effort,
    approvalMode: d.approvalMode,
    reach: d.reach.kind === "all" ? "all" : d.reach.vaults.map((v) => v.id),
    memoryOff: d.memoryOff,
    timing: timingOf(d),
  };
}

interface Problems {
  name?: string;
  instructions?: string;
}

function problemsOf(d: Draft): Problems {
  return {
    ...(d.name.trim() === "" ? { name: "Name the scheduled chat." } : {}),
    ...(d.instructions.trim() === "" ? { instructions: "Say what the scheduled chat should do." } : {}),
  };
}

function WhenFields({ draft, set }: { draft: Draft; set: (change: Partial<Draft>) => void }) {
  return (
    <div className="flex items-start gap-3">
      <FormField label="Repeats" className="flex-1">
        <Select aria-label="Repeats" value={draft.repeats} onChange={(e) => set({ repeats: e.target.value as Repeats })}>
          {REPEATS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </Select>
      </FormField>
      {draft.repeats === "weekly" && (
        <FormField label="Day of the week" className="flex-1">
          <Select aria-label="Day of the week" value={draft.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>
            {WEEKDAYS.map((name, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      {draft.repeats === "monthly" && (
        <FormField label="Day of the month" className="w-36" description={draft.day > 28 ? "Or the month's last day" : undefined}>
          <Select aria-label="Day of the month" value={draft.day} onChange={(e) => set({ day: Number(e.target.value) })}>
            {DAYS.map((day) => (
              <option key={day} value={day}>
                {day}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      {draft.repeats === "hours" ? (
        <FormField label="Hours between runs" className="w-36" description="Counted from when you save">
          <TextInput aria-label="Hours between runs" type="number" min={1} max={HOURS_MAX} value={draft.every} onChange={(e) => set({ every: Number(e.target.value) })} />
        </FormField>
      ) : (
        <FormField label="Time" className="w-32">
          <TextInput aria-label="Time" type="time" required value={draft.time} onChange={(e) => set({ time: e.target.value })} />
        </FormField>
      )}
    </div>
  );
}

/** The agent, its model and its effort; another agent starts on its own defaults from Settings. */
function AgentFields({ draft, set }: { draft: Draft; set: (change: Partial<Draft>) => void }) {
  const rows = startingRows(draft.provider);
  // A model the agent named that the list does not offer stays in it.
  const listed = draft.model === null || rows.some((r) => r.value === draft.model);
  const chooseProvider = (provider: ChatProvider) => set({ provider, ...startingChoice(useSettingsStore.getState().chatDefaults, provider) });
  const chooseModel = (model: string | null) => {
    const saved = defaultEffortFor(useSettingsStore.getState().chatDefaults, draft.provider, model);
    const kept = draft.effort !== null && effortsFor(draft.provider, model, []).includes(draft.effort) ? draft.effort : null;
    set({ model, effort: saved ?? kept });
  };
  return (
    <div className="flex items-start gap-3">
      <FormField label="Agent" className="w-28">
        <Select aria-label="Agent" value={draft.provider} onChange={(e) => chooseProvider(e.target.value as ChatProvider)}>
          {PROVIDERS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label="Model" className="flex-1">
        <Select aria-label="Model" value={draft.model ?? ""} onChange={(e) => chooseModel(e.target.value === "" ? null : e.target.value)}>
          {!listed && draft.model !== null && <option value={draft.model}>{modelLabel(draft.provider, draft.model)}</option>}
          {rows.map((r) => (
            <option key={r.value ?? ""} value={r.value ?? ""}>
              {r.label}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label="Effort" className="w-32">
        <Select
          aria-label="Effort"
          value={draft.effort ?? defaultEffort(draft.provider) ?? ""}
          onChange={(e) => set({ effort: e.target.value === "" ? null : (e.target.value as ChatEffort) })}
        >
          {defaultEffort(draft.provider) === null && <option value="">Default</option>}
          {effortsFor(draft.provider, draft.model, []).map((level) => (
            <option key={level} value={level}>
              {effortLabel(level)}
            </option>
          ))}
        </Select>
      </FormField>
    </div>
  );
}

function modeDescription(mode: ApprovalMode, fullAutoAllowed: boolean): string {
  if (mode === "full_auto") return fullAutoAllowed ? FULL_AUTO_NOTE : fullAutoLockedNote(mode);
  return fullAutoAllowed ? MODE_HINTS[mode] : `${MODE_HINTS[mode]} ${fullAutoLockedNote(mode)}`;
}

/** Creates a scheduled chat, or changes one: what it says, when it runs, its approval mode and its vaults. */
export default function ScheduledChatDialog({ chat, onSave, onClose }: {
  chat: ScheduledChat | null;
  onSave: (form: ScheduledChatForm) => Promise<void>;
  onClose: () => void;
}) {
  const fullAutoAllowed = useSettingsStore((s) => s.fullAutoAllowed);
  const [draft, setDraft] = useState(() => draftOf(chat, useSettingsStore.getState().chatDefaults));
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  const [saving, setSaving] = useState(false);
  const planBlocksRuns = useAiStore((s) => s.tierCapabilities?.scheduled_chats_enabled === false);
  const nameBox = useRef<HTMLInputElement>(null);
  const instructionsBox = useRef<HTMLTextAreaElement>(null);
  const set = (change: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...change }));
    setProblems((p) => ({ ...p, ...(change.name !== undefined ? { name: undefined } : {}), ...(change.instructions !== undefined ? { instructions: undefined } : {}) }));
  };

  const save = async () => {
    const found = problemsOf(draft);
    setProblems(found);
    if (found.name) return void nameBox.current?.focus();
    if (found.instructions) return void instructionsBox.current?.focus();
    setSaving(true);
    setError(null);
    try {
      await onSave(formOf(draft));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      title={chat ? "Change scheduled chat" : "New scheduled chat"}
      description="Each run is a chat in your list, and stops to ask when it needs you."
      onClose={onClose}
      width={520}
      data-cv-scheduled-dialog=""
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      layout="custom"
    >
      <DialogHeader className="shrink-0" />
      <div className="flex min-h-0 flex-1 flex-col border-y border-hairline">
        <DialogBody divided>
          <div className="space-y-4">
            {planBlocksRuns && (
              <div data-cv-scheduled-dialog-plan="" className="flex items-start gap-2">
                <PlanBadge />
                <p className="min-w-0 flex-1 pt-0.5 text-meta text-ink-muted">{planNote("Running scheduled chats")} You can set one up now; it is kept.</p>
                <SeePlansLink className="mt-0.5 shrink-0" />
              </div>
            )}
            <FormField label="Name" required error={problems.name}>
              <TextInput ref={nameBox} aria-label="Name" aria-required value={draft.name} maxLength={NAME_MAX} autoFocus onChange={(e) => set({ name: e.target.value })} />
            </FormField>
            <FormField label="Instructions" required description="Sent to the agent as the first message of each run." error={problems.instructions}>
              <Textarea ref={instructionsBox} aria-label="Instructions" aria-required rows={4} value={draft.instructions} onChange={(e) => set({ instructions: e.target.value })} />
            </FormField>
            <WhenFields draft={draft} set={set} />
            <AgentFields draft={draft} set={set} />
            <FormField label="Approval mode" description={modeDescription(draft.approvalMode, fullAutoAllowed)}>
              <Select aria-label="Approval mode" value={draft.approvalMode} onChange={(e) => set({ approvalMode: e.target.value as ApprovalMode })}>
                {modeChoices(draft.approvalMode, fullAutoAllowed).map((m) => (
                  <option key={m.value} value={m.value} disabled={m.disabled}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </FormField>
            <div>
              <span className={cx("mb-1", FIELD_LABEL_CLASS)}>Can reach</span>
              <ChatReachPicker reach={draft.reach} onChange={(reach) => set({ reach })} className="w-full" />
            </div>
            <Checkbox checked={draft.memoryOff} onChange={(memoryOff) => set({ memoryOff })} description="Each run loads no memories and saves none.">
              Don't use memory
            </Checkbox>
          </div>
        </DialogBody>
      </div>
      {/* Beside the buttons and not at the end of the fields, where it can be out of sight. */}
      {error && (
        <div className="px-4 pt-3">
          <Callout tone="danger">{error}</Callout>
        </div>
      )}
      <DialogFooter divided>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={saving} disabled={saving}>
          {chat ? "Save" : "Create"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

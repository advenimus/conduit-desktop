import { Card, IconSlot, Select, cx } from "../ui";
import { HINT } from "../settings/settings-styles";

interface IdleLockOption {
  readonly minutes: number;
  readonly label: string;
}

export const IDLE_LOCK_OPTIONS: readonly IdleLockOption[] = [
  { minutes: 0, label: "Off" },
  { minutes: 5, label: "After 5 minutes" },
  { minutes: 15, label: "After 15 minutes" },
  { minutes: 30, label: "After 30 minutes" },
  { minutes: 60, label: "After 1 hour" },
];

/** What the main process honors: any positive whole number of minutes; anything else is Off. */
export function normalizeIdleMinutes(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

/** The menu, plus "Custom (N min)" in order for a stored value it does not list, so it shows and saves as is. */
export function idleLockOptions(minutes: number): readonly IdleLockOption[] {
  if (IDLE_LOCK_OPTIONS.some((o) => o.minutes === minutes)) return IDLE_LOCK_OPTIONS;
  return [...IDLE_LOCK_OPTIONS, { minutes, label: `Custom (${minutes} min)` }].sort((a, b) => a.minutes - b.minutes);
}

interface IdleLockSettingProps {
  minutes: unknown;
  onChange: (minutes: number) => void;
}

/** "Lock vaults when idle" (off by default), for every vault on this computer; saved with the Settings dialog. */
export default function IdleLockSetting({ minutes, onChange }: IdleLockSettingProps) {
  const value = normalizeIdleMinutes(minutes);
  return (
    <Card className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <IconSlot icon="clock" size={20} className={cx("shrink-0", value > 0 ? "text-link" : "text-ink-muted")} />
        <div className="min-w-0">
          <p className="text-body font-semibold text-ink">Lock vaults when idle</p>
          <p className={`mt-0.5 ${HINT}`}>Locks every vault that is not trusted when this computer is idle or its screen locks. Their open connections close. Trusted vaults stay open.</p>
        </div>
      </div>
      <div className="w-40 shrink-0">
        <Select value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label="Lock vaults when idle">
          {idleLockOptions(value).map((o) => (
            <option key={o.minutes} value={o.minutes}>{o.label}</option>
          ))}
        </Select>
      </div>
    </Card>
  );
}

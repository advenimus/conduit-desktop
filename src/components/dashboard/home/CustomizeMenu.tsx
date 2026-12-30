import { useRef, useState } from "react";
import {
  BACKUP_STALE_OPTIONS,
  HOME_SECTION_IDS,
  HOME_SECTION_LABELS,
  PASSWORD_AGE_OPTIONS,
  type HomeSectionId,
} from "../../../types/dashboard";
import { dashboardApi } from "../../../lib/dashboardApi";
import ConfirmDialog from "../../common/ConfirmDialog";
import { toast } from "../../common/Toast";
import { Button, Checkbox, FormField, Popover, SECTION_LABEL_CLASS, Select } from "@conduit/design-system";
import { passwordPeriodText } from "./attention";
import { useHomeSettings } from "./useHomeSettings";
import { useHomeVaults } from "./homeVaults";

const NEVER = "never";

function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "the open vaults";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function GroupLabel({ children }: { children: string }) {
  return <p className={SECTION_LABEL_CLASS}>{children}</p>;
}

/** Customize (docs/DASHBOARD.md 4.9). `onHistoryCleared` runs after Clear connection history succeeds. */
export default function CustomizeMenu({ onHistoryCleared }: { onHistoryCleared: () => void }) {
  const { settings, update } = useHomeSettings();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);

  const setShown = (id: HomeSectionId, shown: boolean) => {
    const hidden = new Set(settings.hidden);
    if (shown) hidden.delete(id);
    else hidden.add(id);
    update({ hidden: HOME_SECTION_IDS.filter((x) => hidden.has(x)) });
  };

  const homeVaults = useHomeVaults();
  const vaultNames = homeVaults.map((h) => h.vault.name);

  // Clears the history of every open vault, as the confirm names them.
  const clearHistory = async () => {
    setConfirming(false);
    try {
      await Promise.all(homeVaults.map((h) => dashboardApi.historyClear(h.vault.id)));
      toast.success("Connection history cleared");
      onHistoryCleared();
    } catch (err) {
      console.warn("[home] connection_history_clear failed:", err);
      toast.error("Couldn't clear the connection history");
    }
  };

  return (
    <>
      <Button
        ref={anchorRef}
        icon="settings"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        Customize
      </Button>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} placement="bottom-end" className="w-72" aria-label="Customize Home">
        <div className="space-y-4 p-2">
          <p className="text-body font-semibold text-ink">Customize</p>
          <div className="space-y-2">
            <GroupLabel>Show on Home</GroupLabel>
            <div className="flex flex-col gap-2">
              {HOME_SECTION_IDS.map((id) => (
                <Checkbox key={id} checked={!settings.hidden.includes(id)} onChange={(on) => setShown(id, on)}>
                  {HOME_SECTION_LABELS[id]}
                </Checkbox>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <GroupLabel>Needs attention</GroupLabel>
            <FormField label="Warn about passwords older than">
              <Select
                value={settings.passwordAgeDays === null ? NEVER : String(settings.passwordAgeDays)}
                onChange={(e) => update({ passwordAgeDays: e.target.value === NEVER ? null : Number(e.target.value) })}
              >
                {PASSWORD_AGE_OPTIONS.map((days) =>
                  days === null ? (
                    <option key={NEVER} value={NEVER}>
                      Never
                    </option>
                  ) : (
                    <option key={days} value={String(days)}>
                      {passwordPeriodText(days)}
                    </option>
                  ),
                )}
              </Select>
            </FormField>
            <FormField label="Warn about backups older than">
              <Select value={String(settings.backupStaleDays)} onChange={(e) => update({ backupStaleDays: Number(e.target.value) })}>
                {BACKUP_STALE_OPTIONS.map((days) => (
                  <option key={days} value={String(days)}>
                    {days} days
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <div className="border-t border-hairline pt-3">
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                setOpen(false);
                setConfirming(true);
              }}
            >
              Clear connection history...
            </Button>
          </div>
        </div>
      </Popover>
      {confirming && (
        <ConfirmDialog
          title="Clear connection history?"
          message={`This removes the list of past connections of ${listNames(vaultNames)} on this device. Your entries do not change.`}
          confirmLabel="Clear history"
          variant="danger"
          onConfirm={() => void clearHistory()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}

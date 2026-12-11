import { useEffect, useState } from "react";
import { savedPathsOf, startupVaultsOf, useStartupVaultStore, type StartupItem } from "../../../stores/startupVaultStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useTeamStore } from "../../../stores/teamStore";
import { useAuthStore } from "../../../stores/authStore";
import { choiceFor } from "../../../lib/startup-vault";
import { isMacPlatform, toastAutoUnlockOff, toastStartupCleared, toastStartupSet, vaultName } from "../../../lib/startup-vault-copy";
import { errorText } from "../../../lib/errorText";
import { toast } from "../../common/Toast";
import ConfirmDialog from "../../common/ConfirmDialog";
import { Button, IconSlot, Kbd, SectionHeader, Select, SettingsRow } from "../../ui";

interface StartupVaultSettingProps {
  onOpenSecurity?: () => void;
}

const SEVERAL = "several";

/** The select's value: "automatic", "hub", "p:<path>", "t:<team vault id>", or "several" for two or more vaults. */
export function startupValue(list: readonly StartupItem[] | null, teamMember: boolean): string {
  if (list === null) return teamMember ? "automatic" : "hub";
  if (list.length === 0) return "hub";
  if (list.length > 1) return SEVERAL;
  const only = list[0];
  return only.kind === "team" ? `t:${only.teamVaultId}` : `p:${only.path}`;
}

function parentFolder(p: string): string {
  const parts = p.split(/[/\\]/);
  return parts.length > 1 ? (parts[parts.length - 2] ?? "") : "";
}

/** Recent vaults as "{name}", or "{name} ({parent folder})" when two share a name (spec 2.4). */
export function personalLabels(paths: readonly string[]): ReadonlyMap<string, string> {
  const counts = new Map<string, number>();
  for (const p of paths) counts.set(vaultName(p), (counts.get(vaultName(p)) ?? 0) + 1);
  return new Map(paths.map((p) => [p, (counts.get(vaultName(p)) ?? 0) > 1 ? `${vaultName(p)} (${parentFolder(p)})` : vaultName(p)]));
}

/** Settings > General > Startup (docs/AUTO_UNLOCK.md 2.4). Acts at once; not part of Save. */
export default function StartupVaultSetting({ onOpenSecurity }: StartupVaultSettingProps) {
  const status = useStartupVaultStore((s) => s.status);
  const recentVaults = useVaultStore((s) => s.recentVaults);
  const teamVaults = useTeamStore((s) => s.teamVaults);
  const { isTeamMember, authMode } = useAuthStore();
  const [confirm, setConfirm] = useState<{ value: string; oldNames: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void useStartupVaultStore.getState().refresh();
  }, []);

  const teamMember = isTeamMember && (authMode === "authenticated" || authMode === "cached");
  const list = startupVaultsOf(status);
  const saved = savedPathsOf(status);
  const value = startupValue(list, teamMember);
  const startupPaths = (list ?? []).flatMap((v) => (v.kind === "personal" ? [v.path] : []));
  const personalPaths = [...recentVaults, ...startupPaths.filter((p) => !recentVaults.includes(p))];
  const labels = personalLabels(personalPaths);
  const teamName = (id: string) => teamVaults.find((t) => t.id === id)?.name ?? "Team vault";
  const nameOf = (v: string) => (v.startsWith("p:") ? vaultName(v.slice(2)) : v.startsWith("t:") ? teamName(v.slice(2)) : null);
  const itemName = (v: StartupItem) => (v.kind === "personal" ? (labels.get(v.path) ?? vaultName(v.path)) : teamName(v.teamVaultId));
  /** The vaults whose saved unlock a new choice would forget. */
  const leaving = (next: string) => saved.filter((p) => `p:${p}` !== next);

  const apply = async (next: string) => {
    setBusy(true);
    try {
      const prevNames = (list ?? []).map(itemName);
      const forgetting = leaving(next);
      const { forgot } = await useStartupVaultStore.getState().setStartup(choiceFor(next));
      if (forgot) for (const p of forgetting) toastAutoUnlockOff(vaultName(p));
      const nextName = nameOf(next);
      if (nextName) toastStartupSet(nextName);
      else for (const prevName of prevNames) toastStartupCleared(prevName, false);
    } catch (err) {
      toast.error("Couldn't change the startup vault", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };

  const onChange = (next: string) => {
    if (next === value || next === SEVERAL) return;
    const forgetting = leaving(next);
    if (forgetting.length > 0) {
      setConfirm({ value: next, oldNames: forgetting.map(vaultName).join(", ") });
      return;
    }
    void apply(next);
  };

  const keys = isMacPlatform(status?.platform) ? (
    <>
      <Kbd>Shift</Kbd> or <Kbd>Option</Kbd>
    </>
  ) : (
    <Kbd>Shift</Kbd>
  );

  return (
    <div>
      <SectionHeader title="Startup" />
      <SettingsRow
        title="Open at startup"
        description={
          <>
            Which vaults open when Conduit starts. Hold {keys} while it starts to open none, once.
          </>
        }
      >
        <Select value={value} onChange={(e) => onChange(e.target.value)} disabled={busy} aria-label="Open at startup">
          {teamMember && <option value="automatic">Last team vault used</option>}
          {value === SEVERAL && (
            <option value={SEVERAL} disabled>
              {`${list?.length ?? 0} vaults`}
            </option>
          )}
          <option value="hub">No vault</option>
          {personalPaths.length > 0 && (
            <optgroup label="Personal vaults">
              {personalPaths.map((p) => (
                <option key={p} value={`p:${p}`}>
                  {labels.get(p)}
                </option>
              ))}
            </optgroup>
          )}
          {teamMember && teamVaults.length > 0 && (
            <optgroup label="Team vaults">
              {teamVaults.map((t) => (
                <option key={t.id} value={`t:${t.id}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
        {value === "automatic" && (
          <p className="mt-1 text-label text-ink-muted">
            Conduit reconnects to the team vault you used last. Otherwise no vault opens.
          </p>
        )}
        {value === SEVERAL && (
          <p className="mt-1 text-label text-ink-muted">
            Opens {(list ?? []).map(itemName).join(", ")}. Change it from a vault's menu in the Vaults pane: Open at startup or Stop opening at startup.
          </p>
        )}
        {(list ?? []).some((v) => v.kind === "team") && <p className="mt-1 text-label text-ink-muted">Team vaults open without a password on this computer.</p>}
        {saved.length > 0 && (
          <p className="mt-1 flex items-center gap-1 text-label text-ink-muted">
            <IconSlot icon="lockOpen" size={12} />
            {value === SEVERAL ? `${saved.map(vaultName).join(", ")} ${saved.length === 1 ? "unlocks" : "unlock"}` : "Unlocks"} automatically on this computer. Change in{" "}
            <Button variant="link" size="sm" onClick={onOpenSecurity}>
              Security
            </Button>
          </p>
        )}
      </SettingsRow>
      {confirm && (
        <ConfirmDialog
          title="Turn off automatic unlock?"
          message={`${confirm.oldNames} ${confirm.oldNames.includes(", ") ? "unlock" : "unlocks"} automatically at startup. Choosing another startup vault turns that off and forgets the saved password.`}
          confirmLabel="Continue"
          layer="stacked"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const next = confirm.value;
            setConfirm(null);
            void apply(next);
          }}
        />
      )}
    </div>
  );
}

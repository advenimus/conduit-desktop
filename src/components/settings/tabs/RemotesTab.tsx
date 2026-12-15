import { useCallback, useEffect, useId, useState } from "react";
import { invoke, listenSync } from "../../../lib/electron";
import { QrcodeIcon } from "../../../lib/icons";
import { asRemotes, REMOTES_CHANGED_EVENT, remoteDetail, remoteName, hostName, type Remote } from "../../../lib/remotes";
import ConfirmDialog from "../../common/ConfirmDialog";
import { toast } from "../../common/Toast";
import { useAiStore } from "../../../stores/aiStore";
import { useAuthStore } from "../../../stores/authStore";
import { planNote } from "../../../lib/planCopy";
import { Button, Callout, EmptyState } from "../../ui";
import PlanBadge from "../PlanBadge";
import SeePlansLink from "../../upgrade/SeePlansLink";
import { HINT } from "../settings-styles";
import { SettingsSection } from "../SettingsSection";
import PairRemoteDialog from "./PairRemoteDialog";

const PAIRED_PHONES_HINT = "A paired phone can read and answer this computer's chats.";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function RemoteRow({ remote, onRemove }: { remote: Remote; onRemove: (r: Remote) => void }) {
  return (
    <div data-testid="remote-row" data-cv-remote-row={remote.id} className="flex items-center gap-4 border-b border-divider py-3 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="truncate text-body font-semibold text-ink">{remoteName(remote)}</p>
        <p className={HINT}>{remoteDetail(remote, Date.now())}</p>
      </div>
      <Button variant="ghost-danger" size="sm" onClick={() => onRemove(remote)}>
        Remove
      </Button>
    </div>
  );
}

function RemoteList({ title, remotes, onRemove }: { title: string; remotes: readonly Remote[]; onRemove: (r: Remote) => void }) {
  const id = useId();
  if (remotes.length === 0) return null;
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="pt-2 text-meta text-ink-muted">
        {title}
      </h3>
      {remotes.map((r) => (
        <RemoteRow key={r.id} remote={r} onRemove={onRemove} />
      ))}
    </section>
  );
}

/** Phones paired to this computer as remotes, and to the account's other computers. */
export default function RemotesTab({ onClose }: { onClose?: () => void } = {}) {
  const [pairing, setPairing] = useState(false);
  const [remotes, setRemotes] = useState<Remote[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Remote | null>(null);
  const planBlocksPairing = useAiStore((s) => s.tierCapabilities?.pairing_enabled === false);
  const localMode = useAuthStore((s) => s.authMode === "local");

  const load = useCallback(async () => {
    if (localMode) return;
    try {
      setRemotes(asRemotes(await invoke("remotes_list")));
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, [localMode]);

  useEffect(() => {
    void load();
    return listenSync(REMOTES_CHANGED_EVENT, () => void load());
  }, [load]);

  const remove = async (r: Remote) => {
    setRemoving(null);
    try {
      await invoke("remotes_remove", { id: r.id });
      toast.success(`${remoteName(r)} removed`);
    } catch (err) {
      toast.error(`Couldn't remove ${remoteName(r)}`, errorText(err));
    }
    await load();
  };

  const here = remotes.filter((r) => r.thisHost);
  const elsewhere = remotes.filter((r) => !r.thisHost);
  const pairButton = (label: string) => (
    <Button disabled={planBlocksPairing} onClick={() => setPairing(true)}>
      {label}
    </Button>
  );

  if (localMode) {
    return (
      <SettingsSection title="Paired phones" description={PAIRED_PHONES_HINT}>
        <EmptyState
          icon={QrcodeIcon}
          title="Pairing needs a Conduit account"
          description="Without an account, everything stays on this computer."
          action={
            <Button
              onClick={() => {
                onClose?.();
                useAuthStore.getState().exitToSignIn();
              }}
            >
              Sign in
            </Button>
          }
        />
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      title="Paired phones"
      description={PAIRED_PHONES_HINT}
      actions={planBlocksPairing ? <PlanBadge /> : undefined}
      className="space-y-3"
    >
      {error && <Callout tone="danger">{error}</Callout>}
      {planBlocksPairing && (
        <p className={HINT}>
          {planNote("Pairing a phone")} <SeePlansLink />
        </p>
      )}
      {here.length > 0 ? (
        <div className="space-y-3">
          <RemoteList title="On this computer" remotes={here} onRemove={setRemoving} />
          {pairButton("Pair another phone")}
        </div>
      ) : (
        <EmptyState
          icon={QrcodeIcon}
          title="Pair your phone with this computer"
          description="Open Conduit on your phone, signed in to the same account, and scan the code this computer shows."
          action={pairButton("Pair your phone")}
        />
      )}
      <RemoteList title="On your other computers" remotes={elsewhere} onRemove={setRemoving} />
      {pairing && (
        <PairRemoteDialog
          onClose={() => {
            setPairing(false);
            void load();
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Remove ${remoteName(removing)}?`}
          message={`${remoteName(removing)} loses access at once: it can no longer see or answer the chats of ${removing.thisHost ? (removing.hostName ?? "this computer") : hostName(removing)}. To use it again, pair it again.`}
          confirmLabel="Remove"
          variant="danger"
          closeOnEscape
          onConfirm={() => void remove(removing)}
          onCancel={() => setRemoving(null)}
        />
      )}
    </SettingsSection>
  );
}

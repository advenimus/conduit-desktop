import { useCallback, useEffect, useId, useState } from "react";
import { invoke, listenSync } from "../../../lib/electron";
import { DeviceMobileIcon, QrcodeIcon } from "../../../lib/icons";
import { asRemotes, REMOTES_CHANGED_EVENT, remoteDetail, remoteName, hostName, type Remote } from "../../../lib/remotes";
import ConfirmDialog from "../../common/ConfirmDialog";
import { toast } from "../../common/Toast";
import { useAiStore } from "../../../stores/aiStore";
import { useAuthStore } from "../../../stores/authStore";
import { planNote } from "../../../lib/planCopy";
import { Button, Callout, Card, EmptyState, IconSlot, SectionHeader } from "../../ui";
import PlanBadge from "../PlanBadge";
import SeePlansLink from "../../upgrade/SeePlansLink";
import { HINT, SECTION_LABEL } from "../settings-styles";
import PairRemoteDialog from "./PairRemoteDialog";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function RemoteRow({ remote, onRemove }: { remote: Remote; onRemove: (r: Remote) => void }) {
  return (
    <div data-testid="remote-row" data-cv-remote-row={remote.id} className="flex items-center gap-3 border-b border-divider py-3 last:border-0">
      <IconSlot icon={DeviceMobileIcon} size={20} className="shrink-0 text-ink-muted" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-body font-semibold text-ink">{remoteName(remote)}</p>
        <p className={`mt-0.5 ${HINT}`}>{remoteDetail(remote, Date.now())}</p>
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
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className={SECTION_LABEL}>
        {title}
      </h3>
      <Card className="py-0">
        {remotes.map((r) => (
          <RemoteRow key={r.id} remote={r} onRemove={onRemove} />
        ))}
      </Card>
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
  const pairButton = (label: string, variant: "primary" | "secondary") => (
    <Button variant={variant} disabled={planBlocksPairing} onClick={() => setPairing(true)}>
      {label}
    </Button>
  );

  if (localMode) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Paired phones" description="A paired phone can read and answer this computer's chats." />
        <EmptyState
          icon={QrcodeIcon}
          title="Pairing needs a Conduit account"
          description="Sign in to pair a phone. Without an account, everything stays on this computer."
          action={
            <Button
              variant="primary"
              className="mt-2"
              onClick={() => {
                onClose?.();
                useAuthStore.getState().exitToSignIn();
              }}
            >
              Sign In
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Paired phones"
        description="A paired phone can read and answer this computer's chats."
        actions={planBlocksPairing ? <PlanBadge /> : undefined}
      />
      {error && <Callout tone="danger">{error}</Callout>}
      {here.length > 0 ? (
        <div className="space-y-3">
          <RemoteList title="On this computer" remotes={here} onRemove={setRemoving} />
          {pairButton("Pair another phone", "secondary")}
        </div>
      ) : (
        <EmptyState
          icon={QrcodeIcon}
          title="Pair your phone with this computer"
          description="Open Conduit on your phone, signed in to the same account, and scan the code this computer shows."
          action={pairButton("Pair your phone", "primary")}
        />
      )}
      {planBlocksPairing && (
        <p className={`text-center ${HINT}`}>
          {planNote("Pairing a phone")} <SeePlansLink />
        </p>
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
    </div>
  );
}

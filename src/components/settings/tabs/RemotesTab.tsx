import { useCallback, useEffect, useId, useState } from "react";
import { invoke, listenSync } from "../../../lib/electron";
import { asRemotes, REMOTES_CHANGED_EVENT, remoteDetail, remoteName, hostName, type Remote } from "../../../lib/remotes";
import ConfirmDialog from "../../common/ConfirmDialog";
import { toast } from "../../common/Toast";
import { useAiStore } from "../../../stores/aiStore";
import { useAuthStore } from "../../../stores/authStore";
import { planNote } from "../../../lib/planCopy";
import { Button, Callout, SettingsRow } from "@conduit/design-system";
import PlanBadge from "../PlanBadge";
import SeePlansLink from "../../upgrade/SeePlansLink";
import { HINT, SECTION_LABEL } from "../settings-styles";
import { SettingsSection } from "../SettingsSection";
import PairRemoteDialog from "./PairRemoteDialog";

const PAIRED_PHONES_HINT = "A paired phone can read and answer this computer's chats.";
/** Something on the sheet that is not a row, spaced and ruled like one. */
const NOTICE = "border-b border-hairline py-3 last:border-0";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function RemoteRow({ remote, onRemove }: { remote: Remote; onRemove: (r: Remote) => void }) {
  return (
    <SettingsRow
      data-testid="remote-row"
      data-cv-remote-row={remote.id}
      title={remoteName(remote)}
      description={remoteDetail(remote, Date.now())}
      control={
        // Moved out by its own padding, so the word ends where the other rows' controls end.
        <Button variant="ghost-danger" size="sm" className="-mr-2" onClick={() => onRemove(remote)}>
          Remove
        </Button>
      }
    />
  );
}

function RemoteList({ title, remotes, onRemove }: { title: string; remotes: readonly Remote[]; onRemove: (r: Remote) => void }) {
  const id = useId();
  if (remotes.length === 0) return null;
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className={`-mb-1.5 pt-3 ${SECTION_LABEL}`}>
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
    <Button size="sm" disabled={planBlocksPairing} onClick={() => setPairing(true)}>
      {label}
    </Button>
  );

  if (localMode) {
    return (
      <SettingsSection title="Paired phones" description={PAIRED_PHONES_HINT}>
        <SettingsRow
          title="Pairing needs a Conduit account"
          description="Without an account, everything stays on this computer."
          control={
            <Button
              size="sm"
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
      // Inset so the badge ends where the rows' text ends.
      actions={planBlocksPairing ? <PlanBadge className="mr-1.5" /> : undefined}
    >
      {error && (
        <div className={NOTICE}>
          <Callout tone="danger">{error}</Callout>
        </div>
      )}
      {planBlocksPairing && (
        <p className={`${NOTICE} ${HINT}`}>
          {planNote("Pairing a phone")} <SeePlansLink />
        </p>
      )}
      {here.length > 0 ? (
        <>
          <RemoteList title="On this computer" remotes={here} onRemove={setRemoving} />
          {/* The last row above brings the space over it. */}
          <div className="border-b border-hairline pb-3 last:border-0">{pairButton("Pair another phone")}</div>
        </>
      ) : (
        <SettingsRow title="On this computer" description="None yet" control={pairButton("Pair your phone")} />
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

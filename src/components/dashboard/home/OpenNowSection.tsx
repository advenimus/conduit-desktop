import { useState } from "react";
import { Button, EntryChip, SessionCard, StatusDot, type EntryChipType } from "@conduit/design-system";
import type { SessionType } from "../../../stores/sessionStore";
import SessionPreview from "../../chat/SessionPreview";
import { entryAddress } from "../../entries/entryAddress";
import EntryTypeChip from "../../entries/EntryTypeChip";
import { EntryRowActions } from "./entryDisplay";
import HomeSection from "./HomeSection";
import { useHomeVaults, vaultLabel } from "./homeVaults";
import { showOpenSession } from "../../../lib/showSession";
import { useOpenNow, type HomeOpenSession } from "./openNow";

const SHOWN = 4;

/** A session of no entry takes the drawing of its kind; a shell on this computer has none of its own. */
const CHIP_OF_KIND: Partial<Record<SessionType, EntryChipType>> = { ssh: "ssh", rdp: "rdp", vnc: "vnc", web: "web", command: "command" };

/** A web page opened by its address, and not from an entry, goes by that whole address. The host says enough here. */
function cardName({ name, kind, entryId }: HomeOpenSession): string {
  if (kind !== "web" || entryId !== null || !/^https?:/i.test(name)) return name;
  return entryAddress({ entry_type: "web", host: name, username: null }) ?? name;
}

function OpenCard({ session, vaultName }: { session: HomeOpenSession; vaultName: string | null }) {
  return (
    <SessionCard
      data-cv-home-open={session.sessionId}
      name={<span data-home-name="">{cardName(session)}</span>}
      description={
        <>
          {session.usedBy}
          {vaultName && (
            <>
              {" · "}
              <span data-home-vault="">{vaultName}</span>
            </>
          )}
        </>
      }
      chip={session.entry ? <EntryTypeChip entry={session.entry} /> : <EntryChip type={CHIP_OF_KIND[session.kind]} />}
      status={session.connecting ? <StatusDot state="connecting" title="Connecting..." /> : undefined}
      actions={session.entry && <EntryRowActions entryId={session.entry.id} vaultId={session.vaultId ?? undefined} />}
      onClick={() => showOpenSession(session)}
    >
      <SessionPreview form="card" sessionId={session.sessionId} connectionType={session.kind} connecting={session.connecting} />
    </SessionCard>
  );
}

/** Open now: every open session with what is on its screen, newest first. A click brings it forward. */
export default function OpenNowSection() {
  const sessions = useOpenNow();
  const homeVaults = useHomeVaults();
  const [all, setAll] = useState(false);

  if (sessions.length === 0) return null;
  const more = sessions.length > SHOWN;
  return (
    <HomeSection
      title="Open now"
      actions={
        more && (
          <Button variant="ghost" size="sm" className="-mr-2" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer" : "Show all"}
          </Button>
        )
      }
    >
      <div className="grid grid-cols-1 gap-3.5 @xl:grid-cols-2">
        {(all ? sessions : sessions.slice(0, SHOWN)).map((session) => (
          <OpenCard key={session.sessionId} session={session} vaultName={session.vaultId ? vaultLabel(homeVaults, session.vaultId) : null} />
        ))}
      </div>
    </HomeSection>
  );
}

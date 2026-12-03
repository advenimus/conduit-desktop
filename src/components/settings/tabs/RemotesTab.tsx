import { useState } from "react";
import { QrcodeIcon } from "../../../lib/icons";
import { Button, EmptyState, SectionHeader } from "../../ui";
import PairRemoteDialog from "./PairRemoteDialog";

/** Phones paired to this computer as remotes. */
export default function RemotesTab() {
  const [pairing, setPairing] = useState(false);
  return (
    <div className="space-y-6">
      <SectionHeader title="Remotes" description="A paired remote can read and answer this computer's chats." />
      <EmptyState
        icon={QrcodeIcon}
        title="Pair your phone with this computer"
        description="Open Conduit on your phone, signed in to the same account, and scan the code this computer shows."
        action={<Button variant="primary" onClick={() => setPairing(true)}>Pair a remote</Button>}
      />
      {pairing && <PairRemoteDialog onClose={() => setPairing(false)} />}
    </div>
  );
}

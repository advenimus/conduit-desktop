import { useEffect, useState } from "react";
import { useSessionStore, type SessionType } from "../../stores/sessionStore";
import { useEntryStore } from "../../stores/entryStore";
import { connectionErrorText, friendlyConnectionError, localNetworkSettingsAppName, mayBeLocalNetworkBlock } from "../../lib/errorMessages";
import { invoke } from "../../lib/electron";
import { Button, Callout } from "@conduit/design-system";
import { SessionError } from "./SessionStates";

interface ConnectionErrorProps {
  sessionId: string;
  entryId?: string;
  error: string | null;
  sessionType: SessionType;
  /** Closes the session's tab, unless the caller says otherwise. */
  onClose?: () => void;
}

/** Why a session is not open, the same page for every kind, with Reconnect when an entry knows the way back. */
export default function ConnectionError({ sessionId, entryId, error, sessionType, onClose }: ConnectionErrorProps) {
  const throughGateway = useSessionStore((s) => !!s.sessions.find((x) => x.id === sessionId)?.metadata?.gatewayId);
  const friendly = error ? friendlyConnectionError(error, sessionType, { gateway: throughGateway }) : "Disconnected";
  const raw = error ? connectionErrorText(error) : null;
  const settingsAppName = localNetworkSettingsAppName();

  // macOS can block LAN traffic app-wide, which surfaces here as an ordinary
  // unreachable-host error. Only the main process can tell the difference, and
  // only at the moment of asking; the user may fix it and come back.
  // Sign-in failures, refusals and timeouts are never a macOS block, so only
  // unreachable-host errors ask.
  const mayBeBlocked = error ? mayBeLocalNetworkBlock(error) : false;
  const [localNetworkBlocked, setLocalNetworkBlocked] = useState(false);
  useEffect(() => {
    if (!error || !mayBeBlocked) return;
    let active = true;
    invoke<string>("local_network_status")
      .then((status) => {
        if (active) setLocalNetworkBlocked(status === "denied");
      })
      .catch(() => {
        /* not macOS, or the probe could not run: leave the generic message */
      });
    return () => {
      active = false;
    };
  }, [error, mayBeBlocked]);

  return (
    <SessionError
      sessionId={sessionId}
      message={friendly}
      raw={raw !== friendly ? raw : null}
      notice={
        mayBeBlocked && localNetworkBlocked && (
          <Callout
            tone="warning"
            title="macOS is blocking local network access"
            actions={
              <Button size="sm" onClick={() => invoke("open_local_network_settings").catch(console.error)}>
                Open settings
              </Button>
            }
          >
            {settingsAppName} cannot reach devices on your network until you allow it.
            Open Privacy &amp; Security, choose Local Network, and turn on {settingsAppName}.
          </Callout>
        )
      }
      actions={
        <>
          {entryId && (
            <Button variant="primary" onClick={() => useEntryStore.getState().reconnectSession(sessionId)}>
              Reconnect
            </Button>
          )}
          <Button onClick={onClose ?? (() => useSessionStore.getState().closeSession(sessionId))}>Close</Button>
        </>
      }
    />
  );
}

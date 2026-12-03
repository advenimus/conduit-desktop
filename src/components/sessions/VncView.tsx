import { useEffect, useRef, useState, useCallback } from "react";
import { invoke } from "../../lib/electron";
import { Button } from "../ui";
import { SessionConnecting, SessionError } from "./SessionStates";
import { errorText } from "../../lib/errorText";

// noVNC's RFB class — CJS module with default export
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let RFB: any = null;

interface VncViewProps {
  sessionId: string;
  isActive?: boolean;
  onClose?: () => void;
}

/**
 * VNC session view using noVNC.
 *
 * The main process holds the session's own connection, which agent tools act on.
 * This view is a second, shared viewer through a WebSocket-to-TCP bridge: noVNC
 * draws the screen and carries the user's own keys, clicks and clipboard.
 *
 * Supports both standard VNC (password-only auth) and macOS Screen Sharing
 * (ARD auth type 30 = username+password). noVNC selects the auth type
 * automatically based on server-offered security types.
 */
export default function VncView({
  sessionId,
  isActive = true,
  onClose,
}: VncViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<InstanceType<typeof RFB> | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connectingRef = useRef(false);

  // ── Load noVNC module lazily ─────────────────────────────────────
  const loadRFB = useCallback(async () => {
    if (RFB) return RFB;
    const mod = await import("@novnc/novnc/lib/rfb.js");
    RFB = mod.default || mod;
    return RFB;
  }, []);

  // ── Connect to VNC via noVNC ────────────────────────────────────
  useEffect(() => {
    if (connectingRef.current) return;
    connectingRef.current = true;

    let rfb: InstanceType<typeof RFB> | null = null;
    let destroyed = false;

    const connect = async () => {
      try {
        const RFBClass = await loadRFB();

        const info = await invoke<{
          wsUrl: string;
          credentials: { password?: string; username?: string };
        }>("vnc_get_ws_info", { sessionId });

        if (destroyed) return;
        if (!containerRef.current) return;
        if (!info.wsUrl) return;

        // Build credentials object for noVNC
        const credentials: Record<string, string> = {};
        if (info.credentials.password) {
          credentials.password = info.credentials.password;
        }
        if (info.credentials.username) {
          credentials.username = info.credentials.username;
        }

        rfb = new RFBClass(containerRef.current, info.wsUrl, {
          credentials,
          shared: true,
        });
        rfbRef.current = rfb;

        // Enable viewport scaling (fits to container, GPU-accelerated CSS scaling)
        rfb.scaleViewport = true;
        rfb.resizeSession = false;

        // ── noVNC events ────────────────────────────────────────

        rfb.addEventListener("connect", () => {
          if (destroyed) return;
          setIsConnected(true);
          setError(null);
        });

        // The session's own connection lives in the main process, which reports its end
        // (vnc:status); this view only shows that it lost its own copy of the screen.
        rfb.addEventListener(
          "disconnect",
          (e: CustomEvent<{ clean: boolean }>) => {
            if (destroyed) return;
            setIsConnected(false);
            if (!e.detail.clean) setError("Connection lost");
          }
        );

        rfb.addEventListener(
          "credentialsrequired",
          (e: CustomEvent<{ types: string[] }>) => {
            if (destroyed) return;
            const required = e.detail.types;
            const missing = required.filter((t) => !credentials[t]);

            if (missing.length === 0) {
              // We have all required credentials — provide them again
              // (shouldn't normally happen, but handles edge cases)
              rfb?.sendCredentials(credentials);
              return;
            }

            // Show a specific error based on what's missing
            if (missing.includes("username") && missing.includes("password")) {
              setError("Server requires username and password");
            } else if (missing.includes("username")) {
              setError(
                "This VNC server requires a username (macOS Screen Sharing). " +
                "Update the entry's credential to include both username and password."
              );
            } else if (missing.includes("password")) {
              setError("Server requires a password");
            } else {
              setError(`Server requires: ${missing.join(", ")}`);
            }
            rfb?.disconnect();
          }
        );

        rfb.addEventListener(
          "clipboard",
          (e: CustomEvent<{ text: string }>) => {
            if (destroyed) return;
            navigator.clipboard.writeText(e.detail.text).catch(() => {});
          }
        );

        rfb.addEventListener("desktopname", () => {
          // Could update session title if needed
        });
      } catch (err) {
        if (!destroyed) {
          const msg =
            errorText(err, "Failed to connect");
          setError(msg);
        }
      }
    };

    connect();

    return () => {
      destroyed = true;
      connectingRef.current = false;
      if (rfb) {
        try {
          // Only disconnect if not already disconnected (avoids noVNC warning)
          if (rfb._rfbConnectionState !== "disconnected") {
            rfb.disconnect();
          }
        } catch {
          /* ignore */
        }
        rfbRef.current = null;
      }
    };
  }, [sessionId, loadRFB]);

  // ── Sync local clipboard to remote on focus/active ──────────────
  useEffect(() => {
    if (!isConnected || !isActive) return;
    const rfb = rfbRef.current;
    if (!rfb) return;

    const syncClipboard = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) rfb.clipboardPasteFrom(text);
      } catch {
        /* clipboard API may not be available */
      }
    };

    const handleFocus = () => syncClipboard();
    const el = containerRef.current;
    el?.addEventListener("focus", handleFocus);

    // Also sync immediately when tab becomes active
    syncClipboard();

    return () => {
      el?.removeEventListener("focus", handleFocus);
    };
  }, [isConnected, isActive]);

  // ── Focus noVNC canvas when tab becomes active ──────────────────
  useEffect(() => {
    if (isActive && rfbRef.current) {
      rfbRef.current.focus();
    }
  }, [isActive]);

  if (error) {
    return (
      <SessionError
        className="h-full w-full"
        message={error}
        actions={onClose && <Button onClick={onClose}>Close</Button>}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      data-cv-session-screen={sessionId}
      data-session-keyboard
      className="h-full w-full bg-editor overflow-hidden outline-none"
      tabIndex={0}
    >
      {!isConnected && <SessionConnecting text="Connecting to VNC session..." />}
    </div>
  );
}

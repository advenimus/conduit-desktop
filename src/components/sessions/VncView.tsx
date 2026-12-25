import { useCallback, useEffect, useRef, useState } from "react";
import { isTypingInField } from "../../lib/typingFocus";
import { invoke } from "../../lib/electron";
import { onSessionEvent } from "../../lib/sessionEvents";
import { reportOnScreen } from "../../lib/sessionPreview";
import { useRemoteClipboard } from "../../hooks/useRemoteClipboard";
import { wheelNotches, type WheelTotals } from "../../lib/vncWheel";
import type { ConnectionStatus } from "../../stores/sessionStore";
import { Button } from "../ui";
import { SessionConnecting, SessionError } from "./SessionStates";

interface FrameRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  data: Uint8Array;
}

interface VncFramePayload {
  sessionId: string;
  /** The remote screen size; the canvas matches it before regions are drawn. */
  width: number;
  height: number;
  regions: FrameRegion[];
}

interface VncViewProps {
  sessionId: string;
  isActive?: boolean;
  status?: ConnectionStatus;
  connectionError?: string | null;
  onClose?: () => void;
}

/** At most one pointer move to the main process per frame while no button changes. */
const MOVE_INTERVAL_MS = 16;

const ignore = () => undefined;

/**
 * VNC session view: a viewer of the session's one connection, which the main process holds. It
 * draws the frames sent from there and sends the user's keys, pointer and clipboard back. The
 * picture is scaled to fit the pane; the remote screen is never resized.
 */
export default function VncView({ sessionId, isActive = true, status = "connected", connectionError, onClose }: VncViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scale, setScale] = useState(1);
  const lastMoveRef = useRef(0);
  const wheelRef = useRef<WheelTotals>({ x: 0, y: 0 });
  const connected = status === "connected";

  useRemoteClipboard({ sessionId, protocol: "vnc", isConnected: connected, isActive, enabled: true, containerRef });

  // ── Frames from the main process ──
  useEffect(() => {
    if (!connected) return;
    return onSessionEvent<VncFramePayload>("vnc:frame", sessionId, (payload) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (canvas.width !== payload.width || canvas.height !== payload.height) {
        canvas.width = payload.width;
        canvas.height = payload.height;
        setSize({ width: payload.width, height: payload.height });
        const whole = payload.regions.some((r) => r.x === 0 && r.y === 0 && r.width === payload.width && r.height === payload.height);
        if (!whole) {
          invoke("vnc_request_frame", { sessionId }).catch(ignore);
          return;
        }
      }
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return;
      for (const region of payload.regions) {
        const bytes = region.data;
        const clamped = new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
        ctx.putImageData(new ImageData(clamped, region.width, region.height), region.x, region.y);
      }
    });
  }, [sessionId, connected]);

  // The whole picture comes when the view opens or is seen again, and none while it is out of sight.
  useEffect(() => {
    const container = containerRef.current;
    if (connected && container) return reportOnScreen("vnc", sessionId, container);
  }, [sessionId, connected]);

  // ── Scale the picture to fit the pane ──
  useEffect(() => {
    const container = containerRef.current;
    if (!container || size.width === 0 || size.height === 0) return;
    const fit = () => {
      const { clientWidth: w, clientHeight: h } = container;
      if (w > 0 && h > 0) setScale(Math.min(w / size.width, h / size.height));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    return () => observer.disconnect();
  }, [size, connected]);

  const toScreen = useCallback(
    (clientX: number, clientY: number) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return { x: Math.round((clientX - rect.left) / scale), y: Math.round((clientY - rect.top) / scale) };
    },
    [scale],
  );

  // ── Pointer ──
  const sendPointer = (e: React.MouseEvent, throttle: boolean) => {
    const now = Date.now();
    if (throttle && now - lastMoveRef.current < MOVE_INTERVAL_MS) return;
    lastMoveRef.current = now;
    invoke("vnc_pointer", { sessionId, ...toScreen(e.clientX, e.clientY), buttons: e.buttons }).catch(ignore);
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !connected) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { notches, totals } = wheelNotches(wheelRef.current, e);
      wheelRef.current = totals;
      const at = toScreen(e.clientX, e.clientY);
      for (const notch of notches) {
        invoke("vnc_mouse_scroll", { sessionId, ...at, deltaY: notch.delta, vertical: notch.vertical }).catch(ignore);
      }
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, [sessionId, connected, toScreen]);

  // ── Keys ──
  const sendKey = (channel: "vnc_key_down" | "vnc_key_up", e: React.KeyboardEvent) => {
    e.preventDefault();
    invoke(channel, { sessionId, key: e.key, code: e.code, location: e.location, metaKey: e.metaKey }).catch(ignore);
  };

  useEffect(() => {
    if (isActive && connected && !isTypingInField()) containerRef.current?.focus();
  }, [isActive, connected]);

  if (status === "connecting") return <SessionConnecting text="Connecting to VNC session..." />;

  if (status === "disconnected" || connectionError) {
    return (
      <SessionError
        className="h-full w-full"
        message={connectionError || "Disconnected"}
        actions={onClose && <Button onClick={onClose}>Close</Button>}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      data-session-keyboard
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-editor outline-none"
      tabIndex={0}
      onClick={() => containerRef.current?.focus()}
      onKeyDown={(e) => sendKey("vnc_key_down", e)}
      onKeyUp={(e) => sendKey("vnc_key_up", e)}
      onBlur={() => invoke("vnc_keys_release", { sessionId }).catch(ignore)}
    >
      <canvas
        ref={canvasRef}
        data-cv-session-screen={sessionId}
        width={0}
        height={0}
        style={{ transform: `scale(${scale})`, transformOrigin: "center", flexShrink: 0 }}
        onMouseDown={(e) => {
          e.preventDefault();
          containerRef.current?.focus();
          sendPointer(e, false);
        }}
        onMouseUp={(e) => sendPointer(e, false)}
        onMouseMove={(e) => sendPointer(e, true)}
        onContextMenu={(e) => e.preventDefault()}
      />
      {size.width === 0 && (
        <div className="absolute inset-0">
          <SessionConnecting text="Connecting to VNC session..." />
        </div>
      )}
    </div>
  );
}

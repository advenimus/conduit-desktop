import { useEffect, useRef, useState } from "react";
import { invoke } from "../../lib/electron";
import { fitWithin, screenCanvas, watchPreview } from "../../lib/sessionPreview";
import { terminalScreenLines } from "../sessions/TerminalView";

const PREVIEW_HEIGHT = 150;
const TERMINAL_LINE_PX = 16;
const TERMINAL_PAD_Y_PX = 8;
/** As many whole 16px lines as fit inside the card's padding, so the last line is never cut. */
export const TERMINAL_ROWS = Math.floor((PREVIEW_HEIGHT - 2 * TERMINAL_PAD_Y_PX) / TERMINAL_LINE_PX);
/** A page is captured in the main process, so it refreshes less often than a screen drawn here. */
const WEB_EVERY_TICKS = 3;

type Source = "terminal" | "screen" | "web";
type ScreenProtocol = "rdp" | "vnc";

function isScreen(connectionType: string): connectionType is ScreenProtocol {
  return connectionType === "rdp" || connectionType === "vnc";
}

function sourceOf(connectionType: string): Source {
  if (isScreen(connectionType)) return "screen";
  return connectionType === "web" ? "web" : "terminal";
}

/** Runs `refresh` on the shared preview timer while the element is in view. */
function useWhileInView(ref: React.RefObject<HTMLElement | null>, refresh: () => void): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let stop: (() => void) | null = null;
    const start = () => { stop ??= watchPreview(() => latest.current()); };
    const end = () => { stop?.(); stop = null; };
    if (typeof IntersectionObserver !== "function") {
      start();
      return end;
    }
    const observer = new IntersectionObserver(([entry]) => (entry?.isIntersecting ? start() : end()));
    observer.observe(el);
    return () => {
      observer.disconnect();
      end();
    };
  }, [ref]);
}

function Placeholder() {
  return <p className="flex h-full items-center justify-center text-meta text-ink-muted">Click to show it</p>;
}

function TerminalPicture({ sessionId }: { sessionId: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const [text, setText] = useState<string | null>(null);
  useWhileInView(ref, () => {
    const lines = terminalScreenLines(sessionId, TERMINAL_ROWS);
    const next = lines ? lines.join("\n") : null;
    setText((prev) => (prev === next ? prev : next));
  });
  return (
    <pre ref={ref} className="h-full overflow-hidden whitespace-pre px-3 py-2 font-mono text-meta text-ink-secondary">
      {text ?? <Placeholder />}
    </pre>
  );
}

function ScreenPicture({ sessionId, protocol }: { sessionId: string; protocol: ScreenProtocol }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState(true);
  const draw = () => {
    const target = ref.current;
    const source = screenCanvas(sessionId);
    if (!target || !source) return;
    const box = target.parentElement?.clientWidth ?? 0;
    const size = fitWithin(source.width, source.height, box, PREVIEW_HEIGHT);
    if (size.width === 0) return;
    if (target.width !== size.width || target.height !== size.height) {
      target.width = size.width;
      target.height = size.height;
    }
    target.getContext("2d")?.drawImage(source, 0, 0, size.width, size.height);
  };
  useWhileInView(ref, () => {
    const open = screenCanvas(sessionId) !== null;
    setShown(open);
    if (!open) return;
    draw();
    // A view out of sight is sent no pictures, so the card asks for one; the answer says whether one came.
    invoke<boolean>(`${protocol}_card_picture`, { sessionId })
      .then((sent) => { if (sent) draw(); })
      .catch((err) => console.warn("[session card] screen picture failed", err));
  });
  return (
    <div className="flex h-full items-center justify-center bg-black/40">
      <canvas ref={ref} aria-hidden className={shown ? "max-h-full max-w-full" : "hidden"} />
      {!shown && <Placeholder />}
    </div>
  );
}

function WebPicture({ sessionId }: { sessionId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const ticks = useRef(0);
  const busy = useRef(false);
  const [src, setSrc] = useState("");
  useWhileInView(ref, () => {
    if (busy.current || ticks.current++ % WEB_EVERY_TICKS !== 0) return;
    busy.current = true;
    invoke<string>("web_session_preview", { sessionId, width: (ref.current?.clientWidth ?? 0) * window.devicePixelRatio })
      .then((url) => setSrc(url))
      .catch((err) => console.warn("[session card] web preview failed", err))
      .finally(() => { busy.current = false; });
  });
  return (
    <div ref={ref} className="flex h-full items-center justify-center bg-black/40">
      {src ? <img src={src} alt="" className="max-h-full max-w-full" /> : <Placeholder />}
    </div>
  );
}

/** A session card's live picture: the terminal's screen, the remote desktop, or the page. */
export default function SessionPreview({ sessionId, connectionType }: { sessionId: string; connectionType: string }) {
  const source = sourceOf(connectionType);
  return (
    <div data-cv-session-preview={source} className="relative overflow-hidden" style={{ height: PREVIEW_HEIGHT }}>
      {source === "terminal" && <TerminalPicture sessionId={sessionId} />}
      {isScreen(connectionType) && <ScreenPicture sessionId={sessionId} protocol={connectionType} />}
      {source === "web" && <WebPicture sessionId={sessionId} />}
    </div>
  );
}

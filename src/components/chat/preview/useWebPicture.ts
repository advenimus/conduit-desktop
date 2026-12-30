import { useRef, useState, type RefObject } from "react";
import { invoke } from "../../../lib/electron";
import { useWhileInView } from "./useWhileInView";

/** A page is captured in the main process, so it refreshes less often than a screen drawn here. */
const WEB_EVERY_TICKS = 3;

/** A web page's picture, as wide as the element, while that is in view. Null until the first answer; "" when there is none. */
export function useWebPicture(ref: RefObject<HTMLElement | null>, sessionId: string): string | null {
  const ticks = useRef(0);
  const busy = useRef(false);
  const [src, setSrc] = useState<string | null>(null);
  useWhileInView(ref, () => {
    if (busy.current || ticks.current++ % WEB_EVERY_TICKS !== 0) return;
    busy.current = true;
    invoke<string>("web_session_preview", { sessionId, width: (ref.current?.clientWidth ?? 0) * window.devicePixelRatio })
      .then((url) => setSrc(url))
      .catch((err) => {
        console.warn("[session card] web preview failed", err);
        setSrc((shown) => shown ?? "");
      })
      .finally(() => { busy.current = false; });
  });
  return src;
}

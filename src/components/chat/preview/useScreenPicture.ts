import { useState, type RefObject } from "react";
import { invoke } from "../../../lib/electron";
import { screenCanvas } from "../../../lib/sessionPreview";
import { useWhileInView } from "./useWhileInView";

export type ScreenProtocol = "rdp" | "vnc";

/**
 * Draws a remote desktop's screen with `draw` once per tick while the element is in view. False when no view
 * of the session is open to draw from.
 */
export function useScreenPicture(ref: RefObject<HTMLElement | null>, sessionId: string, protocol: ScreenProtocol, draw: (screen: HTMLCanvasElement) => void): boolean {
  const [open, setOpen] = useState(true);
  const drawNow = () => {
    const screen = screenCanvas(sessionId);
    if (screen) draw(screen);
    return screen !== null;
  };
  useWhileInView(ref, () => {
    const drawn = drawNow();
    setOpen(drawn);
    if (!drawn) return;
    // A view out of sight is sent no pictures, so the card asks for one; the answer says whether one came.
    invoke<boolean>(`${protocol}_card_picture`, { sessionId })
      .then((sent) => { if (sent) drawNow(); })
      .catch((err) => console.warn("[session card] screen picture failed", err));
  });
  return open;
}

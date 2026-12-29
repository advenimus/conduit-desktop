import { useRef } from "react";
import { coverCrop, fitWithin } from "../../../lib/sessionPreview";
import { PictureNote } from "./PictureNote";
import { useScreenPicture, type ScreenProtocol } from "./useScreenPicture";

/** A remote desktop that fills a card's picture box; what does not fit is cut off evenly, never stretched. */
export function ScreenCardPicture({ sessionId, protocol }: { sessionId: string; protocol: ScreenProtocol }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const open = useScreenPicture(boxRef, sessionId, protocol, (screen) => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    const width = Math.round(box.clientWidth * window.devicePixelRatio);
    const height = Math.round(box.clientHeight * window.devicePixelRatio);
    const crop = coverCrop(screen.width, screen.height, width, height);
    if (!crop) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext("2d");
    if (!context) return;
    context.imageSmoothingQuality = "high";
    context.drawImage(screen, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  });
  return (
    <div ref={boxRef} className="h-full">
      <canvas ref={canvasRef} aria-hidden className={open ? "size-full" : "hidden"} />
      {!open && <PictureNote />}
    </div>
  );
}

/** A remote desktop shown whole in the middle of a card's picture box, for a box much wider than a screen. */
export function WholeScreenPicture({ sessionId, protocol }: { sessionId: string; protocol: ScreenProtocol }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const open = useScreenPicture(boxRef, sessionId, protocol, (screen) => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    const { width, height } = fitWithin(screen.width, screen.height, box.clientWidth * window.devicePixelRatio, box.clientHeight * window.devicePixelRatio);
    if (width === 0) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext("2d");
    if (!context) return;
    context.imageSmoothingQuality = "high";
    context.drawImage(screen, 0, 0, width, height);
  });
  return (
    <div ref={boxRef} className="flex h-full items-center justify-center bg-well">
      <canvas ref={canvasRef} aria-hidden className={open ? "max-h-full max-w-full" : "hidden"} />
      {!open && <PictureNote />}
    </div>
  );
}

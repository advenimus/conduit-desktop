import { useCallback, useState, useSyncExternalStore } from "react";
import { prefersReducedMotion } from "@conduit/design-system";

function onMotionSetting(changed: () => void): () => void {
  const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  query?.addEventListener("change", changed);
  return () => query?.removeEventListener("change", changed);
}

interface ReleaseCaptureProps {
  src: string;
  alt: string;
  className: string;
  onLoad: () => void;
  onError: () => void;
}

/** A release's animated capture. It cannot be paused, so with reduced motion its first picture stands in its place. */
export default function ReleaseCapture({ src, alt, className, onLoad, onError }: ReleaseCaptureProps) {
  const still = useSyncExternalStore(onMotionSetting, prefersReducedMotion);
  const [loaded, setLoaded] = useState<HTMLImageElement | null>(null);
  // A canvas takes an animated picture's first frame, however far the file has played.
  const draw = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas || !loaded) return;
      canvas.width = loaded.naturalWidth;
      canvas.height = loaded.naturalHeight;
      canvas.getContext("2d")?.drawImage(loaded, 0, 0);
    },
    [loaded],
  );

  return (
    <>
      <img
        src={src}
        alt={alt}
        hidden={still}
        className={className}
        onLoad={(e) => {
          setLoaded(e.currentTarget);
          onLoad();
        }}
        onError={onError}
      />
      {still && loaded && <canvas ref={draw} role="img" aria-label={alt} className={className} />}
    </>
  );
}

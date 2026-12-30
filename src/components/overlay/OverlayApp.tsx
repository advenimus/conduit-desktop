import { useState, useEffect, useCallback, useRef } from "react";
import OverlayToast from "./OverlayToast";
import OverlayUpdateNotification from "./OverlayUpdateNotification";
import { useStackSlide } from "./useStackSlide";
import type { OverlayState } from "../../types/toast";
import { applyAppearanceAttributes } from "@conduit/design-system";
import { readStoredAppearance, resolveMode, systemPrefersDark } from "../../lib/appearance/dom";

export default function OverlayApp() {
  const [state, setState] = useState<OverlayState>({ toasts: [], update: null });
  const isOverToast = useRef(false);
  const stackRef = useRef<HTMLDivElement>(null);
  useStackSlide(stackRef);

  // Listen for state pushes from the main renderer
  useEffect(() => {
    const unlisten = window.electron.on("overlay:state-updated", (payload: unknown) => {
      setState(payload as OverlayState);
    });
    return () => { unlisten(); };
  }, []);

  // Appearance sync: follow the main window through localStorage (the icon pack follows in its store)
  useEffect(() => {
    const applyTheme = () => {
      const stored = readStoredAppearance();
      applyAppearanceAttributes(document.documentElement, {
        mode: resolveMode(stored.theme, systemPrefersDark()),
        scheme: stored.scheme,
      });
    };

    applyTheme();

    window.addEventListener("storage", applyTheme);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", applyTheme);

    return () => {
      window.removeEventListener("storage", applyTheme);
      mq.removeEventListener("change", applyTheme);
    };
  }, []);

  // Click-through management: make the overlay interactive when mouse is over a toast
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const overToast = !!target.closest("[data-toast]");

      if (overToast && !isOverToast.current) {
        isOverToast.current = true;
        window.electron.send("overlay:set-mouse-ignore", { ignore: false });
      } else if (!overToast && isOverToast.current) {
        isOverToast.current = false;
        window.electron.send("overlay:set-mouse-ignore", { ignore: true, forward: true });
      }
    };

    document.addEventListener("mousemove", handleMouseMove);
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
    };
  }, []);

  const handleDismiss = useCallback((toastId: string) => {
    window.electron.send("overlay:dismiss-toast", { toastId });
  }, []);

  const handleAction = useCallback((actionId: string) => {
    window.electron.send("overlay:action-clicked", { actionId });
  }, []);

  const handleUpdateAction = useCallback((action: 'download' | 'install' | 'dismiss' | 'retry' | 'website') => {
    window.electron.send("overlay:update-action", { action });
  }, []);

  const hasContent = state.toasts.length > 0 || state.update !== null;
  if (!hasContent) return null;

  return (
    // Reversed, so a stack that is too tall for the window shows its newest message and scrolls to the older ones.
    <div className="flex h-screen w-full flex-col-reverse overflow-x-hidden overflow-y-auto [scrollbar-width:none]">
      {/* Room for the shadow of a message: 12px beside it and 20px under it. OverlayManager counts with it. */}
      <div ref={stackRef} className="relative flex flex-col gap-2 px-3 pt-3 pb-5">
        {state.update && (
          <OverlayUpdateNotification
            update={state.update}
            onAction={handleUpdateAction}
          />
        )}
        {state.toasts.map((t) => (
          <OverlayToast
            key={t.id}
            toast={t}
            onDismiss={handleDismiss}
            onAction={handleAction}
          />
        ))}
      </div>
    </div>
  );
}

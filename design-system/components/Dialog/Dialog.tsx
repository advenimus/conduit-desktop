import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type FormEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useHostDialogOpen, useHostFreeze } from "../../hooks/useHostHolds";
import { cx } from "../shared/cx";
import { DIALOG_PANEL, DialogBody, DialogContext, DialogFooter, DialogHeader, type DialogContextValue, type DialogTone } from "./DialogParts";
import type { IconSource } from "../shared/IconSlot";
import { endOfTrail, followTrail, registerPanel, trailFrom } from "../shared/focusTrail";
import { useLayer } from "../shared/layers";
import { useMergedRef } from "../shared/refs";

export type DialogSize = "sm" | "md" | "lg" | "xl";
export type DialogLayer = "base" | "sync" | "stacked";

interface DialogBaseProps extends Omit<ComponentPropsWithRef<"div">, "title" | "onSubmit"> {
  open: boolean;
  title: ReactNode;
  /** Right after the title on its line. */
  subtitle?: ReactNode;
  /** A line under the title. */
  description?: ReactNode;
  /** Replaces the tone's glyph. Only warn and danger dialogs show an icon. */
  icon?: IconSource;
  tone?: DialogTone;
  size?: DialogSize;
  /** Maximum width in px; overrides `size`, so a dialog keeps today's width. */
  width?: number;
  /** At most 60% of the window high instead of 85%, for a list to pick one thing from. */
  short?: boolean;
  layer?: DialogLayer;
  /** Also sets aria-label. Only sync-style dialogs pass it: the harness lists [role=dialog][aria-label]. */
  harnessLabel?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  footer?: ReactNode;
  /** Wraps header, body and footer in one form, so the footer's submit button is inside it. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  /** False renders in place instead of in a portal on document.body. */
  portal?: boolean;
  /** "custom": the children are the whole panel content, built from DialogHeader, DialogBody and DialogFooter. */
  layout?: "standard" | "custom";
}

/** Each dialog keeps today's close behavior. */
interface DismissibleDialogProps extends DialogBaseProps {
  onClose: () => void;
  /** False: Escape does not call onClose, but the dialog's layer still swallows it. */
  closeOnEscape?: boolean;
  closeOnScrim?: boolean;
  hideClose?: boolean;
}

/** A dialog that cannot be dismissed (the recovery passphrase): no onClose, no close button, no Escape, no scrim. */
interface UndismissableDialogProps extends DialogBaseProps {
  onClose?: undefined;
  closeOnEscape: false;
  closeOnScrim?: false;
  hideClose: true;
}

export type DialogProps = DismissibleDialogProps | UndismissableDialogProps;

const LAYER_Z: Readonly<Record<DialogLayer, string>> = {
  base: "z-(--c-z-dialog)",
  sync: "z-(--c-z-dialog-sync)",
  stacked: "z-(--c-z-dialog-stacked)",
};

const WIDTH: Readonly<Record<DialogSize, string>> = {
  sm: "max-w-[400px]",
  md: "max-w-[520px]",
  lg: "max-w-[720px]",
  xl: "max-w-[880px]",
};

/** Modal dialog: comes in with a short pop, is gone at once when closed, holds a freeze and joins the layer stack. */
export function Dialog(props: DialogProps) {
  if (!props.open) return null;
  return <OpenDialog {...props} />;
}

function OpenDialog({
  open: _open,
  onClose,
  title,
  subtitle,
  description,
  icon,
  tone,
  size = "md",
  width,
  short = false,
  layer = "base",
  harnessLabel,
  closeOnEscape = true,
  closeOnScrim = false,
  initialFocusRef,
  footer,
  hideClose = false,
  onSubmit,
  portal = true,
  layout = "standard",
  className,
  style,
  children,
  ref,
  ...rest
}: DialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const setPanelRef = useMergedRef(panelRef, ref);
  // Read during the first render: by the time effects run, an autofocused child already holds focus.
  const [opener] = useState(() => trailFrom(document.activeElement));
  const pressedScrim = useRef(false);
  const focusedAtCleanup = useRef<HTMLElement | null>(null);
  const fallbackTitleId = `${titleId}-title`;
  const [headerMissing, setHeaderMissing] = useState(false);
  const [scrolls, setScrolls] = useState(false);

  useHostFreeze(true, "dialog", typeof title === "string" ? title : harnessLabel);
  useHostDialogOpen();
  useLayer({ ref: panelRef, onEscape: closeOnEscape ? onClose : undefined, trapFocus: true });

  // Focus moves in once on open and back to the opener once on close, or to what opened that, if it is gone.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const previous = focusedAtCleanup.current;
    focusedAtCleanup.current = null;
    if (previous && panel.contains(previous)) {
      // StrictMode runs the cleanup once right after mounting; put focus back where it was.
      previous.focus();
    } else if (!panel.contains(document.activeElement)) {
      const target = initialFocusRef?.current ?? panel.querySelector<HTMLElement>("[autofocus]") ?? panel;
      target.focus();
    }
    const unregister = registerPanel(panel, () => endOfTrail(opener));
    return () => {
      unregister();
      const active = document.activeElement;
      const focusInside = panel.contains(active);
      if (focusInside) focusedAtCleanup.current = active as HTMLElement;
      if (focusInside || active === document.body) followTrail(opener, panel);
    };
  }, []);

  // A custom layout may leave out DialogHeader; the panel then names itself with a hidden h2. aria-label
  // is not an option: the harness treats [role=dialog][aria-label] as a sync dialog.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const header = panel?.ownerDocument.getElementById(titleId);
    const missing = layout === "custom" && !(header && panel?.contains(header));
    if (missing !== headerMissing) setHeaderMissing(missing);
  });

  const context: DialogContextValue = { titleId, title, subtitle, description, icon, tone, hideClose, onClose, scrolls, onScrolls: setScrolls };
  const content =
    layout === "custom" ? (
      <>
        {headerMissing && (
          <h2 id={fallbackTitleId} className="sr-only">
            {title}
          </h2>
        )}
        {children}
      </>
    ) : (
      <>
        <DialogHeader />
        <DialogBody>{children}</DialogBody>
        {footer != null && footer !== false && <DialogFooter>{footer}</DialogFooter>}
      </>
    );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit?.(event);
  };

  const scrim = (
    <div
      data-cv-layer={layer}
      className={cx("fixed inset-0 flex animate-fade-in items-center justify-center bg-(--c-scrim) p-4", LAYER_Z[layer])}
      onMouseDown={(e) => {
        pressedScrim.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (closeOnScrim && pressedScrim.current && e.target === e.currentTarget) onClose?.();
        pressedScrim.current = false;
      }}
    >
      <div
        ref={setPanelRef}
        data-dialog-content=""
        role="dialog"
        aria-modal="true"
        aria-labelledby={headerMissing ? fallbackTitleId : titleId}
        aria-label={harnessLabel}
        tabIndex={-1}
        className={cx(
          DIALOG_PANEL,
          "relative w-full animate-pop-in outline-none",
          short ? "max-h-[60vh]" : "max-h-[85vh]",
          width === undefined && WIDTH[size],
          className,
        )}
        style={width === undefined ? style : { maxWidth: width, ...style }}
        {...rest}
      >
        <DialogContext.Provider value={context}>
          {onSubmit ? (
            <form data-cv-dialog-form="" className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
              {content}
            </form>
          ) : (
            content
          )}
        </DialogContext.Provider>
      </div>
    </div>
  );

  return portal ? createPortal(scrim, document.body) : scrim;
}

export { DialogBody, DialogFooter, DialogHeader };
export type { DialogTone };

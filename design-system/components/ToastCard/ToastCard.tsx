import type { ComponentPropsWithRef, ReactNode } from "react";
import { Button } from "../Button/Button";
import { cx } from "../shared/cx";
import { IconButton } from "../IconButton/IconButton";
import { ProgressBar } from "../ProgressBar/ProgressBar";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { FLOATING } from "../shared/surfaces";

export type ToastCardType = "success" | "error" | "warning" | "waiting" | "info";

export interface ToastCardAction {
  id: string;
  label: string;
  onClick: () => void;
  variant?: "primary" | "secondary";
  icon?: IconSource;
}

export interface ToastCardProgress {
  percent: number;
  leftLabel?: ReactNode;
  rightLabel?: ReactNode;
}

export interface ToastCardProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  type: ToastCardType;
  /** Written to data-toast, which the overlay window uses to switch click-through (OverlayApp). */
  toastId?: string;
  title: ReactNode;
  message?: ReactNode;
  actions?: ReadonlyArray<ToastCardAction>;
  progress?: ToastCardProgress;
  onClose?: () => void;
}

const TYPE: Readonly<Record<ToastCardType, { glyph: IconSource; color: string }>> = {
  success: { glyph: "circleCheck", color: "text-success" },
  error: { glyph: "circleX", color: "text-danger" },
  warning: { glyph: "alertTriangle", color: "text-warning" },
  waiting: { glyph: "hand", color: "text-warning" },
  info: { glyph: "infoCircle", color: "text-info" },
};

/** Fewer letters than this always fit the room a title, a message and a progress label have, so they get no tooltip. */
const LABEL_FITS = 16;
const TITLE_FITS = 80;
const MESSAGE_FITS = 140;

function tipFor(words: ReactNode, fits: number): string | undefined {
  return typeof words === "string" && words.length > fits ? words : undefined;
}

/** One message in the window's corner. It only draws it: the app decides when it comes and goes. */
export function ToastCard({ type, toastId = "", title, message, actions, progress, onClose, className, ...rest }: ToastCardProps) {
  const style = TYPE[type];
  const filled = actions?.findIndex((action) => action.variant === "primary") ?? -1;
  return (
    <div
      data-toast={toastId}
      className={cx("flex w-full max-w-[450px] items-start gap-2 p-3", FLOATING, className)}
      {...rest}
    >
      <IconSlot icon={style.glyph} className={cx("mt-0.5 shrink-0", style.color)} />
      <div className="min-w-0 flex-1 wrap-break-word">
        <p className="line-clamp-3 text-body font-semibold text-ink" title={tipFor(title, TITLE_FITS)}>
          {title}
        </p>
        {message && (
          <p className="mt-0.5 line-clamp-5 text-body text-ink-secondary" title={tipFor(message, MESSAGE_FITS)}>
            {message}
          </p>
        )}
        {progress && (
          // Runs on under Dismiss, to the card's own padding: two long labels need the width.
          <ProgressBar
            label={typeof title === "string" ? title : "Progress"}
            value={progress.percent}
            start={progress.leftLabel && <span title={tipFor(progress.leftLabel, LABEL_FITS)}>{progress.leftLabel}</span>}
            end={progress.rightLabel}
            className={cx("mt-2 mb-1", onClose && "-mr-7.5")}
          />
        )}
        {actions && actions.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-2">
            {actions.map((action, i) => (
              <Button key={action.id} size="sm" variant={i === filled ? "primary" : "secondary"} icon={action.icon} onClick={action.onClick}>
                {action.label}
              </Button>
            ))}
          </div>
        )}
      </div>
      {/* Pulled out of the padding: 10px from both edges, level with the title, and it never makes the card taller. */}
      {onClose && <IconButton size="sm" icon="close" label="Dismiss" onClick={onClose} className="-my-0.5 -mr-0.5" />}
    </div>
  );
}

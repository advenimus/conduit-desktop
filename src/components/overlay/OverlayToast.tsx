import { useQuestionActions } from "../common/QuestionActions";
import { cx, ToastCard, type ToastCardAction, type ToastCardProgress } from "@conduit/design-system";
import type { SerializedToast } from "../../types/toast";
import { TOAST_SLIDE } from "./useStackSlide";

interface OverlayToastProps {
  toast: SerializedToast;
  onDismiss: (id: string) => void;
  onAction: (actionId: string) => void;
}

/** The letters that fit over the bar. Beyond them the speed goes first, so the left label is not cut. */
const PROGRESS_LINE_FITS = 48;

function toCardProgress(progress: NonNullable<SerializedToast["progress"]>): ToastCardProgress {
  const { percent, leftLabel, rightLabel, speed } = progress;
  if (!leftLabel && !rightLabel) return { percent };
  const withSpeed = [rightLabel, speed].filter(Boolean).join(", ");
  const fits = (leftLabel?.length ?? 0) + withSpeed.length <= PROGRESS_LINE_FITS;
  return { percent, leftLabel, rightLabel: fits ? withSpeed : rightLabel };
}

export default function OverlayToast({ toast: t, onDismiss, onAction }: OverlayToastProps) {
  const guard = useQuestionActions(t.type === "waiting" ? t.id : undefined);
  const actions: ReadonlyArray<ToastCardAction> | undefined = t.actions?.map((action) => ({
    id: action.id,
    label: action.label,
    variant: action.variant === "primary" ? "primary" : "secondary",
    onClick: () => onAction(action.id),
  }));

  return (
    <ToastCard
      {...guard}
      type={t.type}
      toastId={t.id}
      title={t.title}
      message={t.message}
      actions={actions}
      progress={t.progress ? toCardProgress(t.progress) : undefined}
      onClose={() => onDismiss(t.id)}
      className={cx(TOAST_SLIDE, t.exiting ? "animate-toast-out" : "animate-toast-in")}
    />
  );
}

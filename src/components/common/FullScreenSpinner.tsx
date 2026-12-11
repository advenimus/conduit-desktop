import { Button, Spinner } from "../ui";

interface FullScreenSpinnerProps {
  text: string;
  /** Shows "Skip", focused, so Enter, Space and Escape all start with no vault open (docs/AUTO_UNLOCK.md 2.3). */
  onSkip?: () => void;
}

export default function FullScreenSpinner({ text, onSkip }: FullScreenSpinnerProps) {
  return (
    <div className="flex items-center justify-center h-screen bg-editor text-ink">
      <div className="flex flex-col items-center gap-3">
        <Spinner size={24} className="text-(--c-progress)" />
        <span role="status" className="text-body text-ink-muted">
          {text}
        </span>
        {onSkip && (
          <Button
            autoFocus
            className="mt-2"
            onClick={onSkip}
            onKeyDown={(e) => {
              if (e.key === "Escape") onSkip();
            }}
          >
            Skip
          </Button>
        )}
      </div>
    </div>
  );
}

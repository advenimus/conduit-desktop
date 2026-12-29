import { Button, Spinner } from "@conduit/design-system";

interface FullScreenSpinnerProps {
  text: string;
  /** Shows "Skip", focused, so Enter, Space and Escape all start with no vault open. */
  onSkip?: () => void;
}

export default function FullScreenSpinner({ text, onSkip }: FullScreenSpinnerProps) {
  return (
    <div className="flex h-screen items-center justify-center bg-sheet px-6">
      {/* "Skip" hangs under the words, so the spinner stays where it is when the button comes or goes. */}
      <div className="relative flex max-w-sm flex-col items-center gap-3 text-center">
        <Spinner size={24} className="text-ink-muted" />
        <span role="status" className="text-body text-ink-secondary wrap-anywhere">
          {text}
        </span>
        {onSkip && (
          <Button
            autoFocus
            className="absolute top-full mt-5"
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

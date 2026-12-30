import { useState, useEffect } from 'react';
import { useReleaseNotes } from './useReleaseNotes';
import { BusyState, Button, Dialog, EmptyState, IconButton } from "@conduit/design-system";
import { useStepSlide } from "../onboarding/useStepSlide";
import ReleaseCard from "./ReleaseCard";

interface WhatsNewDialogProps {
  onClose: () => void;
  /** When set, start on the card matching this version (auto-trigger mode) */
  initialVersion?: string;
}

export default function WhatsNewDialog({ onClose, initialVersion }: WhatsNewDialogProps) {
  const { releases, loading, error, retry } = useReleaseNotes();

  // Resolve initial step index from version
  const initialIndex = initialVersion
    ? Math.max(0, releases.findIndex((r) => r.version === initialVersion))
    : 0;

  const [currentStep, setCurrentStep] = useState(initialIndex);
  const { goTo, slideStyle } = useStepSlide(currentStep, setCurrentStep);

  // Sync initial index when releases load
  useEffect(() => {
    if (releases.length > 0 && initialVersion) {
      const idx = releases.findIndex((r) => r.version === initialVersion);
      if (idx >= 0) setCurrentStep(idx);
    }
  }, [releases, initialVersion]);

  const canGoPrev = currentStep > 0;
  const canGoNext = currentStep < releases.length - 1;

  // Arrow keys page through versions; Escape belongs to the dialog's layer.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (releases.length === 0) return;
      if (e.key === 'ArrowRight' && canGoNext) goTo(currentStep + 1);
      else if (e.key === 'ArrowLeft' && canGoPrev) goTo(currentStep - 1);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [releases.length, currentStep, goTo, canGoPrev, canGoNext]);

  const release = releases[currentStep];

  return (
    <Dialog open title="What's new" onClose={onClose} closeOnScrim width={896} layout="custom">
      {/* The arrow of the pager stands on the left edge of the body below. */}
      <div className="flex shrink-0 items-center justify-between px-4 py-3">
        {!loading && !error && releases.length > 1 ? (
          <div className="-ml-1.5 flex items-center gap-1">
            <IconButton
              icon="chevronLeft"
              label="Previous version"
              onClick={() => canGoPrev && goTo(currentStep - 1)}
              disabled={!canGoPrev}
            />
            <span className="min-w-14 text-center text-meta tabular-nums text-ink-muted">
              {currentStep + 1} of {releases.length}
            </span>
            <IconButton
              icon="chevronRight"
              label="Next version"
              onClick={() => canGoNext && goTo(currentStep + 1)}
              disabled={!canGoNext}
            />
          </div>
        ) : (
          <div />
        )}
        <IconButton icon="close" label="Close" onClick={onClose} className="-mr-1" />
      </div>

      {loading && (
        <div className="flex h-118.5 min-h-0 items-center justify-center pb-13">
          <BusyState text="Loading release notes..." />
        </div>
      )}

      {!loading && (error || releases.length === 0) && (
        <div className="flex h-118.5 min-h-0 items-center justify-center px-4 pb-13">
          <EmptyState
            icon="wifiOff"
            title="Release notes unavailable"
            description={error || "No release notes found."}
            action={<Button onClick={retry}>Retry</Button>}
          />
        </div>
      )}

      {!loading && !error && release && (
        <ReleaseCard
          release={release}
          slideStyle={slideStyle}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

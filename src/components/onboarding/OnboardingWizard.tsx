import { useState, useCallback, useEffect } from "react";
import { useAuthStore } from "../../stores/authStore";
import { invoke } from "../../lib/electron";
import {
  getStepsForTier,
  getUserTierLevel,
  mediaFor,
  planTagFor,
  type OnboardingStep,
} from "./onboarding-steps";
import { ChevronLeftIcon, ChevronRightIcon } from "../../lib/icons";
import { Button, Tag } from "../ui";
import { useResolvedMode } from "./useResolvedMode";

interface OnboardingWizardProps {
  onComplete: () => void;
}

export default function OnboardingWizard({ onComplete }: OnboardingWizardProps) {
  const profile = useAuthStore((s) => s.profile);
  const tierLevel = getUserTierLevel(
    profile?.tier?.name,
    profile?.is_team_member ?? false
  );
  const steps = getStepsForTier(tierLevel);
  const mode = useResolvedMode();
  const [currentStep, setCurrentStep] = useState(0);
  const [direction, setDirection] = useState<"left" | "right">("right");
  const [isAnimating, setIsAnimating] = useState(false);

  const goTo = useCallback(
    (next: number) => {
      if (isAnimating || next === currentStep) return;
      setDirection(next > currentStep ? "right" : "left");
      setIsAnimating(true);
      setTimeout(() => {
        setCurrentStep(next);
        requestAnimationFrame(() => {
          setIsAnimating(false);
        });
      }, 200);
    },
    [currentStep, isAnimating]
  );

  const finish = useCallback(async () => {
    try {
      const settings = await invoke<Record<string, unknown>>("settings_get");
      await invoke("settings_save", {
        settings: { ...settings, onboarding_completed: true },
      });
    } catch {
      // Best-effort save
    }
    onComplete();
  }, [onComplete]);

  const step: OnboardingStep = steps[currentStep];
  const isLast = currentStep === steps.length - 1;
  const isFirst = currentStep === 0;

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" && !isLast) goTo(currentStep + 1);
      else if (e.key === "ArrowLeft" && !isFirst) goTo(currentStep - 1);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isFirst, isLast, finish, goTo, currentStep]);

  const slideStyle: React.CSSProperties = {
    transform: isAnimating ? `translateX(${direction === "right" ? "-8px" : "8px"})` : "translateX(0)",
    opacity: isAnimating ? 0 : 1,
    transition: "transform 200ms ease-out, opacity 200ms ease-out",
  };
  const media = mediaFor(step, mode);
  const planTag = planTagFor(step);

  return (
    <div className="flex h-screen flex-col items-center overflow-y-auto bg-editor px-8 py-8">
      {/* One fixed-height column: the clip and text sit at its top and the pager at its bottom, so nothing moves between steps. */}
      <div className="my-auto flex h-160 max-h-full w-full max-w-content shrink-0 flex-col" data-cv-tour-column>
        <div className="flex flex-col" style={slideStyle}>
          <div className="aspect-2/1 w-full overflow-hidden rounded-lg border border-card-border bg-well" data-cv-tour-clip>
            {media.kind === "video" ? (
              <video key={`${step.id}-${mode}`} src={media.src} autoPlay loop muted playsInline className="h-full w-full object-cover" />
            ) : (
              <img key={`${step.id}-${mode}`} src={media.src} alt="" className="h-full w-full object-cover" />
            )}
          </div>
          <div className="mt-6 flex items-center gap-3">
            <h2 className="text-display font-semibold text-ink">{step.title}</h2>
            {planTag && <Tag>{planTag}</Tag>}
          </div>
          <p className="mt-2 text-body text-ink-secondary">{step.description}</p>
          <ul className="mt-4 list-disc space-y-2 pl-4 text-body text-ink-secondary marker:text-ink-muted">
            {step.details.map((detail, i) => (
              <li key={i}>{detail}</li>
            ))}
          </ul>
        </div>

        <div className="mt-auto flex shrink-0 items-center gap-2 pt-6" data-cv-tour-footer>
          <p className="mr-auto text-meta tabular-nums text-ink-muted">
            {currentStep + 1} of {steps.length}
          </p>
          <Button variant="ghost" size="lg" onClick={finish}>
            Skip
          </Button>
          {!isFirst && (
            <Button variant="secondary" size="lg" icon={ChevronLeftIcon} onClick={() => goTo(currentStep - 1)} disabled={isAnimating}>
              Back
            </Button>
          )}
          {isLast ? (
            <Button variant="primary" size="lg" onClick={finish}>
              Get started
            </Button>
          ) : (
            <Button variant="primary" size="lg" iconEnd={ChevronRightIcon} onClick={() => goTo(currentStep + 1)} disabled={isAnimating}>
              Next
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

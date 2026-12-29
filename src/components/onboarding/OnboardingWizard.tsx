import { useState, useCallback, useEffect, useRef, type KeyboardEvent } from "react";
import { useAuthStore } from "../../stores/authStore";
import { invoke } from "../../lib/electron";
import {
  getStepsForTier,
  getUserTierLevel,
  mediaFor,
  planTagFor,
  type OnboardingStep,
} from "./onboarding-steps";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "@conduit/design-system/icons";
import { Button, Card, ProgressBar, Tag, prefersReducedMotion } from "@conduit/design-system";
import { useResolvedMode } from "./useResolvedMode";
import { useStepSlide } from "./useStepSlide";

interface OnboardingWizardProps {
  onComplete: () => void;
}

/** The buttons keep the keyboard from step to step, so Enter held down would run through the tour and end it. */
function stopRepeat(e: KeyboardEvent<HTMLElement>) {
  if (e.repeat && e.key === "Enter") e.preventDefault();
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
  const backButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const showStep = useCallback((next: number) => {
    // The first step has no Back, so the keyboard moves on to the button that stays.
    if (next === 0 && document.activeElement === backButton.current) nextButton.current?.focus({ preventScroll: true });
    setCurrentStep(next);
  }, []);
  const { goTo, slideStyle } = useStepSlide(currentStep, showStep);
  const still = prefersReducedMotion();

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
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "ArrowRight" && !isLast) goTo(currentStep + 1);
      else if (e.key === "ArrowLeft" && !isFirst) goTo(currentStep - 1);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isFirst, isLast, finish, goTo, currentStep]);

  const media = mediaFor(step, mode);
  const planTag = planTagFor(step);
  const position = `${currentStep + 1} of ${steps.length}`;

  return (
    <div className="flex h-screen flex-col items-center overflow-y-auto bg-sheet px-8 py-8">
      {/* One fixed-height column: the clip and text sit at its top and the pager at its bottom, so nothing moves between steps. */}
      <div className="my-auto flex h-160 max-h-full w-full max-w-content shrink-0 flex-col" data-cv-tour-column>
        <div className="flex flex-col" style={slideStyle}>
          <Card inset="none" className="aspect-2/1 w-full shrink-0" data-cv-tour-clip>
            {media.kind === "video" ? (
              <video key={`${step.id}-${mode}`} src={media.src} autoPlay={!still} loop muted playsInline className="h-full w-full object-cover" />
            ) : (
              <img key={`${step.id}-${mode}`} src={media.src} alt="" className="h-full w-full object-cover" />
            )}
          </Card>
          <div className="mt-6 flex items-center gap-3">
            <h2 className="text-display font-semibold text-ink">{step.title}</h2>
            {planTag && <Tag>{planTag}</Tag>}
          </div>
          <p className="mt-2 text-body text-ink-secondary">{step.description}</p>
          <ul className="mt-4 space-y-2 text-body text-ink-secondary">
            {step.details.map((detail, i) => (
              <li key={i} className="flex gap-2.5">
                <CheckIcon size={16} className="mt-0.5 shrink-0 text-ink-muted" />
                <span className="min-w-0">{detail}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-auto flex shrink-0 items-center gap-2 pt-6" data-cv-tour-footer onKeyDown={stopRepeat}>
          <div className="mr-auto flex items-center gap-3">
            <p className="text-meta tabular-nums text-ink-muted">{position}</p>
            <ProgressBar label="Tour progress" value={currentStep + 1} max={steps.length} valueText={position} className="w-24" />
          </div>
          <Button variant="ghost" size="lg" onClick={finish}>
            Skip
          </Button>
          {!isFirst && (
            <Button ref={backButton} variant="secondary" size="lg" icon={ChevronLeftIcon} onClick={() => goTo(currentStep - 1)}>
              Back
            </Button>
          )}
          {isLast ? (
            <Button ref={nextButton} variant="primary" size="lg" onClick={finish}>
              Get started
            </Button>
          ) : (
            <Button ref={nextButton} variant="primary" size="lg" iconEnd={ChevronRightIcon} onClick={() => goTo(currentStep + 1)}>
              Next
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

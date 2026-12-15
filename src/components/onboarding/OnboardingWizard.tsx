import { useState, useCallback, useEffect } from "react";
import { useAuthStore } from "../../stores/authStore";
import { invoke } from "../../lib/electron";
import {
  getStepsForTier,
  getUserTierLevel,
  type OnboardingStep,
} from "./onboarding-steps";
import { ChevronLeftIcon, ChevronRightIcon } from "../../lib/icons";
import { Button, cx } from "../ui";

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
  const tierLabel = step.minTier === "free" ? "Included" : step.minTier === "pro" ? "Pro feature" : "Team feature";
  const media = step.video ?? step.image;

  return (
    <div className="flex h-screen overflow-y-auto bg-editor">
      <div className="m-auto w-full max-w-240 px-8 py-12">
        <div className="grid min-h-120 grid-cols-1 gap-12 md:grid-cols-[minmax(0,11fr)_minmax(0,9fr)]">
          <div className="flex flex-col justify-center gap-6" style={slideStyle}>
            {media && (
              <div className="aspect-video w-full shrink-0 overflow-hidden rounded-lg border border-card-border bg-well">
                {step.video ? (
                  <video key={step.id} src={step.video} autoPlay loop muted playsInline className="h-full w-full object-cover" />
                ) : (
                  <img key={step.id} src={step.image} alt="" className="h-full w-full object-contain" />
                )}
              </div>
            )}
            <div>
              <h2 className="text-display font-semibold text-ink">{step.title}</h2>
              <p className="mt-2 text-body text-ink-secondary">{step.description}</p>
            </div>
          </div>

          <div className="flex flex-col">
            <div className="flex flex-1 flex-col justify-center" style={slideStyle}>
              <p className="mb-3 text-meta text-ink-muted">{tierLabel}</p>
              <ul className="list-disc space-y-2 pl-4 text-body text-ink-secondary marker:text-ink-muted">
                {step.details.map((detail, i) => (
                  <li key={i}>{detail}</li>
                ))}
              </ul>
            </div>

            <div className="shrink-0 pt-8">
              <div className="mb-4 flex items-center gap-3">
                <span className="text-meta tabular-nums text-ink-muted">
                  {currentStep + 1} of {steps.length}
                </span>
                <div className="flex items-center">
                  {steps.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => goTo(i)}
                      aria-label={`Go to step ${i + 1}`}
                      title={`Go to step ${i + 1}`}
                      aria-current={i === currentStep ? "step" : undefined}
                      className="group flex size-4 items-center justify-center rounded"
                    >
                      <span
                        className={cx(
                          "size-1.5 rounded-full transition-colors duration-150",
                          i === currentStep ? "bg-ink" : "bg-ink-muted/40 group-hover:bg-ink-muted",
                        )}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <Button variant="ghost" size="lg" onClick={finish} className="-ml-3">
                  Skip
                </Button>
                <div className="flex items-center gap-2">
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
          </div>
        </div>
      </div>
    </div>
  );
}

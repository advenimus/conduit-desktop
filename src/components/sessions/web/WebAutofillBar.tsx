import { CheckIcon, CloseIcon, FloppyIcon, PlayerSkipForwardIcon } from "@conduit/design-system/icons";
import { Button, IconButton, InlineCode } from "@conduit/design-system";
import SessionBar from "../SessionBar";

export type PickerStep = "username" | "password" | "submit" | "review";

export interface PickedSelectors {
  usernameSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
}

const PICKER_STEP_LABELS: Record<Exclude<PickerStep, "review">, string> = {
  username: "Click the username or email field",
  password: "Click the password field",
  submit: "Click the sign-in button",
};

interface WebAutofillBarProps {
  pickerStep: PickerStep;
  pickedSelectors: PickedSelectors;
  pickerSaving: boolean;
  onSkip: () => void;
  onFinish: () => void;
  onSave: () => void;
  onCancel: () => void;
}

const SELECTOR_LABELS: ReadonlyArray<{ key: keyof PickedSelectors; label: string }> = [
  { key: "usernameSelector", label: "Username" },
  { key: "passwordSelector", label: "Password" },
  { key: "submitSelector", label: "Sign in" },
];

export default function WebAutofillBar({
  pickerStep,
  pickedSelectors,
  pickerSaving,
  onSkip,
  onFinish,
  onSave,
  onCancel,
}: WebAutofillBarProps) {
  // Review step
  if (pickerStep === "review") {
    const hasAny = pickedSelectors.usernameSelector || pickedSelectors.passwordSelector || pickedSelectors.submitSelector;
    return (
      <SessionBar>
        <span className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden">
          {SELECTOR_LABELS.map(({ key, label }) => {
            const selector = pickedSelectors[key];
            return selector ? (
              <span key={key} title={selector} className="flex min-w-0 items-center gap-1.5">
                <CheckIcon size={16} className="shrink-0 text-success @xl:hidden" />
                <span className="shrink-0 text-ink-secondary">{label}</span>
                <InlineCode className="hidden min-w-0 max-w-40 truncate @xl:block">{selector}</InlineCode>
              </span>
            ) : null;
          })}
          {!hasAny && <span className="truncate text-ink-muted">No fields picked yet</span>}
        </span>
        <Button
          size="sm"
          variant="primary"
          icon={FloppyIcon}
          onClick={onSave}
          disabled={!hasAny || pickerSaving}
          title="Save the fields to this entry"
        >
          {pickerSaving ? "Saving..." : "Save"}
        </Button>
        <IconButton size="sm" icon={CloseIcon} label="Cancel" onClick={onCancel} className="-mr-1" />
      </SessionBar>
    );
  }

  // Picking step
  const stepNum = pickerStep === "username" ? 1 : pickerStep === "password" ? 2 : 3;
  const hasPicked = pickedSelectors.usernameSelector || pickedSelectors.passwordSelector;

  return (
    <SessionBar>
      <span className="shrink-0 text-ink-muted tabular-nums">
        {stepNum}/3
      </span>
      <span className="min-w-0 flex-1 truncate text-ink">
        {PICKER_STEP_LABELS[pickerStep as Exclude<PickerStep, "review">]}
      </span>
      {hasPicked && (
        <Button size="sm" icon={CheckIcon} onClick={onFinish} title="Skip remaining steps and review">
          Done
        </Button>
      )}
      <Button size="sm" variant="ghost" icon={PlayerSkipForwardIcon} onClick={onSkip} title="Skip this step">
        Skip
      </Button>
      <IconButton size="sm" icon={CloseIcon} label="Cancel picker" onClick={onCancel} className="-mr-1" />
    </SessionBar>
  );
}

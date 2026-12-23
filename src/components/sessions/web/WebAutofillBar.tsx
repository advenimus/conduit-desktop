import { CheckIcon, CloseIcon, FloppyIcon, PlayerSkipForwardIcon } from "../../../lib/icons";
import { Button, IconButton, cx } from "../../ui";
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
      <div className="flex-none h-8 bg-editor border-b border-divider flex items-center px-3 gap-2">
        <span className="text-meta text-ink-muted truncate flex-1">
          {SELECTOR_LABELS.map(({ key, label }, i) =>
            pickedSelectors[key] ? (
              <span key={key} className={cx("inline-flex items-center gap-1", i < SELECTOR_LABELS.length - 1 && "mr-2")}>
                <span className="text-ink-secondary">{label}</span>
                <code className="inline-block max-w-32 truncate rounded bg-code px-1 align-middle font-mono text-meta">
                  {pickedSelectors[key]}
                </code>
              </span>
            ) : null,
          )}
          {!hasAny && <span className="text-ink-muted">No fields picked yet</span>}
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
        <IconButton size="sm" icon={CloseIcon} label="Cancel" onClick={onCancel} />
      </div>
    );
  }

  // Picking step
  const stepNum = pickerStep === "username" ? 1 : pickerStep === "password" ? 2 : 3;
  const hasPicked = pickedSelectors.usernameSelector || pickedSelectors.passwordSelector;

  return (
    <div className="flex h-8 flex-none items-center gap-2 border-b border-divider bg-editor px-3">
      <span className="text-meta tabular-nums text-ink-muted">
        {stepNum}/3
      </span>
      <span className="text-meta text-ink-secondary truncate flex-1">
        {PICKER_STEP_LABELS[pickerStep as Exclude<PickerStep, "review">]}
      </span>
      {hasPicked && (
        <Button size="sm" variant="secondary" icon={CheckIcon} onClick={onFinish} title="Skip remaining steps and review">
          Done
        </Button>
      )}
      <Button size="sm" variant="ghost" icon={PlayerSkipForwardIcon} onClick={onSkip} title="Skip this step">
        Skip
      </Button>
      <IconButton size="sm" icon={CloseIcon} label="Cancel picker" onClick={onCancel} />
    </div>
  );
}

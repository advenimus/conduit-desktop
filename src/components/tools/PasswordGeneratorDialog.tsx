import { useState, useEffect, useCallback } from "react";
import { toast } from "../common/Toast";
import {
  generatePassword,
  scorePassword,
  defaultSettings,
  type GeneratorMode,
  type GeneratorSettings,
  type StrengthResult,
} from "../../utils/passwordGenerator";
import { Button, Checkbox, Dialog, FIELD_LABEL_CLASS, FormField, IconButton, ProgressBar, SegmentedControl, Slider, TextInput } from "@conduit/design-system";
import { FULL_WIDTH_SEGMENTS } from "./segments";
import { strengthTone } from "./strengthTone";
import { copySecret } from "../../lib/copySecret";

interface PasswordGeneratorDialogProps {
  onClose: () => void;
  onUsePassword?: (password: string) => void;
}

const modes: { value: GeneratorMode; label: string }[] = [
  { value: "default", label: "Default" },
  { value: "passphrase", label: "Passphrase" },
  { value: "pronounceable", label: "Pronounceable" },
];

function RangeField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <label className={FIELD_LABEL_CLASS}>{label}</label>
        <span className="text-meta tabular-nums text-ink-muted">{value}</span>
      </div>
      <Slider min={min} max={max} value={value} onChange={(e) => onChange(parseInt(e.target.value))} />
    </div>
  );
}

export default function PasswordGeneratorDialog({
  onClose,
  onUsePassword,
}: PasswordGeneratorDialogProps) {
  const [settings, setSettings] = useState<GeneratorSettings>({
    ...defaultSettings,
    default: { ...defaultSettings.default },
    passphrase: { ...defaultSettings.passphrase },
    pronounceable: { ...defaultSettings.pronounceable },
  });
  const [password, setPassword] = useState("");
  const [strength, setStrength] = useState<StrengthResult>({
    score: 0,
    label: "Very weak",
    color: "red-500",
    percent: 10,
  });
  const [showPassword, setShowPassword] = useState(true);

  const regenerate = useCallback(() => {
    const pw = generatePassword(settings);
    setPassword(pw);
    setStrength(scorePassword(pw));
  }, [settings]);

  // Auto-generate on settings change
  useEffect(() => {
    regenerate();
  }, [regenerate]);

  /** True when the password was copied; the user is told either way. */
  const copied = async (): Promise<boolean> => {
    try {
      await copySecret(password);
    } catch (err) {
      console.error("[password-generator] could not copy the password", err);
      toast.error("Could not copy the password");
      return false;
    }
    toast.success("Password copied to clipboard");
    return true;
  };

  const handleCopy = async () => {
    await copied();
  };

  const handleUse = () => {
    if (onUsePassword) {
      onUsePassword(password);
      onClose();
    }
  };

  const handleCopyAndClose = async () => {
    if (await copied()) onClose();
  };

  const updateDefault = (patch: Partial<GeneratorSettings["default"]>) => {
    setSettings((s) => ({
      ...s,
      default: { ...s.default, ...patch },
    }));
  };

  const updatePassphrase = (patch: Partial<GeneratorSettings["passphrase"]>) => {
    setSettings((s) => ({
      ...s,
      passphrase: { ...s.passphrase, ...patch },
    }));
  };

  return (
    <Dialog
      open
      title="Password generator"
      onClose={onClose}
      width={512}
      footer={
        <>
          {onUsePassword && (
            <Button variant="primary" onClick={handleUse}>
              Use password
            </Button>
          )}
          <Button variant={onUsePassword ? "secondary" : "primary"} onClick={handleCopyAndClose}>
            Copy and close
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <SegmentedControl
          options={modes}
          value={settings.mode}
          onChange={(mode) => setSettings((s) => ({ ...s, mode }))}
          className={FULL_WIDTH_SEGMENTS}
        />

        <div className="space-y-3 pb-2">
          <FormField label="Generated password">
            <TextInput
              size="lg"
              mono
              aria-label="Generated password"
              type={showPassword ? "text" : "password"}
              value={password}
              readOnly
              className="text-ellipsis"
              trailing={[
                <IconButton key="show" size="sm" icon={showPassword ? "eyeOff" : "eye"} label={showPassword ? "Hide" : "Show"} onClick={() => setShowPassword(!showPassword)} />,
                <IconButton key="again" size="sm" icon="refresh" label="Regenerate" onClick={regenerate} />,
                <IconButton key="copy" size="sm" icon="copy" label="Copy" onClick={handleCopy} />,
              ]}
            />
          </FormField>

          <ProgressBar
            role="meter"
            label="Password strength"
            value={strength.percent}
            valueText={strength.label}
            tone={strengthTone(strength.color)}
            start="Strength"
            end={strength.label}
          />
        </div>

        {settings.mode === "default" && (
          <div className="space-y-4">
            <RangeField label="Length" value={settings.default.length} min={4} max={64} onChange={(length) => updateDefault({ length })} />

            <div className="grid grid-cols-2 gap-2">
              <Checkbox checked={settings.default.uppercase} onChange={(uppercase) => updateDefault({ uppercase })}>
                Uppercase (A-Z)
              </Checkbox>
              <Checkbox checked={settings.default.lowercase} onChange={(lowercase) => updateDefault({ lowercase })}>
                Lowercase (a-z)
              </Checkbox>
              <Checkbox checked={settings.default.numbers} onChange={(numbers) => updateDefault({ numbers })}>
                Numbers (0-9)
              </Checkbox>
              <Checkbox checked={settings.default.special} onChange={(special) => updateDefault({ special })}>
                Special (!@#$...)
              </Checkbox>
            </div>

            <div className="flex flex-col gap-2 border-t border-hairline pt-4">
              <Checkbox checked={settings.default.excludeSimilar} onChange={(excludeSimilar) => updateDefault({ excludeSimilar })}>
                Exclude similar (i, l, 1, o, 0, O)
              </Checkbox>
              <Checkbox checked={settings.default.excludeAmbiguous} onChange={(excludeAmbiguous) => updateDefault({ excludeAmbiguous })}>
                {"Exclude ambiguous ({, }, [, ], /, \\, ...)"}
              </Checkbox>
            </div>
          </div>
        )}

        {settings.mode === "passphrase" && (
          <div className="space-y-4">
            <RangeField label="Words" value={settings.passphrase.wordCount} min={3} max={8} onChange={(wordCount) => updatePassphrase({ wordCount })} />

            <FormField label="Separator">
              <span className="block w-20">
                <TextInput aria-label="Separator" value={settings.passphrase.separator} onChange={(e) => updatePassphrase({ separator: e.target.value })} maxLength={3} className="text-center" />
              </span>
            </FormField>

            <div className="flex flex-col gap-2">
              <Checkbox checked={settings.passphrase.capitalize} onChange={(capitalize) => updatePassphrase({ capitalize })}>
                Capitalize words
              </Checkbox>
              <Checkbox checked={settings.passphrase.includeNumber} onChange={(includeNumber) => updatePassphrase({ includeNumber })}>
                Include number
              </Checkbox>
            </div>
          </div>
        )}

        {settings.mode === "pronounceable" && (
          <RangeField
            label="Length"
            value={settings.pronounceable.length}
            min={6}
            max={32}
            onChange={(length) => setSettings((s) => ({ ...s, pronounceable: { length } }))}
          />
        )}
      </div>
    </Dialog>
  );
}

/**
 * A tri-state checkbox rendered as a settings row whose select offers Default / On / Off.
 * When "Default" is selected, the value is undefined (inherit from global defaults).
 */
import { useId, type ReactNode } from "react";
import { Select, SettingsRow } from "@conduit/design-system";

interface DefaultableCheckboxProps {
  value: boolean | undefined;
  defaultValue: boolean;
  label: string;
  description?: ReactNode;
  onChange: (value: boolean | undefined) => void;
  children?: ReactNode;
}

export default function DefaultableCheckbox({ value, defaultValue, label, description, onChange, children }: DefaultableCheckboxProps) {
  const id = useId();
  const selectValue = value === undefined ? "default" : value ? "on" : "off";
  const defaultLabel = defaultValue ? "On" : "Off";

  return (
    <SettingsRow
      title={label}
      description={description}
      htmlFor={id}
      control={
        <div className="w-60">
          <Select
            id={id}
            value={selectValue}
            onChange={(e) => {
              const v = e.target.value;
              onChange(v === "default" ? undefined : v === "on");
            }}
          >
            <option value="default">Default ({defaultLabel})</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </Select>
        </div>
      }
    >
      {children}
    </SettingsRow>
  );
}

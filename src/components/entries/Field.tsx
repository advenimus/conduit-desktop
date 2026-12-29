import { useId, type ReactNode } from "react";
import { FIELD_LABEL_CLASS as LABEL_TEXT, FormField, RequiredMark } from "@conduit/design-system";

interface FieldProps {
  label: string;
  required?: boolean;
  className?: string;
  description?: ReactNode;
  /** Why the value is not accepted; shown under a single-control field. */
  error?: ReactNode;
  /**
   * For composite content (a field with its own buttons, an editor, a picker button): the label sits
   * above the content instead of wrapping it, so a click on the label text never presses a button.
   */
  group?: boolean;
  /** Group mode: the id of the control the label names. */
  htmlFor?: string;
  children: ReactNode;
}

export const FIELD_LABEL_TEXT = LABEL_TEXT;
const FIELD_LABEL_CLASS = `mb-1 ${FIELD_LABEL_TEXT}`;

/** A labeled entry field: FormField for a single control, a labeled group otherwise. */
export default function Field({ label, required, className, description, error, group, htmlFor, children }: FieldProps) {
  const id = useId();
  if (!group) {
    return (
      <FormField label={label} required={required} description={description} error={error} className={className}>
        {children}
      </FormField>
    );
  }
  return (
    <div role="group" aria-labelledby={id} className={className}>
      <label id={id} htmlFor={htmlFor} className={FIELD_LABEL_CLASS}>
        {label}
        {required && <RequiredMark />}
      </label>
      {children}
      {description && <span className="mt-1 block text-meta text-ink-muted">{description}</span>}
    </div>
  );
}

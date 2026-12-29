import { RequiredMark } from "../RequiredMark/RequiredMark";
import { FIELD_LABEL_CLASS } from "../Text/Text";
import { cloneElement, isValidElement, useId, type ComponentPropsWithRef, type ReactElement, type ReactNode } from "react";

export interface FormFieldProps extends Omit<ComponentPropsWithRef<"div">, "children"> {
  label: ReactNode;
  /** Marks the field as required with the shared asterisk. */
  required?: boolean;
  children: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
}

interface DescribableProps {
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
}

const NATIVE_CONTROLS: readonly string[] = ["input", "select", "textarea"];

// A plain wrapper element cannot take a name; a part of our own passes it on to its field.
function canBeNamed(type: ReactElement["type"]): boolean {
  return typeof type !== "string" || NATIVE_CONTROLS.includes(type);
}

/** Names the control by the label text alone, so a button inside the field does not join its name. */
function describe(control: ReactNode, labelId: string, ids: readonly string[], invalid: boolean): ReactNode {
  if (!isValidElement<DescribableProps>(control)) return control;
  const { props } = control;
  const extra: DescribableProps = {};
  if (canBeNamed(control.type) && !props["aria-label"] && !props["aria-labelledby"]) extra["aria-labelledby"] = labelId;
  const describedBy = [props["aria-describedby"], ...ids].filter(Boolean).join(" ");
  if (describedBy) extra["aria-describedby"] = describedBy;
  if (invalid && props["aria-invalid"] === undefined) extra["aria-invalid"] = true;
  return cloneElement(control as ReactElement<DescribableProps>, extra);
}

/**
 * <label><span>{label}</span>{control}</label>: the harness fills the control inside the label whose
 * first span is the label text (ui-forms.mjs fillLabeledInPage), so the label span must stay first. The
 * description and the error sit after the label, so they describe the control (aria-describedby) instead
 * of joining its name, and the error <p> is not invalid content inside a <label>.
 */
export function FormField({ label, required = false, children, description, error, className, ...rest }: FormFieldProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const descriptionId = description ? `${id}-description` : null;
  const errorId = error ? `${id}-error` : null;
  const ids = [descriptionId, errorId].filter((value): value is string => value !== null);
  return (
    <div className={className} {...rest}>
      <label className="block">
        <span id={labelId} className={`mb-1 ${FIELD_LABEL_CLASS}`}>
          {label}
          {required && <RequiredMark />}
        </span>
        {describe(children, labelId, ids, Boolean(error))}
      </label>
      {description && (
        <span id={descriptionId ?? undefined} className="mt-1 block text-meta text-pretty text-ink-muted">
          {description}
        </span>
      )}
      {error && (
        <p id={errorId ?? undefined} data-cv-error="" className="mt-1 text-meta text-pretty text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

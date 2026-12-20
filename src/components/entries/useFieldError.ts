import { useState } from "react";

/**
 * When a field's error may show: after a save attempt, or once the person has left the field.
 * A new entry opens with its required fields empty, and that is not yet a mistake.
 */
export function useFieldError(showErrors: boolean, invalid: boolean): { shown: boolean; onBlur: () => void } {
  const [left, setLeft] = useState(false);
  return { shown: invalid && (showErrors || left), onBlur: () => setLeft(true) };
}

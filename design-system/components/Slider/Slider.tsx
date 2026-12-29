import type { ComponentPropsWithRef, CSSProperties, ReactNode } from "react";
import { cx } from "../shared/cx";

export interface SliderProps extends Omit<ComponentPropsWithRef<"input">, "type"> {
  /** Min, middle and max labels under the track. */
  marks?: readonly [ReactNode, ReactNode, ReactNode];
  wrapperClassName?: string;
}

const INPUT = "block h-4 w-full appearance-none rounded-full bg-transparent focus-ring-outside disabled:opacity-50";

// The filled part ends where the thumb is. A range input has no part of its own for it, so the track paints both. A
// contrast theme would drop that painting, so the track keeps it, there in the system's own colors.
const TRACK = cx(
  "[--slider-done:var(--c-progress)] [--slider-rest:var(--c-line-strong)] forced-colors:[--slider-done:Highlight] forced-colors:[--slider-rest:CanvasText]",
  "[&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:forced-color-adjust-none",
  "[&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--slider-done)_var(--slider-fill),var(--slider-rest)_var(--slider-fill))]",
);

const THUMB = cx(
  "[&::-webkit-slider-thumb]:-mt-1.5 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full",
  "[&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-edge [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-raised",
  "enabled:hover:[&::-webkit-slider-thumb]:border-ink-muted",
);

function filled(value: unknown, min: number, max: number): string {
  const share = max > min ? (Number(value) - min) / (max - min) : 0;
  return `${Math.min(1, Math.max(0, share)) * 100}%`;
}

export function Slider({ marks, className, wrapperClassName, style, onInput, ...rest }: SliderProps) {
  const min = Number(rest.min ?? 0);
  const max = Number(rest.max ?? 100);
  const fill = filled(rest.value ?? rest.defaultValue ?? (min + max) / 2, min, max);

  const handleInput: NonNullable<SliderProps["onInput"]> = (e) => {
    // Without a value from the screen nothing renders again while the thumb moves.
    if (rest.value === undefined) e.currentTarget.style.setProperty("--slider-fill", filled(e.currentTarget.value, min, max));
    onInput?.(e);
  };

  return (
    <span className={cx("block w-full", wrapperClassName)}>
      <input
        type="range"
        className={cx(INPUT, TRACK, THUMB, className)}
        style={{ ...style, "--slider-fill": fill } as CSSProperties}
        onInput={handleInput}
        {...rest}
      />
      {marks && (
        <span className="mt-1 grid grid-cols-3 text-meta text-ink-muted tabular-nums">
          <span>{marks[0]}</span>
          <span className="text-center">{marks[1]}</span>
          <span className="text-right">{marks[2]}</span>
        </span>
      )}
    </span>
  );
}

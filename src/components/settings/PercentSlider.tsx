import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Slider } from "@conduit/design-system";

const MIDDLE = 50;
const HIGHEST = 100;
/** Keys come one by one, so what a change costs (a new zoom of the whole window) waits until they stop. */
export const KEYS_SETTLE_MS = 400;

const KEY_STEPS: Readonly<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };

interface PercentSliderProps {
  id: string;
  /** Percent, with `min` under 100 and `max` over it. */
  value: number;
  min: number;
  max: number;
  /** The number goes by this many percent. */
  step?: number;
  /** Every new number, while the thumb moves. */
  onChange: (percent: number) => void;
  /** The number the person settled on when the pointer let go. Not called when it is the one they began with. */
  onCommit: (percent: number) => void;
  /** Keys settle on a number too, once they stop or the focus leaves. Without it they only change the number, for a page whose Save applies it. */
  commitKeys?: boolean;
}

/** A percentage with 100% in the middle of the track, whatever the two ends are. */
export default function PercentSlider({ id, value, min, max, step = 5, onChange, onCommit, commitKeys = false }: PercentSliderProps) {
  const toPlace = (percent: number) =>
    percent <= 100 ? ((percent - min) / (100 - min)) * MIDDLE : MIDDLE + ((percent - 100) / (max - 100)) * (HIGHEST - MIDDLE);
  const toPercent = (place: number) => {
    const exact = place <= MIDDLE ? min + (place / MIDDLE) * (100 - min) : 100 + ((place - MIDDLE) / (HIGHEST - MIDDLE)) * (max - 100);
    return Math.round(exact / step) * step;
  };

  // The thumb keeps its own place: worked out from the rounded number, it would jump back to where it was after a small move.
  const [place, setPlace] = useState(() => toPlace(value));
  const shownPlace = toPercent(place) === value ? place : toPlace(value);

  const change = useRef<{ from: number; to: number } | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latestCommit = useRef(onCommit);
  useEffect(() => {
    latestCommit.current = onCommit;
  });
  useEffect(() => () => clearTimeout(settle.current), []);

  const moveTo = (next: number) => {
    setPlace(next);
    const percent = toPercent(next);
    if (percent === value) return;
    change.current = { from: change.current?.from ?? value, to: percent };
    onChange(percent);
  };

  const commit = () => {
    clearTimeout(settle.current);
    const done = change.current;
    change.current = null;
    if (done && done.from !== done.to) latestCommit.current(done.to);
  };

  // A change made with keys is not the pointer's to apply.
  const onPointerDown = () => {
    if (!commitKeys) change.current = null;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    clearTimeout(settle.current);
    const direction = KEY_STEPS[e.key];
    if (!direction || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    moveTo(toPlace(Math.min(max, Math.max(min, value + direction * step))));
  };

  const onKeyUp = () => {
    clearTimeout(settle.current);
    if (!commitKeys) return;
    settle.current = setTimeout(commit, KEYS_SETTLE_MS);
  };

  return (
    <Slider
      id={id}
      min={0}
      max={HIGHEST}
      step="any"
      value={shownPlace}
      aria-valuetext={`${value}%`}
      onChange={(e) => moveTo(Number(e.target.value))}
      onPointerDown={onPointerDown}
      onPointerUp={commit}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={commitKeys ? commit : undefined}
      marks={[`${min}%`, "100%", `${max}%`]}
    />
  );
}

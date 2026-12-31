# ProgressBar

How far something is, or how much of something there is.

## When to use it

- A task that knows how far along it is: an upload, a download, a build.
- An amount against its limit or its best: days of a trial, use of a limit, the strength of a password. Give `role="meter"`.

## When not to

- Waiting for something short: `Spinner`. A whole pane that waits: `BusyState`.
- A value a person can move: `Slider`.

## Good to know

- `label` names it for screen readers and is never shown. `valueText` is said instead of a bare number: "Strong", "3 of 14 days".
- `value` counts up to `max`, which is 100. Without a `value` a piece runs along the bar. With reduced motion the bar is lit whole and faint.
- `start` and `end` are words over its two ends. A long `start` is cut, `end` never is.
- `tone` is for how good the amount is: `success`, `warning`, `danger`. Say it in `end` too: "Weak". A task on its way keeps the scheme's color.
- It takes the width of its place. `className` gives it another.

```tsx
<ProgressBar label="Upload" value={42} start="File 1 of 3" end="42%" />

<ProgressBar
  role="meter"
  label="Password strength"
  value={24}
  valueText="Weak"
  tone="danger"
  start="Strength"
  end="Weak"
/>
```

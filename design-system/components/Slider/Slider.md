# Slider

Picks a number between two ends by dragging or with the arrow keys.

## When to use it

- Size, zoom or length, where a person judges by looking.

## When not to

- An exact number that matters, like a port: `TextInput`.
- A few fixed values: `SegmentedControl` or `Select`.

## Good to know

- It takes what a range input takes: `min`, `max`, `step`, `value`, `onChange`.
- `marks` writes the lowest, middle and highest value under the track.
- `wrapperClassName` places the whole thing. `className` places the input.
- Show the chosen number beside the title, so it can be read.

```tsx
<Slider
  id="terminal-font-size"
  min={8}
  max={24}
  value={size}
  onChange={(e) => setSize(Number(e.target.value))}
/>
```

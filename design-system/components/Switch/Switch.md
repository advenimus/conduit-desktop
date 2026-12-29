# Switch

Turns one thing on or off, and it counts the moment it is pressed.

## When to use it

- A setting in Settings, at the right end of its `SettingsRow`.
- Pausing and resuming something, like a scheduled chat.

## When not to

- A yes or no that waits for Save: `Checkbox`.
- Picking between two named things: `SegmentedControl`.
- Starting an action: `Button`.

## Good to know

- `checked` and `onChange` are the whole state.
- `label` names it for screen readers. Leave it out when a `SettingsRow` title
  already labels it.
- Off and on differ by shape: a hollow track with a small dot, or a filled
  track with a large one.

```tsx
<SettingsRow
  title="Cursor blink"
  toggle={<Switch checked={blink} onChange={setBlink} />}
/>
```

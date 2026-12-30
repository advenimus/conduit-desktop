# SegmentedControl

Two to four short answers side by side, on one gray track.

## When to use it

- Switching the view or the kind of thing at once: light or dark, SSH or RDP.

## When not to

- Moving between pages or panels: `Tabs` or `SubTabs`.
- On or off: `Switch`.
- More than four answers, or long ones: `Select` or `Radio`.

## Good to know

- `options` is a list of `value`, `label`, and if wanted `icon` and `disabled`.
- The arrow keys move and choose. Tab enters the control once.
- Words never wrap or shorten, so give the control enough room or use `Select`.
- To fill a row, give it `className="w-full [&>button]:flex-1"`.

```tsx
<SegmentedControl
  aria-label="Mode"
  value={mode}
  onChange={setMode}
  options={[
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ]}
/>
```

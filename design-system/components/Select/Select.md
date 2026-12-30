# Select

One answer from a short list, with the system's own pop-up.

## When to use it

- Four or more fixed answers, or answers that come from data: vaults, gateways,
  agents, models.

## When not to

- Two or three short answers that are worth seeing at once: `SegmentedControl`
  or `Radio`.
- On or off: `Switch` or `Checkbox`.
- Actions, not answers: `Menu`. A long list to search: `SearchInput` over a list.
- Answers with a drawing, a second line or a side menu: `PickerField`, which looks the same and opens your own list.

## Good to know

- It takes the same children as a native `select`, so it keeps its keys.
- Name it with a `FormField` or an `aria-label`.
- `width` is `full` (the default), `sm` 160, `md` 208 (a settings row), `lg` 224,
  or `filter`, which is 160 and shrinks with its neighbors.
- `wrapperClassName` places the box. `className` goes on the `select` itself.
- A `FormField` with an `error`, or `aria-invalid`, turns the edge red.
- Words too long for the box end in an ellipsis. The pop-up shows them whole.

```tsx
<FormField label="Gateway">
  <Select value={id} onChange={(e) => choose(e.target.value)}>
    <option value="">No gateway</option>
    {gateways.map((g) => (
      <option key={g.id} value={g.id}>{g.name}</option>
    ))}
  </Select>
</FormField>
```

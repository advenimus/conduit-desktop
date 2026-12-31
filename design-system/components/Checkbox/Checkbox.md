# Checkbox

A yes or no inside a form. Nothing happens until the form is saved or its button is pressed.

## When to use it

- One thing to agree to or leave out: "Include logs", "Remember this computer".
- Several things that can all be on at once.

## When not to

- A setting that takes effect right away: `Switch`.
- Exactly one of a few answers: `Radio` or `SegmentedControl`.

## Good to know

- `children` is the label, and a click anywhere on the words ticks the box.
- `description` adds a quiet second line. Label and description wrap so that the last line is not one lonely word.
- `disabled` fades the box and the words together.
- `CheckboxBox` is the box alone, for a row that is its own label.

```tsx
<Checkbox
  checked={erase}
  onChange={setErase}
  description="Recommended if your old password may have leaked"
>
  Also erase deleted entries
</Checkbox>
```

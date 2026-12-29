# SettingsRow

One setting: its name and a line of help on the left, its control on the right.

## When to use it

- A page of Settings, a tab of the entry dialog: one row for each thing a person can set.

## When not to

- A thing in a list that a click opens: `ListRow`.
- A field a person fills in as part of a form: `FormField`.

## Good to know

- `toggle` takes a `Switch`. The title then names it, and a click on the title flips it.
- `control` takes anything else: a `Select`, a button, a value. Add `htmlFor` with a `Select` or a text box, never with a button.
- `badge` stands right after the title, such as a plan's `Tag`.
- A long name without spaces breaks inside the row, in the title and in the hint. It needs no span of its own.
- Children go under the title, up to 420px wide. `wide` lets them take the whole row, for a slider.
- Beside a hint, `control` gets 208px or 40% of the row, whichever is more, and what it holds wraps. So keep it to the control itself: words such as "No screenshots saved" go into children.
- Put rows directly under each other. The hairlines come with them.

```tsx
<SettingsRow
  title="Cursor blink"
  toggle={<Switch checked={blink} onChange={setBlink} />}
/>
```

# FormField

A label, a help line and an error around one field.

## When to use it

- Every `TextInput`, `PasswordInput`, `SearchInput`, `Select` and `Textarea` in a
  form. It names the field, so the field needs no `aria-label`.

## When not to

- A switch or checkbox with its words beside it: `Switch`, `Checkbox`.
- A setting on a settings page, label on the left: `SettingsRow`.
- A field with its own buttons beside it, such as a picker next to "New". A click
  on the label would press them. Label the group with `FieldLabel` instead.

## Good to know

- `label` is short and in sentence case, with no colon at the end.
- `required` adds the red asterisk. Do not write "required" in the label too.
  Screen readers skip the mark, so give the field `required` or `aria-required`
  too.
- The field is named by the label alone, not by a button inside it, unless it
  has its own `aria-label` or `aria-labelledby`.
- `description` says what to type or what it is for. `error` says what is wrong
  and how to fix it. Both sit under the field and are read out with it.
- An `error` also turns the field's edge red.
- Fields in one row line up on their tops, or on their bottoms when one has no
  label. Put 16px between fields and 12px between fields in a row.

```tsx
<FormField label="Host" required error={problem}>
  <TextInput value={host} onChange={(e) => setHost(e.target.value)} />
</FormField>
```

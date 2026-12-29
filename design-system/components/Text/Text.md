The small text around things: field labels, section labels, hints and code inside a sentence.

## When to use it

- `FieldLabel` names a field. `Hint` says one more thing under a control.
- `InlineCode` for a name, a path or a command inside a sentence.
- `InlineCode size="meta"` for 12px code in a 13px message, such as an error or a notice.
- `SECTION_LABEL_CLASS` for the quiet heading of a group in a list or a menu.

## When not to

- A field with a label, hint and error together: `FormField`.
- A command on its own line that a person copies: `CodeBlock`.
- A warning: `Callout`.

## Good to know

- `FIELD_LABEL_CLASS`, `HINT_CLASS` and `INLINE_CODE_CLASS` are the same looks as classes, for elements that must stay their own.
- A label is in sentence case and has no colon.

```tsx
<FieldLabel htmlFor={id}>Backup folder</FieldLabel>
<TextInput id={id} value={folder} onChange={change} />
<Hint className="mt-1">Backups older than 30 days are removed.</Hint>
```

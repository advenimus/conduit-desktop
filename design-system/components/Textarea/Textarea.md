# Textarea

Several lines of text a person types.

## When to use it

- Notes, instructions for an agent, feedback, a public or private key.

## When not to

- One line: `TextInput`. A password: `PasswordInput`.
- Code to read, not edit: `CodeBlock`.

## Good to know

- It is at least 88px high and the person can drag it taller, unless it is
  disabled. `rows` asks for
  more. It scrolls when the words do not fit.
- `bare` is only the words, for one box around a field and its controls, such as
  the message box. That box draws the edge and shows the focus
  (`focus-within:border-focus`, and `forced-colors:focus-within:outline-2` for
  contrast themes). `rows` sets the height.
- `bare` stays as it is unless `resizable` lets the person drag it taller, as in
  the notes of an entry. The box around it needs `overflow-hidden`, so the grip
  follows its corner.
- It fills its container. Set the width on the box around it.
- An `error` on the `FormField` turns the edge red and says why. `invalid` turns
  it red without one.
- `mono` is the code font, for keys, commands and scripts.
- `trailing` takes one small `IconButton`, or two or three as a list. They stand at
  the top right and the words keep clear of them, as in a `TextInput`. For a button
  that comes and goes, such as Copy, pass `false` in its place: the field then keeps
  the focus.

```tsx
<FormField label="Notes">
  <Textarea
    rows={4}
    placeholder="What should the next person know?"
    value={notes}
    onChange={(e) => setNotes(e.target.value)}
  />
</FormField>
```

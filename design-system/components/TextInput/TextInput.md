# TextInput

One line of text a person types.

## When to use it

- A name, a host, a port, a user name: anything short that Conduit cannot offer as a list.
- Put it in a `FormField`, which gives it a label, a help line and an error. Alone, it needs an `aria-label`.

## When not to

- A password: `PasswordInput`, which can show and hide it. A search: `SearchInput`, which can clear itself.
- More than one line: `Textarea`. A short list of answers: `Select`.

## Good to know

- The placeholder shows an example of the answer, such as "192.168.1.1". It is never the label, since it goes away.
- An `error` on the `FormField` turns the edge red and says why. `invalid` turns it red without one.
- `leading` takes one 16px drawing. `trailing` takes one drawing or one small `IconButton`.
- Two or three small `IconButton`s go into `trailing` as a list. The field keeps the room for them. More than three do not fit: put them beside the field.
- `type="time"` brings its own clock, as quiet as the arrow of a `Select`. The clock opens the browser's list of times.
- `size="sm"` (26px) is for a name changed in place, in a tab or a row, where the letters should not jump. A form keeps the 32px one.
- `size="lg"` (36px, 15px letters) is for the one value a dialog is about, such as a password it made. Never in a form beside other fields.
- `mono` is the code font, for what a person types or pastes as code: a command, a path, a setup key, a fingerprint. `PasswordInput` takes it too. A name, a host in a form and a user name stay in the normal font.
- It fills its container. Set the width on the box around it.
- A disabled field stays readable. Say near it why it cannot be changed.

```tsx
<FormField label="Host" error={problem}>
  <TextInput
    placeholder="192.168.1.1"
    value={host}
    onChange={(e) => setHost(e.target.value)}
  />
</FormField>
```

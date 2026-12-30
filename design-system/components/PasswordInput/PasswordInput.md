# PasswordInput

A secret a person types, with a button that shows it.

## When to use it

- A master password, a login's password, a key's passphrase: anything that
  should not be read over a shoulder.

## When not to

- A secret that is already saved and only shown: plain text, with an
  `IconButton` that shows and hides it.
- A private key of many lines: `Textarea`. A code that changes: `TextInput`.

## Good to know

- It takes everything `TextInput` takes, but not `type` or `trailing`.
- The eye says "Show password" or "Hide password". It is a separate stop for the
  keyboard, right after the field. Every new field starts hidden.
- An `error` on the `FormField` turns the edge red and says why. `invalid` turns
  it red without one.
- While the field is disabled, the eye is too.
- When asking for a new password, ask twice and say the rule before they type.

```tsx
<FormField label="Master password" error={problem}>
  <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} />
</FormField>
```

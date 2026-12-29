A code a person reads out, compares or types on another screen.

## When to use it

- A safety number, a recovery passphrase, a code for another device.

## When not to

- Something to copy and paste, such as a key or a command: `CodeBlock`.
- A password the screen just made or may hide: `TextInput` with `size="lg"` and `mono`.
- A fact among other facts: `Fact` with `mono`.

## Good to know

- One click selects the whole code.
- Put it in groups of four or five letters, with a space between them. A code that needs two lines breaks between groups, and the lines are about as long as each other.
- For a fixed number of groups in each line, pass a grid with `w-max` and `mx-auto`.
- `action` holds one small `IconButton`, such as Copy. The code stays in the middle and the button stays out of the selection.
- `className` places the whole box. `ref`, `data-*` and the rest go to the code itself.

```tsx
<ReadOutCode action={<IconButton size="sm" icon="copy" label="Copy safety number" onClick={copy} />}>
  {safetyNumber}
</ReadOutCode>
```

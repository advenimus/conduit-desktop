Commands, keys and output, exactly as typed, in mono.

## When to use it

- Something a person copies or checks character by character: a command, a public key, a fingerprint, a log.

## When not to

- A name or a path inside a sentence: `InlineCode`.
- A password or other secret that should stay hidden: `PasswordInput`.

## Good to know

- `actions` holds small `IconButton`s at the top right, such as Copy.
- `header` puts a title over the code, such as its language, with the actions at the end of that row. Take it for a block that someone else wrote, as in a chat, where the first line must never lie under a button. `headerProps` goes on the row.
- Children that are already a `code` element, as Markdown gives them, are shown as they are.
- `wrap` breaks long lines, for keys, fingerprints and a command that must be seen whole. It breaks at a space, and inside a word only when the word is longer than the line. Without it the block scrolls sideways.
- The text can be selected with the mouse. After a click in it, Cmd+A or Ctrl+A selects the block alone.
- With `wrap` it is no stop for the keyboard. Give `tabIndex={0}` to one that scrolls up and down.

```tsx
<CodeBlock wrap actions={<IconButton size="sm" icon="copy" label="Copy" />}>
  {publicKey}
</CodeBlock>

<CodeBlock header="bash" actions={<IconButton size="sm" icon="copy" label="Copy code" />}>
  sudo systemctl restart nginx
</CodeBlock>
```

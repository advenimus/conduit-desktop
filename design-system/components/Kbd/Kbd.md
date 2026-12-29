The keys of a shortcut, in a thin box.

## When to use it

- In a list of shortcuts, or beside an action a person can also do with keys.

## When not to

- A tooltip: write the keys in brackets after the name, "New chat (⌘N)".
- A menu: `MenuItem` with `end`, which writes the keys as plain text.
- Something a person copies or types into a terminal: `CodeBlock`.

## Good to know

- One box holds the whole shortcut, written as this computer writes it:
  "⌘⇧K" on a Mac, "Ctrl+Shift+K" elsewhere.
- `onFilled` draws it white, inside a filled button.

```tsx
<Kbd>⌘⇧K</Kbd>
```

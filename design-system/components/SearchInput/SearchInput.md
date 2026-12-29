# SearchInput

A box that narrows a list while the person types.

## When to use it

- Above a list, a tree or a grid that filters as you type: chats, vaults,
  entries, icons, knowledge.

## When not to

- Typing a value to save: `TextInput`. Picking from a short list: `Select`.
- A search that needs a button to run: `TextInput` with a `Button`.

## Good to know

- `value` and `onChange` are required. `onChange` gets the words, not the event.
- The X appears once there are words. It empties the box and puts the cursor
  back. `onClear` runs after that.
- The placeholder says what is searched: "Search chats". Give the same words as
  `aria-label`, unless a `FormField` names the box.
- An `error` on a `FormField` turns the edge red.
- `wrapperClassName` places the box. The box fills what is around it: for a fixed width set the width there, or use `max-w-*`. `className` goes on the input inside it.
- Escape does nothing by itself. Screens that clear on Escape use `onKeyDown`.

```tsx
<SearchInput
  aria-label="Search chats"
  placeholder="Search chats"
  value={text}
  onChange={setText}
/>
```

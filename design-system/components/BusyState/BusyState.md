# BusyState

A pane or a dialog while it works and has nothing else to show.

## When to use it

- A step of a dialog that takes a few seconds: importing, making a key, opening a team vault.
- A pane whose content is still loading.

## When not to

- A button that started something small: `Button` with `loading`.
- Next to other content: `Spinner` with `text`.
- A task that knows how far along it is: `ProgressBar`.
- A session that is connecting has its own page, with the entry's chip.

## Good to know

- `text` says what is happening and ends in three dots. It keeps its meaning with reduced motion, when the mark stands still.
- `description` is one quiet line. `action` is a way out, or something the person needs meanwhile.
- It has the same space around it as `EmptyState`, so a pane does not jump when the first one gives way to the other.

```tsx
<BusyState text="Importing entries..." />
```

What a list or a page says while it holds nothing.

## When to use it

- A page or a dialog with nothing to show yet: say what belongs there and offer the first step.
- `compact` for a list in a side pane: one muted line, with a small button if there is something to do.

## When not to

- While something loads: `Spinner`. When loading failed inside a page that has other content: `Callout`.
- To explain a setting: `Hint`.

## Good to know

- `title` is a short line without a period. `description` is one more line.
- `icon` sits in a plain chip, on pages only. The compact form never shows one.
- `action` is one button. Make it `primary` only when it is the one main action of the view.
- Its space above and below is 32px, or 4px when it is `compact`. Where the place needs more or less, set a margin (`mt-2`, `-mb-4`), never a padding.
- `flush` drops the side inset of the compact form, so it lines up with rows in a card.

```tsx
<EmptyState
  icon="folder"
  title="No entries yet"
  description="Add a server, a login or a document to get started"
  action={<Button variant="primary" icon="plus">New entry</Button>}
/>
```

# Button

Starts something right away: connects, saves, deletes, opens a dialog.

## When to use it

- **primary** is the one main action of a view: the thing most people came to do. Two filled buttons side by side mean neither is the main one.
- **secondary** is every other action that needs a visible edge. It is the default.
- **ghost** is for quiet actions in a header or a toolbar, where an edge would be noise.
- **danger** is the last step before something is gone. Put the word for it on the button: "Delete", not "OK".
- **ghost-danger** is a delete that opens a question first.
- **link** is a quiet action on its own line or at the end of a row.

## When not to

- Only a drawing and no words: `IconButton`, which brings the tooltip and the name for screen readers.
- Turning something on or off: `Switch`. Picking one of a few: `SegmentedControl`.
- A row that opens something: `ListRow`.
- A few words inside a sentence that lead somewhere: `TextLink`, which is underlined.

## Good to know

- Words are one to three, start with a verb, and are in sentence case. They never wrap.
- A button that carries a name can be longer than its place. Give it `truncate`, and its words end in dots, with a tooltip that says them whole while they are cut. Drawings and a `Kbd` stay whole, and screen readers hear all of it.
- `loading` puts a turning mark in the icon's place and blocks clicks. The button keeps its color, because it is working. Give `loadingLabel` so the words say so too: "Opening...".
- A **ghost** button is filled while its menu or popover is open (`aria-haspopup` with `aria-expanded`) and while it is switched on (`aria-pressed`). With `aria-expanded` alone, for "Show all", it stays plain. Quiet words inside it (`text-ink-muted`) take the second ink by themselves while it is filled.
- `iconWhenNarrow` is for a bar that gets narrow. Under 576px only the icon shows, in a square. The bar is the nearest element with `@container`. Give an `icon`, and the words once more as `aria-label` and `title`.
- `className` places the button (`mr-auto`, `self-start`). It never changes how it looks.
- The ring sits 1px outside. Keep 3px free around the button where a scrolling box could cut it off.

```tsx
<Button
  variant="primary"
  icon="terminal"
  loading={opening}
  loadingLabel="Opening..."
  onClick={open}
>
  Open session
</Button>
```

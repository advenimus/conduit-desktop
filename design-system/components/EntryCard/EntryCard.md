One entry as a small card: its chip, its name and its address.

## When to use it

- A handful of entries a person picked, such as Favorites on Home. Three in a row, one in a narrow pane.

## When not to

- Many entries, or entries in an order: `ListRow` in a `TrayCard`.
- An entry with an open session: `SessionCard`, which shows what is on its screen.
- Entries in folders: `TreeRow`.

## Good to know

- The whole card is one button. It takes everything a button takes, and `className` places the card.
- A long name is cut. Pass it in a `block truncate` span with its tooltip, and the parts of a long `description` too.
- `actions` holds one or two `IconButton size="sm"`. They lie beside the button, not in it, so each is its own stop for the keyboard. They cover the end of the words and never change the card's size. A click beside them still opens the entry.
- `description` is one line. Leave it out when there is nothing to say, and the name stands in the middle.
- In a grid give `auto-rows-fr`, so cards with one line and with two are equally high.
- The focus ring sits outside. Keep 3px free around the card.

```tsx
<EntryCard
  name="web-01"
  description="10.0.10.11"
  chip={<EntryChip type="ssh" />}
  actions={
    <IconButton size="sm" icon="infoCircle" label="View info" />
  }
  onClick={open}
/>
```

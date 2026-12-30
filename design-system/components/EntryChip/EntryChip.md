# EntryChip

A small square with the drawing of an entry's type in its color. It says what kind of thing a name belongs to.

## When to use it

- Before the name of an entry: `sm` in a tree, `md` in lists and cards, `lg` beside a page's title and while connecting.

## When not to

- Tabs, menus and rows of a chat's sessions: the bare drawing in its color. A square there is one line too many.
- Folders, vaults and settings pages: a bare drawing in quiet gray.
- As a button. The row or card around it is the button.

## Good to know

- `type` brings the drawing and the color. `icon` and `color` are what a person set on the entry, and they win.
- Without a `type` it is a gray terminal: a shell on this computer.
- `flat` leaves the shadow off. A tree takes it: the shadow is hardly seen on a 22px chip, and drawing hundreds of them while scrolling costs.
- `live` puts a green dot on the corner. Give `title` as well ("Connected") unless words beside the chip say it, since color never works alone.
- In Windows' high contrast the dot takes the color of the text, since every other fill is gone there.
- `connecting` moves a thin line around the edge of the large chip. Set it only while a connection is being made. With reduced motion there is no line, so always write "Connecting to web-01..." too.
- Screen readers skip the chip unless it has a `title`.

```tsx
<ListRow
  leading={<EntryChip type="ssh" live title="Connected" />}
  meta="10.0.10.11"
  onClick={open}
>
  web-01
</ListRow>
```

# Menu

The actions for one thing, one under the other. It lives in a `Popover`.

## When to use it

- What can be done with one thing: a chat, a message, an article.
- A few things to switch on and off: give `checked` and `keepOpen`.

## When not to

- One action: a `Button` or an `IconButton`.
- Picking a value in a form: `Select`. Picking one of a few that stay in view: `SegmentedControl`.
- Pages of a dialog or a side pane: `NavList`.

## Good to know

- Put it in `<Popover padding={false}>`. `onClose` runs after an item is chosen, unless the item has `keepOpen`.
- The arrow keys move in it. Tab closes it and goes on from its button.
- `MenuItem` takes `icon`, `end` (a shortcut or a count), `danger` and `checked`. With `role="menuitemradio"` it is one of a set.
- `description` adds a second line that wraps, for a choice that needs a few words. The label stays the item's name. Another mark than the check, such as a lock, goes in `end`.
- Give every item in one menu a drawing, or none, so the words line up.
- Put the delete last, under a `MenuSeparator`, with `danger` and the word for it.
- A disabled item says why in `title`.
- The row of a side menu takes `aria-haspopup="menu"` and `aria-expanded`, with a chevron as `end`. It stays lit while open.
- `MenuHeader` names a group. A long menu gets a height and `overflow-y-auto` from the screen.

```tsx
<Menu aria-label="Chat actions" onClose={close}>
  <MenuItem icon="pencil" onSelect={rename}>Rename</MenuItem>
  <MenuSeparator />
  <MenuItem icon="trash" danger onSelect={remove}>Delete</MenuItem>
</Menu>
```

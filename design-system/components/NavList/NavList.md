# Nav list

The pages of a dialog, down its left side.

## When to use it

- Settings, vault settings, and the entry dialog.

## When not to

- A list of things, such as sessions or chats: `ListRow`.
- Folders and entries: `TreeRow`.
- Two or three views of one page: `Tabs`.

## Good to know

- `items` are pages, `label` headings, and `group`s that open and close.
- `value` is the current page. It is filled and a little heavier.
- A closed group that holds the current page looks current itself.
- Up, Down, Home and End move. Right opens a group, Left closes it or goes back to it.
- The screen sets the width, padding and the line beside it with `className`.

```tsx
<NavList
  aria-label="Settings"
  items={SETTINGS_NAV}
  value={page}
  onChange={setPage}
  className="w-52 shrink-0 overflow-y-auto border-r border-hairline p-2"
/>
```

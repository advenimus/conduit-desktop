# ScrollArea

What scrolls in a side pane, under a search field or a title. Rows that went up end at a line.

## When to use it

- The list of a side pane or a small window: chats, vaults, credentials to pick.

## When not to

- The body of a dialog: `DialogBody`, which draws its own lines.
- A whole page: let the page scroll.
- A short box inside a card: `overflow-y-auto` on it is enough.

## Good to know

- It takes the room that is left, so its parent is a `flex flex-col` with a height.
- `inset="text"`, the default, has 12px at the sides, for cards and trays that keep the edges of the field above. `inset="rows"` has 4px, for `ListRow`s. There is no space at the top: the field or the title brings it, or the content does.
- The scroll bar's 8px stay free also without one, so nothing moves when the list grows.
- `ref`, `onScroll`, `className` and `data-*` go to the box that scrolls. `lineProps` go to the line.
- While it is scrolled that box has the attribute `data-scrolled`. No row is drawn again for it.

```tsx
<ScrollArea inset="rows">
  {chats.map((chat) => (
    <ListRow key={chat.id} onClick={() => open(chat)}>{chat.title}</ListRow>
  ))}
</ScrollArea>
```

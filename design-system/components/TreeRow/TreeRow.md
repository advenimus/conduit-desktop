# TreeRow

One entry or folder in a tree, moved in by how deep it is. 30px high.

## When to use it

- Things inside each other: entries in folders in the vault sidebar.

## When not to

- Things under each other with nothing inside them: `ListRow`.
- Pages of a dialog: `NavList`.

## Good to know

- The hover fill comes at once, with no fade: a tree scrolls hundreds of rows under a resting pointer, and each fade is drawn again on every frame.
- Chips in a row take `flat`.
- `depth` is 0 for the top level. `expanded` marks a row that holds others and draws its chevron. Such a row is heavier and darker.
- `onToggle` runs when the chevron is clicked. That click does not reach the row.
- `leading` is a 16px drawing or an `EntryChip` of size `sm`. Both take the same width, so names line up. For an open session, `live` on the chip draws the green dot and `live` on the row puts the name in full ink.
- `meta` is an address, a user name or a count at the right end. When room runs out it goes first.
- Pass a count as a number. A count or an IP address shows whole or not at all, since the start of a number says nothing. A host or user name may end in dots, always behind a letter and at the right edge, but shows nothing with less than 48px for its words. A tree that is narrow should leave `meta` out by depth, so the rows of one folder agree.
- Everything on the right ends 12px from the row's end: a count, an address, a star, a cut name.
- `place` says where a row is from, as a `Tag` at the very end: the vault of a search result. Give the words in the tag `line-clamp-1 break-all text-center whitespace-normal`, so a cut name keeps the same room on both sides. `truncate` leaves more on the right. It takes up to 168px, or half of a wider tree. It is cut before the name is, but keeps 56px. The meta goes before it does.
- `trailing` actions show under the pointer and for the keyboard. They keep their room at rest, so a count would sit further left than on other rows: do not use `meta` and `trailing` on one row.
- 16px or more stand between the name, or its star, and the meta.
- Thin lines show what belongs to what: one for each level above, under the middle of that level's chevron. The row draws them by itself.
- A screen reader names the row by what you put in it, and skips the chip and the meta. Say those in `aria-description`: "Connected, 10.0.20.4", "7 entries".
- `rename` puts a field in the name's place and leaves the meta out, so the field has the room. It takes the focus with the name selected. `onDone` gets the text on Enter and on leaving the field, and null on Escape. Take `rename` away then, and give the focus back to the row.
- `dropTarget` marks where a drag would land. `dimmed` is for an entry over the plan's limit: give it a lock too.
- The tree owns `role="tree"`, the single tab stop and the arrow keys.

```tsx
<TreeRow
  depth={1}
  leading={<EntryChip size="sm" type="ssh" live flat title="Connected" />}
  live
  meta="10.0.20.4"
  aria-description="Connected, 10.0.20.4"
  selected={selected}
  tabIndex={selected ? 0 : -1}
>
  db-01
</TreeRow>
```

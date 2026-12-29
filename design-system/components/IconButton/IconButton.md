A button that is only a drawing, for headers, toolbars, rows and tabs.

## When to use it

- The drawing is well known: close, more, copy, show, add, lock.
- There is no room for words, or the same action repeats on every row.

## When not to

- The action needs words to be clear: `Button`.
- A setting that is on or off: `Switch`.
- A choice in a menu: `MenuItem`.

## Good to know

- `label` is required. It is the tooltip and the name a screen reader says. Add
  a shortcut in brackets: "Hide vaults (⌘B)".
- `size` is `md` (28px) for headers and toolbars, `sm` (24px) for rows.
- `tone` is `danger` for a delete, which turns red under the pointer, `primary`
  for the one main action of a surface, or `inherit` to take the color around it,
  at the same moment as the words beside it.
- `tone="secondary"` is the plain button's box, for an action that needs a shape
  without being a second blue one, such as Stop in the place of Send.
- `tone="favorite"` with the `starFilled` icon is a favorite. Off, it is `star`
  and no tone.
- `tone="success"` with the `check` icon is the moment after it worked, such as
  a copy. Keep the label, and go back to `copy` and no tone after a second or two.
- `pressed` makes it a switch: it stays filled and says so to screen readers.
- `disabledReason` replaces the tooltip while disabled, to say why.
- While its action runs, give it a `Spinner` as the icon, `disabled` and
  `aria-busy`. It then keeps its color.
- The ring of `primary` sits 1px outside, so keep 3px free around it.
- `className` places it. It never changes how it looks.

```tsx
<IconButton
  icon="trash"
  tone="danger"
  size="sm"
  label="Remove member"
  onClick={remove}
/>
```

# IconChip

One quiet 24px drawing in a plain 44px chip.

## When to use it

- At the head of a dialog or a page about one thing that is not an entry, such as a vault.

## When not to

- An entry or its session: `EntryChip`, which knows the drawing and the color of its type.
- A page with nothing on it: `EmptyState`, which brings this chip.
- In a row, a menu or a button: the bare 16px drawing.

## Good to know

- `icon` is the name of a drawing, such as "lock".
- Screen readers skip it. The words beside it name the thing.
- `className` places it (`mb-3`). It has one size and one color.

```tsx
<div className="flex items-center gap-3">
  <IconChip icon="lock" />
  <p className="text-heading font-medium text-ink">Acme Infrastructure</p>
</div>
```

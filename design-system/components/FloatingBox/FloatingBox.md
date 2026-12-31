# FloatingBox

The box of a menu or a message: its line, its corners, its shadow and its color. Nothing else.

## When to use it

- Something floats and `Popover` cannot place it: a menu that opens beside another menu, a button over a text that scrolls.

## When not to

- A panel that hangs on a button: `Popover`, which also handles Escape, the focus and the place.
- A message in the corner: `ToastCard`. A question: `Dialog`.
- Something that lies in the page and does not float: `Card`.

## Good to know

- It has no space inside. A `Menu` brings its own 4px.
- `className` places it. Give it `absolute` or `fixed` and an edge.
- It does not know when it covers a web page's native view. What can cover one asks `overlapsSessionArea`.

```tsx
<FloatingBox className="absolute bottom-3 left-3">
  <IconButton icon="arrowUp" label="Back to the top" onClick={toTop} />
</FloatingBox>
```

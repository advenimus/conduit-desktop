A turning mark for something that is happening now and will end by itself.

## When to use it

- Loading, opening, checking, saving.

## When not to

- A button that is busy: `Button` with `loading`, which brings its own.
- A session that is connecting: `StatusDot`.
- A task that says how far along it is: a progress bar.

## Good to know

- `size` is 16 by default, 12 beside small text, 24 alone in a pane.
- `text` shows words beside it. Say what is being waited for.
- `small` makes those words 12px, beside other small text. Without it they are as large as the text around them.
- `label` names a spinner that has no words, for screen readers.
- It takes the color of the text around it. A color class is the one thing `className` may change.
- With reduced motion it stands still, so use `text` where that matters.

```tsx
<Spinner small text="Looking for copies..." className="text-ink-muted" />
```

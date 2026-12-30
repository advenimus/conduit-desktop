One quiet line in a flow, with no box.

## When to use it

- Something that happened or holds right now, between other things: an event in a chat, a one-time tip, a trial note.

## When not to

- Something that needs action: `Callout`.
- A line under a field: `Hint`. A state at the end of a row: `StatusText`.

## Good to know

- `icon` is 16px and takes the color of the text. `tone` colors the drawing only.
- `emphasis="strong"` is for a note that asks something.
- `size="sm"` is a 24px line of 12px text, beside other small text.
- `action` is one quiet control at the end: a link button or a small `IconButton`.
- When the words wrap, the drawing and the action stay on the first line.
- When the words would get less than 10rem beside the action, it goes on a line under them, where the words
  start. Words that need less room than that keep it beside them.
- To keep a control in the corner at any width, such as a close button, put the words in
  `<span className="block contain-inline-size">`: they then ask for no room and wrap beside it.
- Words can be the `action` too, such as who answered. An action wider than the line wraps.
- A single `ghost` button takes `className="-mx-2"`, so its drawing and label line up with the words and the
  right edge while its box is not to be seen.
- Give each tone its own drawing, so tones differ by more than color.

```tsx
<InlineNote icon="bookmark" action={<Button variant="link" size="sm">Review</Button>}>
  Saved a memory
</InlineNote>
```

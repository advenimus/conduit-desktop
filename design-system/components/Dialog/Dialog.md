# Dialog

Stops everything for one question or one short form.

## When to use it

- Conduit cannot go on without an answer, or the answer cannot be undone.
- A form that belongs to one thing and takes under a minute: a new entry, a new name.

## When not to

- To say that something worked or failed: a message (`ToastCard`), or words next to the thing itself.
- For a few choices on a button: `Popover` with a `Menu`.
- From inside another dialog, unless it asks before something is lost. Then use `layer="stacked"`.

## Good to know

- The title is the question, in the person's words: "Delete web-01?". The button repeats the verb: "Delete". Never "OK" or "Yes".
- The main button is last, on the right. Cancel is a plain button beside it. `mr-auto` puts a third one, such as "Back", on the left.
- `tone="warn"` and `tone="danger"` add a small mark before the title. Use them when the words alone could be missed. A plain delete needs only the red button.
- A name in the title wraps, also one of 80 letters without a space. Pass the words as they are. The mark and the Close button stay level with its first line.
- A `subtitle` that may be long goes in a `truncate` span with its tooltip. The title keeps its line and the subtitle gives way.
- Text in a dialog wraps so that its last line is not one lonely word. The screen adds no `text-pretty`. A `Textarea` and a `CodeBlock` fill each line as usual.
- `size` is 400, 520, 720 or 880 wide. Pick the smallest one that fits.
- It grows with its content to 85% of the window, and `short` stops at 60%, for a list to pick one thing from. Never a height in `style`.
- `onSubmit` puts everything in one form, so Return presses the main button.
- With `layout="custom"` the screen builds the panel from `DialogHeader`, `DialogBody` and `DialogFooter`. The footer stays last.
- A body too long for its room gets a line above and below it by itself, with 16px of space at each. The words then end at an edge.
- When a screen draws lines around the body all the time, give `DialogHeader`, `DialogBody` and `DialogFooter` the prop `divided`. The title then stands in the middle of its band, and body and buttons have 16px above and below. Never a padding or margin class.
- The body alone scrolls. Its scrollbar has its place in the right padding at all times, so the fields end where the last button ends, with and without one.
- It pops in and is gone at once when closed. It holds the keyboard inside and hides native web views while it is open.
- When it closes, the focus goes back to the button that opened it, or to the control beside that button when it is out of sight by then. Opened from a menu, that is the button of the menu. Closed together with the dialog under it, that is what opened the lower one.

```tsx
<Dialog
  open
  size="sm"
  title={`Delete ${entry.name}?`}
  onClose={onCancel}
  footer={
    <>
      <Button onClick={onCancel}>Cancel</Button>
      <Button variant="danger" onClick={onDelete}>Delete</Button>
    </>
  }
>
  <p>You can bring it back from Recently deleted.</p>
</Dialog>
```

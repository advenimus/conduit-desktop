# TrayCard

A quiet gray tray that holds a title, with a crisp sheet on top that holds the content. It is what people will know the app by, so use it with care.

## When to use it

- A titled group of rows: "Recently connected", "Agent activity".
- A thing that holds other things: a vault with its entries.
- One question that waits for the person. `ApprovalCard` is this, ready made.
- A thing that is closed for now, such as a locked vault. Leave out the children and only the tray is drawn.

## When not to

- Never a tray inside a tray. Inside the sheet, use rows, a heading or a hairline.
- Never around one item. A favorite is a plain card, an open session is a `SessionCard`.
- Never around a whole page, a form or a dialog. They are sheets already.
- A notice: `Callout`. A short line that opens to show more: `Disclosure`.

## Good to know

- `description` is a second line. The title then reads as a name, darker and heavier.
- `meta` is for quiet words on the right, `actions` for one to three small controls: `IconButton` or `Button`, both `size="sm"`.
- `inset` is the space in the sheet: `rows` for `ListRow` and `TreeRow`, `text` for words and fields, `none` for content that brings its own. With the first two, everything starts exactly under the title.
- `collapsible` makes the title a button. It starts open. Give `open` and `onOpenChange` to remember the choice.
- `tone="waiting"` is amber. Keep it for something that needs the person, and say so in words. Its title wraps, so a question is always read whole.
- The title is a third level heading, and it names the section for screen readers.
- When the title line needs more than this, build it from `Tray`, a head of your own and `TraySheet`. Keep the head 36 or 52px high.
- Words in the title line that say what to do or what comes next, not a fact, take `wrap` on `TrayHead`: in a narrow tray the second line wraps and the `meta` goes to a line of its own.
- A `Tray` with `tucked` lies under the box that comes next, such as the list of waiting messages under the message box. It holds no `TraySheet`: that box is the sheet. The box is `relative`, filled, at least 40px high and as wide as the tray.

```tsx
<TrayCard
  title="Acme Infrastructure"
  description="19 entries, 2 open"
  actions={<IconButton size="sm" icon="lock" label="Lock" onClick={lock} />}
  collapsible
>
  {rows}
</TrayCard>
```

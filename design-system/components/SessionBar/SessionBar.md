# Session bar

The one line over a session's screen.

## When to use it

- Over a terminal, a remote desktop or a web page, to say who has the session or how its command went, with the buttons for that.

## When not to

- A warning or an error with something to read: `Banner` or `Callout`.
- The title of a pane or a page: `PageHeader`.
- Controls of a web page, such as back and the address: those belong to the browser toolbar.

## Good to know

- It is always one line of the same height, `h-part-title`. A terminal under a bar that grew would lose a row. So nothing in it may wrap: give words `truncate` with `min-w-0`, and give buttons `size="sm"`.
- It measures itself. Inside it, `@lg:` and `iconWhenNarrow` follow the width of the bar, not of the window.
- What gives way first is the screen's call. Keep the name of the machine the longest.
- It takes everything a `div` takes, `data-cv-*` hooks too. `className` places it and never restyles it.

```tsx
<SessionBar>
  <StatusText spinner>Running</StatusText>
  <span className="flex-1" />
  <Button size="sm">Stop</Button>
</SessionBar>
```

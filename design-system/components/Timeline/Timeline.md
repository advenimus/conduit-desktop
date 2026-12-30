What happened, one thing after the other: a small ring for each, and a thin line that holds them together.

## When to use it

- A short log, newest first: what agents did, what changed in a vault.
- On the sheet of a `TrayCard`, with its `rows` space.

## When not to

- Things that have no order in time: `ListRow`.
- Steps a person still has to do. The rings say "done".
- A long log with columns to compare and filter, under heads of their own, such as the Activity page: rows with columns, in a `ListRow` of size `lg`. It is the row a `TimelineItem` is made of, so height, hover and focus are the same.

## Good to know

- `Timeline` is an ordered list, and `TimelineItem` is one 38px line in it.
- The children say what was done in plain words: "Ran a command". `subject` is what it was done to, and it stands out. In a narrow pane a long subject ends in dots and the words stay whole, unless they alone take more than half the line.
- `place` is for the vault's name when several are open. It gives way first when there is no room, and leaves when only a few letters would be left.
- `outcome` is a `StatusText`, only when it is not a success. A line that says "Done" six times says nothing.
- `time` is always whole, on the right.
- `onClick` makes the line a button. Without it the line stays still under the pointer.

```tsx
<Timeline>
  <TimelineItem subject="web-01" time="2m ago" onClick={show}>
    Ran a command
  </TimelineItem>
  <TimelineItem time="11m ago">Listed entries</TimelineItem>
</Timeline>
```

# Disclosure

One line that opens to show more. 30px high, no box at rest.

## When to use it

- Detail most people skip: what a command printed, past runs, articles that also apply.

## When not to

- A titled group that stays in view: `TrayCard`, which can open and close too.
- A folder in a tree: `TreeRow`.

## Good to know

- `label` is the line itself. `meta` sits at its right end: a time, a count or a `StatusText`.
- `summary` adds quiet lines under it that show open or closed.
- What opens lies in a gray well. Use `flush` for rows or a `CodeBlock`, which bring their own surface.
- `keepMounted` keeps the closed content in the page, so search can find it.
- Leave `open` out and the row keeps its own state.

```tsx
<Disclosure label="Runs" meta={<LastRun />} open={open} onOpenChange={setOpen}>
  <RunHistory />
</Disclosure>
```

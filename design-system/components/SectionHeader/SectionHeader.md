# Section header

The quiet title over a list or a group of settings.

## When to use it

- Over a group of rows that needs a name: "Recent connections", "Security".

## When not to

- A tray card with a short title or a name: `TrayCard`, which has its own head.
- The label of one field: `FormField`.

## Good to know

- `title` is in sentence case, never in capitals.
- `description` is one quiet line under it.
- `count` is how many things stand under it, quiet at the right. `countProps` take a hook for it.
- `actions` sit at the right of the title line, after the count: a small button.
- `spacing` is the room under it: `md`, `sm`, or `none` for rows that bring their own.
- `on="rows"` is for a header right over `ListRow`s: it starts and ends where they do. The space above it is a margin, `className="mt-3"`.
- `on="tray"` makes it the head of a tray card, between `Tray` and `TraySheet`. Take it when the description is a sentence: it wraps here, and `TrayHead` cuts it at one line. Give `titleId` and name the section with it.

```tsx
<SectionHeader
  title="Recent connections"
  description="From this device only"
/>
```

```tsx
<section aria-labelledby={id}>
  <Tray>
    <SectionHeader on="tray" titleId={id} title="Paired phones" description="These phones can answer your agent." />
    <TraySheet>{rows}</TraySheet>
  </Tray>
</section>
```

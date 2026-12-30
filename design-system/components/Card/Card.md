A sheet of its own around a few lines that belong together.

## When to use it

- A small set of facts to read as one: certificate details, the computer that holds a vault.

## When not to

- A group of rows with a title, or one question: `TrayCard`, which brings the title and the gray tray.
- A single item, a single setting or a page section: leave it on the page.
- Something to press: `ChoiceCard` or `SessionCard`.
- A warning or an error: `Callout`.

## Good to know

- It has 16px of space inside and takes a `div`'s props. `className` places it and spaces its content.
- `inset="rows"` has 4px, for `ListRow`s, or for a side pane where 16px would cut the words. `inset="none"` is for content that brings its own space. They are the insets of a `TraySheet`, for a sheet with no tray around it.
- Never put a card inside a card.

```tsx
<Card className="space-y-1">
  <p className="text-ink">This vault is open on Office iMac.</p>
</Card>
```

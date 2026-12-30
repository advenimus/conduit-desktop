# StatusDot

How a session is doing, as a small dot. `StatusText` is the same with a word.

## When to use it

- At the end of a row, on a tab, or on a card of an open session.
- `StatusText` where there is room for a word: "Connected", "Needs you", "Failed".

## When not to

- On an entry's square: `EntryChip` with `live` brings its own dot.
- An entry that is not connected. No dot says that already.
- A notice with something to do: `Callout`.

## Good to know

- Connected is green with a soft ring. Connecting is amber, and it alone moves. A dropped connection is a red circle with an x, so it differs by shape too.
- Give the dot a `title` unless a word stands beside it, since color never works alone.
- Every state takes the same 12px, so nothing shifts when it changes. The ring reaches 1px further out.

```tsx
<StatusDot state="connected" title="Connected" />
<StatusText tone="warning" icon="hand">Needs you</StatusText>
```

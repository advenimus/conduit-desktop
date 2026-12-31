A short word about a thing, or a count of things that wait.

## When to use it

- **neutral** names a kind or a role: "Windows", "Default", "Team".
- **info** points out a plan or a fact worth a glance: "Pro and Team".
- **success**, **warning** and **danger** say how something is doing: "Synced", "Expires soon", "Blocked".
- `CountBadge` is the number beside a tab or on a drawing. It turns amber only for what waits on the person.

## When not to

- Something to press: `Button`. A tag never answers the pointer.
- A state with a dot or a drawing in a row: `StatusText`, which has no box.
- A whole sentence: `InlineNote` or `Callout`.

## Good to know

- One or two words in sentence case. Long words wrap inside the tag and it grows. It is never wider than the line it stands on, so a tag a person typed needs no width from the screen.
- `icon` is a 12px drawing. Use it when the word alone could be read two ways.
- `CountBadge` takes `count`, and `max` to shorten a large one to "99+".
- `className` places the tag. It never changes how it looks.

```tsx
<Tag tone="warning" icon="wifiOff">
  Offline
</Tag>
<CountBadge tone="warning" count={waiting} max={99} />
```

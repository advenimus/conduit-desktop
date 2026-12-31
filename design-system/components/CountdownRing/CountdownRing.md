A small ring that empties while something short runs out.

## When to use it

- The seconds left of a one-time code, beside the code.

## When not to

- A task that says how far along it is, or an amount against its limit: `ProgressBar`.
- Waiting for something that ends by itself: `Spinner`.

## Good to know

- The screen counts. The ring draws `remaining` out of `period`, both in seconds.
- It turns red for the last 5 seconds.
- `showSeconds` puts "12s" beside it. Without it only a screen reader gets the
  number. Show it where there is room.
- `label` names what runs out, for screen readers, and is never shown. They read
  it when a person gets there, and do not call out every second.
- It is one size, 16px, and fits beside `text-body`.

```tsx
<CountdownRing label="Time left for this code" remaining={12} period={30} showSeconds />
```

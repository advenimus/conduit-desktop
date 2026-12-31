One line across the top of a page about the whole vault, the article or the connection.

## When to use it

- Something that holds for everything under it: you are offline, the vault is open elsewhere, changes wait for review.
- **info** and **lock** are quiet gray. **warn** is amber, for what needs the person.

## When not to

- About one section or a form: `Callout`.
- Something that just happened and will go away by itself: a toast.
- Two banners at once. Show the more urgent one.

## Good to know

- `actions` are small buttons. Mark at most one `primary`.
- `icon` replaces the drawing of the tone.
- `onDismiss` adds a small close button after the actions, for a notice the person may put away. Give `dismissLabel` if "Dismiss" is not enough. Never on something that must be solved first, like a lock.
- `status={false}` leaves out `role="status"`, for the offline banners.
- `align="center"` centers the drawing, words and buttons as one group.
- `inset="page"` is for a banner inside a page, under its head. The drawing and the last action then stand on the page's edges: 24px in, or 16px where the page is under 576px. The page's root needs `@container`, and the banner needs no padding of its own.
- Actions that leave the words too little room go on a line of their own. At the top of the window that is under 15rem, and they stay at the right edge. In a page it is under 10rem, and they start where the words start. A centered banner keeps one line.
- A long message wraps and the banner grows. It never ends in dots.

```tsx
<Banner tone="warn" actions={[{ label: "Review changes", onClick: review }]}>
  3 changes from your other computers need a look.
</Banner>
```

# ToastCard

One message in the window's corner: something happened, or something waits.

## When to use it

- The result of something the person did: "Username copied", "No password available".
- Something that happens while they look elsewhere: an update, a chat that needs them.

## When not to

- In a screen, do not draw it yourself: call the app's `toast`.
- Something that stays true while they read a page: `Banner` or `Callout`.
- A question that must be answered before going on: `Dialog`.

## Good to know

- `type` is `success`, `error`, `warning`, `waiting` or `info`. It picks the drawing and its color. `warning` is for trouble, a triangle. `waiting` is for a question to the person, the same amber hand as on an `ApprovalCard`.
- The `title` says what happened in a few words. `message` adds one or two sentences.
- `actions` are small buttons. At most one is `primary`: only the first of them is filled.
- A title ends after three lines and a message after five. The rest is in the tooltip, so a server's long answer never fills the corner.
- `progress` draws a `ProgressBar`, named after the title. `leftLabel` and `rightLabel` sit above it, on one line of about 48 letters. A left label that does not fit is cut, so leave out of the right one what matters least.
- `onClose` adds the Dismiss button. `toastId` lets the corner window take clicks on the card.
- It comes and goes by the classes the app gives it: `animate-toast-in`, `animate-toast-out`.

```tsx
<ToastCard
  type="warning"
  title="Sync paused"
  message="The vault folder is not reachable."
  actions={[{ id: "retry", label: "Retry", onClick: retry }]}
  onClose={dismiss}
/>
```

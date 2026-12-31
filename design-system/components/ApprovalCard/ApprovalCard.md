# ApprovalCard

One question that waits for the person. Nothing goes on until they answer.

## When to use it

- An agent wants to do something that needs an OK: run a command, change an entry, see a secret.

## When not to

- "Are you sure?" after the person pressed something: `Dialog`.
- Something that went wrong or is worth knowing: `Callout`.
- A question that was answered. It folds into one quiet line.

## Good to know

- `title` is the question: "Run a command?". `meta` is quiet words on the right.
- A server's name in the question goes in a `<span className="inline-block">`, with the question mark. Then "db-01?" is never split at its dash, and a name longer than the line still wraps.
- The sheet holds, in this order: words (`children`), `code`, `facts`, `reason`, `actions`, `error`. Each can be left out.
- `code` is shown whole. When it is long it scrolls in its own box; say so with `codeNote`. Show hidden characters as escapes before you pass it in.
- `actions` are small buttons with the suggested answer first. Only that one is filled. When no answer is suggested, none is.
- When a field takes the place of the answers, use buttons of the normal size, so they are as high as the field.
- `icon` is the hand. A question about a secret has the `lock`.
- `tone="danger"` turns the mark red, for a question that no setting switches off. Write it beside the answers too: "Always asks, in every approval mode".
- With `tabIndex={-1}` the app can give the card itself the keyboard, for example once the question before it was answered. It then has a focus ring. Do not give it to an answer: a held Enter would press it.
- Give the card an `aria-label`, such as "Approval request".

```tsx
<ApprovalCard
  aria-label="Approval request"
  title="Run a command?"
  meta="Waiting for your OK"
  code="systemctl restart nginx"
  facts={[{ label: "Asset", value: "web-01" }]}
  actions={answers}
/>
```

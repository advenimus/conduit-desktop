# TextLink

A few words inside a sentence that lead somewhere.

## When to use it

- The link stands among other words, as in "No account yet? Create account". The line under it tells it from them, also for a person who does not see the blue.
- With `href` for a page in the browser. With `onClick` for a place in Conduit.

## When not to

- An action on its own line or at the end of a row, such as "Clear filters": `Button` with `variant="link"`. Nothing around it can be mistaken for it.
- The thing most people came to do: a filled `Button`.

## Good to know

- It takes its size and weight from the text around it.
- With `href` it opens in the browser by itself. No `target` or `rel` is needed.
- The words say where it leads: "Mobile settings", not "here".
- Leave the space before and after it outside, or the line runs under it.

```tsx
<p className="text-body text-ink-muted">
  No account yet? <TextLink onClick={signUp}>Create account</TextLink>
</p>
```

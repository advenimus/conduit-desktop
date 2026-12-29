# RevealText

A line of text that can change in place: a chat's title, once Conduit has named it.

## When to use it

- A title Conduit writes by itself while the person is looking at it.

## When not to

- Any other change of words, such as a rename or a count. Write the text plainly.

## Good to know

- Set `reveal` when the new text was written automatically. The change plays once, when the text before it was not.
- The first text, a rename and reduced motion swap at once.
- It takes the size, weight and color of where it stands.
- For long titles, give it `block truncate`, or put `truncate` on the box around it.

```tsx
<RevealText text={chat.title} reveal={chat.autoTitled === true} />
```

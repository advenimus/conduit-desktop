# RequiredMark

The red asterisk after the label of a field that must be filled in.

## When to use it

- After your own label, when the field cannot sit in a `FormField`: a group of
  controls, or a label beside a button.

## When not to

- With a `FormField`: give it `required` and it draws the mark.
- To mark something wrong: `error` on the `FormField`.

## Good to know

- Screen readers skip it. Give the control `required` or `aria-required` too, so
  they hear it.
- It takes no props. It follows the label with a small gap.

```tsx
<FieldLabel htmlFor={id}>
  Gateway
  <RequiredMark />
</FieldLabel>
```

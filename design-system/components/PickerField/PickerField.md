# PickerField

Looks like a `Select`, and opens a list of your own or a file window.

## When to use it

- One answer from a list the system's pop-up cannot draw: a saved login with its chip, a model with its effort.
- A file to choose, such as an export to import: `opens="files"`.
- It stands among other fields, or in a settings row under a `Select`, and must look like them.

## When not to

- Plain answers in a short list: `Select`, which brings its own list and keys.
- Actions, not answers: a `Button` or an `IconButton` with a `Menu`.
- A quiet choice in a toolbar or a message box: a ghost `Button` with `iconEnd="chevronDown"`.

## Good to know

- It is a button. You open the list on `onClick`: a `Menu` in a `Popover`, or a dialog.
- With a menu, give `aria-haspopup="menu"` and `aria-expanded`, and hand the `Popover` its `ref`.
- `children` is the value and `placeholder` stands there while it is empty. That is also the button's name, unless a label or an `aria-label` names it.
- `chip` takes an `EntryChip size="sm"`. Nothing else: a plain drawing would stand too far left.
- `opens="files"` draws an open folder where the arrow would be, since the system's file window opens and not a list. Give it no `chip`: the name of the file starts where the words of the fields around it do.
- `width` is the same as on `Select`: `full` (the default), `sm`, `md` (a settings row), `lg` or `filter`.
- A value too long for the box ends in dots.
- `aria-invalid`, which a `FormField` with an `error` sets, turns the edge red.

```tsx
<PickerField
  ref={anchor}
  width="md"
  aria-label={`New Claude chats: ${model}`}
  aria-haspopup="menu"
  aria-expanded={open}
  onClick={() => setOpen(!open)}
>
  {model}
</PickerField>
```

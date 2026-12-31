# Popover

A small panel that hangs on the button that opened it. The page stays usable.

## When to use it

- A menu of actions on a button: put a `Menu` inside.
- A few choices or a very short form that belongs to one button: which vaults a chat can reach, a new secret.

## When not to

- A question that must be answered, or a form with several fields: `Dialog`.
- One line that explains a button: its `title`.
- A choice of one from a list inside a form: `Select`.

## Good to know

- `anchorRef` is the button. Focus goes back to it when the panel closes from the keyboard or from inside.
- `open` and `onClose` are yours. Escape and a press outside call `onClose`.
- Opened with the keyboard, it gives the focus to its first control. `initialFocusRef` names another one, which then takes it however the panel was opened.
- For Tab the panel comes right after its button. Past its last control, or from any item of a `Menu`, Tab closes it and goes on to what follows the button. The screen does nothing for that.
- `closeOnEscape={false}` keeps it open on Escape. The key still stops here and never closes a dialog under it. Only for a panel that always worked that way and has its own Close button: people expect Escape to close.
- Keep it on the page and switch `open`. Taken off the page while it is open, it neither fades out nor gives the focus back.
- `placement` is `bottom-start` (the default), `bottom-end` or `top-start`. It moves inside the window by itself.
- `padding={false}` is for a `Menu`, which brings its own 4px.
- `freeze` hides native web views while the panel covers one. Leave it at `auto`.
- It pops in from the button and fades out when closed.

```tsx
<Popover
  anchorRef={button}
  open={open}
  onClose={() => setOpen(false)}
  placement="bottom-end"
  padding={false}
>
  <Menu aria-label="Chat actions" onClose={() => setOpen(false)}>
    <MenuItem icon="pencil" onSelect={rename}>Rename</MenuItem>
  </Menu>
</Popover>
```

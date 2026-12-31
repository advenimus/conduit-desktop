# Tabs

Switches between views of the same thing.

## When to use it

- `underline` inside a page: Knowledge and Notes beside an entry. A line under the chosen tab.
- `panel` (the default) at the top of a pane or an editor: All chats and Needs you.

## When not to

- A setting with two or three answers: `SegmentedControl`.
- Things a person opened and can close: `SubTabs`.
- The pages of a dialog, down its left side: `NavList`.

## Good to know

- `items` take `value`, `label`, `icon` and `disabled`.
- With `idBase`, each tab points at the `TabPanel` that has the same `idBase` and `value`.
- Arrow keys, Home and End move and choose at once.
- `className` places the strip. A page adds its side padding there.

```tsx
<Tabs
  variant="underline"
  aria-label="About web-01"
  idBase={idBase}
  items={ITEMS}
  value={tab}
  onChange={setTab}
/>
<TabPanel idBase={idBase} value={tab}>{body}</TabPanel>
```

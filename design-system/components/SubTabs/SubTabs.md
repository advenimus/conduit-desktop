# Sub-tabs

The things a person has open inside one page, such as a chat's sessions.

## When to use it

- A list of open things that changes, where some can be closed.

## When not to

- A fixed set of views: `Tabs`.
- Sessions and pages across the whole window: that is the app's own tab strip.

## Good to know

- `SubTabList` needs a `label`. When the tabs do not fit, the row scrolls sideways, with the wheel too, and fades where it is cut. It shows no scrollbar, so the strip keeps its height.
- The chosen tab comes into view when it is chosen, and stays there while titles load, tabs come and go or the strip changes size. If the person has scrolled it away, only choosing another tab moves the row.
- With `onClose` the tab gets a close button and closes on a middle click. `closeLabel` is that button's name and its tooltip.
- `after` holds a `StatusDot` or a mark for unsaved changes. `title` shows a cut off name in full.
- The strip draws no line of its own. The screen puts one under it, and the chosen tab's line sits right above it.

```tsx
<SubTabList label="Sessions of this chat">
  <SubTab selected icon="message" label="Chat" onSelect={showChat} />
  <SubTab
    selected={false}
    icon="terminal"
    label="web-01"
    onSelect={showWeb}
    onClose={closeWeb}
    closeLabel="Close web-01"
  />
</SubTabList>
```

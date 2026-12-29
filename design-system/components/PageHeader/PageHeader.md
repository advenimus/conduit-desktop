# Page header

The title of a page, one line about it, and what can be done with it.

## When to use it

- At the top of a page: Home, a folder, an entry, a Settings page.

## When not to

- The title of a dialog: `DialogHeader`.
- The title over one group on a page: `SectionHeader`.

## Good to know

- `kind` is `page` unless the page is about one entry, then `entry`, a little smaller.
- `leading` is the large chip of what the page is about: `<EntryChip size="lg" />`, or `EntryTypeChip` where there is an entry. It is as tall as the title and the line under it. Without `meta` the title stands in its middle.
- `meta` is one quiet line: counts, a place, a time. In a narrow page it wraps, also inside a very long word.
- `actions` sit on the right, centered on the title. Keep one main button at most.
- An icon button that ends the actions, alone or as the last of a group, ends with its drawing on the page's edge. Pass it without a margin of its own.
- A long title is cut off. The actions keep their size. A title that can be cut needs a tooltip: `title={<span title={name}>{name}</span>}`.
- Under 420px of its own width, the actions go under the title, from the same left edge, and wrap when they need to. It measures itself, not the window, so it needs a parent that gives it a width.

```tsx
<PageHeader
  title="Acme Infrastructure"
  meta="19 entries and 4 folders"
  actions={<Button icon="settings">Customize</Button>}
/>

<PageHeader
  kind="entry"
  leading={<EntryChip type="ssh" size="lg" />}
  title={<span title="web-01">web-01</span>}
  meta="SSH"
  actions={<Button variant="primary">Open session</Button>}
/>
```

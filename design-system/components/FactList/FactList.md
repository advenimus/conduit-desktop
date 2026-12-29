# FactList

Quiet labels and their values: what a thing is, where it is, when it happened.

## When to use it

- Facts to read about one thing: an entry, an action, a server's key, what a question is about.

## When not to

- Something to change: `FormField`, or `SettingsRow` in Settings.
- Many things of one kind: `ListRow`.
- One fact under a title: the `meta` of `PageHeader`, or the `description` of a row.

## Good to know

- It holds `Fact`s. They may come from several components, also inside a fragment.
- `layout="beside"` is the default: all labels in one column, as wide as the longest, 40% at most. Label and value share a baseline.
- `layout="above"` puts each label over its value. Take it for a column under about 320px.
- `size="meta"` is for facts that support something bigger, such as the command in a question.
- `mono` only for what a person would type or paste: a host, a key, a fingerprint. Not for names, times or counts.
- A value that is only a number or an IP address has digits of one width. Names, addresses in words and dates keep their natural shape, so the hyphen in "Rivera-Montgomery" stays narrow.
- `actions` holds `IconButton size="sm"`. A long value wraps and the buttons stay on its first line.
- Values can be selected. Leave a fact out when it has no value, instead of showing a dash.
- `data-*` on a `Fact` goes to the box around the label and the value.

```tsx
<FactList layout="above">
  <Fact label="Host" mono actions={<IconButton size="sm" icon="copy" label="Copy host" onClick={copy} />}>
    10.0.10.11
  </Fact>
  <Fact label="Modified">2 days ago</Fact>
</FactList>
```

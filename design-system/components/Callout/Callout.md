A tinted notice about the section it sits in.

## When to use it

- Something the person should know or do before going on: an error under a form, a warning about what a setting does.
- **neutral** and **info** for facts, **success** for a finished check, **warning** for a risk, **danger** for what failed.
- `wide` at the top of a page, such as "Needs attention" on Home: one notice for each thing that needs the person.
- `plain` for one line inside a list or a form, with no box.

## When not to

- A line across a whole page about the vault or the connection: `Banner`.
- A quiet remark that needs no answer: `InlineNote` or `Hint`.
- A question that must be answered before anything else: `Dialog`. An agent asking permission: `ApprovalCard`.
- Do not stack callouts. One thing on a page may be loud. Only `wide` ones may form a short list, 8px apart.

## Good to know

- `title` is a short line without a period. The children are one or two sentences.
- `actions` are `Button size="sm"`. They wrap in a narrow pane.
- `wide` puts the actions on the right, level with the words, or under them when the pane is narrow. `details` opens a sheet under the notice, for the few rows it is about.
- `size="sm"` uses 12px text for side panes, and stands its actions a little closer together.
- `icon` replaces the drawing of the tone. `icon={null}` leaves it out.
- `onDismiss` adds a small close button. Give `dismissLabel` if "Dismiss" is not enough.
- A **danger** callout puts its words in the element the app reads errors from.

```tsx
<Callout tone="warning" title="Items already exist" size="sm">
  12 entries in the file match entries in this vault.
</Callout>
```

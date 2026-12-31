# ChoiceCard

One of a few answers, each on its own card with room for a small picture.

## When to use it

- A choice that is easier to see than to read: a color scheme, an icon set.

## When not to

- Plain words are enough: `Radio` or `SegmentedControl`.
- Cards that open something: `Card` with a button, or `ListRow`.

## Good to know

- `ChoiceGroup` holds `value`, `onChange` and `columns` (2, 3 or 4).
- A card takes `value`, `label`, `description` and a picture as `children`.
- The cards line up with a label above them. Set the width on a box around
  the group, not on the group itself.
- The chosen card has a stronger line and a check mark, never the accent color.

```tsx
<ChoiceGroup aria-label="Color scheme" value={scheme} onChange={setScheme}>
  <ChoiceCard value="modern" label="Conduit">
    <SchemePreview />
  </ChoiceCard>
</ChoiceGroup>
```

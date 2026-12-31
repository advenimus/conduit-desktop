# Radio

One of a few answers, all of them written out under each other.

## When to use it

- Two to five answers that each need a full line of words.
- The person should see every choice before picking.

## When not to

- Two to four answers of one or two words that change the view: `SegmentedControl`.
- A long list: `Select`.
- A choice that a picture explains: `ChoiceCard`.

## Good to know

- `RadioGroup` holds `value` and `onChange`, and needs a name for screen readers.
- The arrow keys move and choose, as in any browser.
- `disabled` works on the whole group or on one answer.
- A long answer wraps so that its last line is not one lonely word.

```tsx
<RadioGroup aria-label="Gateway login" value={login} onChange={setLogin}>
  <Radio value="typed">Type a login</Radio>
  <Radio value="saved">Use a saved credential</Radio>
</RadioGroup>
```

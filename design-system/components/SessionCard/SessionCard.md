# SessionCard

An open session as a card: what it shows right now, its name, and who is using it.

## When to use it

- "Open now" on Home: up to four cards, two in a row.
- A session inside a chat, with `layout="panel"`: the words stand over the picture, and "Take over" beside them in plain sight.

## When not to

- A list of sessions in a side pane: `ListRow` with a `StatusDot`.
- An entry that is not open: `EntryCard`.

## Good to know

- As a tile, the default, the whole card is one button. As a panel only the picture is, so give it an `aria-label` and a `title`. The button takes everything a button takes, and `className` places the card.
- `actions` holds one or two `IconButton size="sm"`. They lie beside the button, not in it, so each is its own stop for the keyboard. They cover the end of the words, never the status, and never change the card's size. A click beside them still shows the session.
- `children` is the picture. The screen draws it and decides when to refresh it; stop when the card is out of view. It fills a box 132px high.
- The picture cuts off what does not fit, never scrolls and takes no clicks. Screen readers skip it, so everything that matters is in `name` and `description`.
- The picture ends where the box ends. Text needs its own care: keep a terminal's newest line whole at the bottom, and let the oldest fade out at the top.
- `description` is one line: "Opened by you", "A chat is driving". Add the vault's name when several are open. It is words, so its digits are not lined up.
- `control` is only for a panel: one small button that is always in sight. A panel without a picture is only its words, for a session that is closed.
- `status` stands right of the words, before a panel's control. It is a green dot unless you give another, such as the amber dot while it reconnects. Give `null` for a session that is closed.
- The focus ring sits outside. Keep 3px free around the card.

```tsx
<SessionCard
  name="web-01"
  description="Opened by you"
  chip={<EntryChip type="ssh" />}
  onClick={show}
>
  <SessionPicture sessionId={id} />
</SessionCard>
```

```tsx
<SessionCard
  layout="panel"
  name="db-01"
  description="Agent is using it"
  chip={<EntryChip type="ssh" />}
  control={<Button size="sm" icon="keyboard" onClick={takeOver}>Take over</Button>}
  aria-label="Show session"
  title="Show session"
  onClick={show}
>
  <SessionPicture sessionId={id} />
</SessionCard>
```

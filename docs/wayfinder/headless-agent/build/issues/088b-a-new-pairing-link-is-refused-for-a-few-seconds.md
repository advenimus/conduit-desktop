# 088b: A new pairing link is refused for a few seconds

**What to build:** A computer that starts pairing within a few seconds of any earlier relay lookup by the same account (a second computer, or a pairing right after another) gets `404` (`link-refused`, reason `link`) on its new pending link, and the pairing dialog shows "Couldn't reach Conduit". Found by the iOS agent and proven from the relay log. Root cause: `relay/src/access-cache.ts` answered an unknown link id from the user's kept link list whenever that list was under `RELAY_ACCESS_MISS_REFRESH_MS` (5 s) old, so a link created after that list was asked for was refused. Fix in the relay cache: an unknown link id is refused only on an answer asked after the upgrade arrived; a call already out when it arrived is never taken as proof. Fresh asks about unknown ids come from a per-user budget (`RELAY_ACCESS_MISS_BURST`, default 3, then one per `RELAY_ACCESS_MISS_REFRESH_MS`); lookups waiting together share one fresh ask; past the budget the upgrade gets `503` with `Retry-After`, which clients already wait out, never a `404` from a stale list. The global backend call cap (`RELAY_APPWRITE_CONCURRENCY` and queue) is unchanged.

Chosen over the other two options: telling the relay to drop the cache from `pairing_start`'s caller needs a client change on every host (older desktops stay broken) and puts a relay cache rule on the client; comparing the kept list's age with the link's creation needs a creation time the relay never sees. The steady per-user rate of fresh asks for unknown ids is the same as before (one per 5 s); the burst adds at most two more calls per user, which an upgrade's own `GET /account` already outweighs.

**Blocked by:** 088 (Relay service), 091 (Removing a phone cuts it at once)

**Status:** done on `build/088b-new-link-refused`

**Phase:** Phone

**Type:** AFK

- [x] Relay unit tests (red first): a link paired after the kept answer is found at once; a call out before the lookup is never proof; lookups waiting together share one fresh ask; per-user burst then one per interval, busy past it.
- [x] Relay server tests (`relay-new-links.test.ts`, red first): a second computer paired just after the first opens; three pairings in a row open; an unknown link still gets `404` after a fresh ask; a flood of unknown ids costs the burst only and then gets `503` with `Retry-After`.
- [x] Live suite `pairing`, scenario `pair-two-computers-at-once` (red before the fix with the same relay log line, green after).
- [x] Mutation run on `relay/src/access-cache.ts` at 80 percent or more; survivors noted in `docs/MUTATION_TESTING.md`.
- [x] `docs/RELAY.md` updated (rule and the new setting).

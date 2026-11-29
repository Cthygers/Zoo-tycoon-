# Zoo visits (seeing other players' zoos)

Players can look around each other's zoos, **only if the owner switches it on**.

## For players

- Open **Versus → Visit friends' zoos**. At the top is the switch **"Let friends visit my zoo"**. It is **off** by default, for every player separately.
- Below it is the list of zoos you may visit:
  - **Family**: the other players on the same account (same phone sign-in) who switched sharing on.
  - **Versus**: players you have played a Versus match with (active or finished) who switched sharing on.
- There is no public list and no search. A stranger can never find your zoo.
- In a Versus match lobby there is also **"See {name}'s zoo"**: it shows the opponent's *match* zoo as it is right now (updated about every 12 game hours and at the end), if they share.
- A visit is **look only**: build menus, the drawer, toolbar and confirm boxes are hidden, nothing is saved, and **Leave** (or Back) returns to the menu.

## What the other player sees

Only the zoo itself, the player name and the avatar. Never an email, account id, profile id, device name or the backup history.

## How it works

| Piece | Where |
|---|---|
| Switch + share handle | `profiles.share_zoo`, `profiles.share_id` (migration `0003_sharing.sql`) |
| Opponent's live match zoo | `match_seats.peek_save`, `peek_at` |
| Server routes | `server/src/routes/visits.ts`, queries in `server/src/db/visits.ts` |
| Client API | `src/net/visits.ts` (`cloud.visits`) |
| Screen | `src/ui/visits/` (list + switch, read-only visit extension) |
| Boot into a visit | `src/main.ts` (`kind: 'visit'`, uses the showcase path, never saves) |
| Match zoo upload | `src/versus/controller.ts` (`shareMatchZoo`, every 12 game hours + at the end) |

Routes (all need a session; the profile must belong to the caller):

- `GET /v1/profiles/:pid/sharing` → `{ sharing }`
- `PUT /v1/profiles/:pid/sharing` `{ sharing: boolean }`. Turning on makes a fresh random handle (`shareId`); turning off deletes the handle (old links die) and the stored match peeks.
- `GET /v1/profiles/:pid/zoos` → zoos this player may visit (family + Versus opponents who share).
- `GET /v1/profiles/:pid/zoos/:shareId` → that zoo's newest cloud save (gzip+base64), only if it is still in the list above.
- `PUT /v1/versus/matches/:id/zoo` `{ profileId, encoding, data, sha256 }` → stored only if the owner shares; while the match is active or up to 15 min after it ends.
- `GET /v1/versus/matches/:id/zoo?profileId=` → the opponent's match zoo, if they share.

Limits: sharing switch 20/h per account, opening zoos 30/h per account, match-zoo upload 4/min per match seat. Match peeks are deleted 30 days after the match ends, when a player is removed, or when sharing is turned off.

## Kid safety

- Off by default; nothing is visible until the player turns it on.
- Only family and real Versus opponents; no browsing, chat, likes or messages.
- Name + avatar only. Turning the switch off takes effect immediately.
- Read-only is enforced in the UI (the visited save is never uploaded). The server never accepts writes to someone else's zoo in any case — saves are always scoped to the caller's own profile.

## Tests

`server/test/visits.test.ts`, `tests/net-visits.test.ts`, `tests/visits-model.test.ts`, plus the live smoke test in `scripts/live/smoke.test.ts`.

# Main menu (#56)

**Why:** Alex wants `https://kreppen.skripnik.de/zombiesim/` to open a main menu instead of dropping everybody into
Survival. Survival gets an address of its own.

## What gets built

![The mockup Alex chose](2026-12-25-main-menu.jpg)

- **`/` is the menu**, a title screen: name of the game, below it the entries, bottom left "Playing as NAME". The whole
  background shows the mode the mouse or the keyboard focus is on, with one sentence about it; Survival at the start.
  Debug is smaller, has no sentence and leaves the background as it is.

  | Entry | Leads to | Sentence |
  |---|---|---|
  | Survival | `/survival` | Scavenge the towns, build a base, together with everybody online. |
  | Waves | `/llmzombie` | Hold the fortress on the hill against a horde that makes plans. |
  | Story | `/story` | Quiet Hours: a night shift in a bunker. Played alone. |
  | Debug | `/debug` | |

- **No profile yet:** the name prompt comes first, on the same title screen in place of the entries. A name that is taken
  or too short is said there. The menu only appears once the server has made the profile.
- **Survival is at `/survival`**, otherwise unchanged. Same world, same save.
- **One profile for Survival, Waves and Story: name and account.** That is so today. Belt, inventory and hunger stay with
  Survival, Waves keeps its fixed kit, the story its own things.
- **"Main menu" in the Settings panel** of all three modes leads back.

Not part of it: changing a name, sharing gear, a menu entry for `/longsim` (the tab bar of Debug leads there), other
changes to the modes.

## Approaches

| | trade-off |
|---|---|
| **The menu is a small page of its own** (chosen by Alex) | there at once, only text and three pictures; choosing a mode is a page change with the usual loading bar |
| A layer inside the game page | Survival starts sooner, but everybody waits for the models, and Waves and Story are other pages anyway |

Looks: title screen (chosen by Alex), three picture cards, a plain box like the name prompt of today.

## How

- `client/index.html` becomes the menu, today's page moves to `client/survival.html` (`rollupOptions.input`, address in
  `server/index.js`). The menu must not import three.js or `client/main.js`.
- `POST /profile` with `{ token, name }` calls `claim` of `server/accounts.js`, the same code the games use, and answers
  `{ name }` or `{ error }`. The token goes in the body, never in the address. Vite needs a proxy entry for it.
- The menu asks it on every load, not only for a new name: the server's name is the one that counts. When the server does
  not answer, somebody with a stored name gets the menu all the same; without one they are told to try again.
- Token and name stay under the keys they have (`zs_token`, `zs_name`), so everybody keeps their profile.

## Calls made while writing, not by Alex

- Whoever opens `/survival`, `/llmzombie` or `/story` directly without a profile gets the name prompt there, as today.
- Entries are real links, so Tab, Enter and the middle mouse button work; arrow keys move between them.
- The pictures are new ones, taken from the game without HUD, crosshair and markers: the town from above, the fortress on
  its hill, the camper in the bunker. WebP, at most 300 KB each.
- An unknown address leads to the menu, as it led to Survival before.
- The tab bar of the dev pages: "Survival" leads to `/survival`, "Horde" is now called "Waves", as in the menu.
- The menu has the 🐞 button like every page (`menu`).

## How to tell it works

- A fresh browser on `/`: name prompt, then the menu. A name somebody else has is refused there.
- All four entries lead where the table says, and none of the three modes asks for a name again.
- Somebody who played before sees the menu with their name at once, and finds their gear and explored map in Survival.
- Settings, "Main menu" leads back from all three.

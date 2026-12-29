# Game settings page and a password for the debug pages (#84)

## Why

Alex wants one place in debug for everything that decides what visitors of the website get. Until now
anybody could open the debug pages from the main menu and change the music, the models and the LLM
settings for everybody, or stop the run of `/longsim`.

Not a goal: closing a mode. Not a goal either: real security. The repo is public and "romero" is in it.
The password keeps out visitors, not somebody who reads the code.

## Approaches

1. **The server holds the pages back (Alex's choice).** Without the cookie a locked address answers with
   the password page. One check in one place, new debug pages are covered by the list. In dev vite serves
   the pages, so there only requests and connections are locked and the tab bar has a "Log in" link.
2. The tab bar puts a password box over the loaded page. The same in dev and on prod, but every page
   starts loading behind it, and seven pages would have to wait for the login before they connect.
3. A password in Traefik: the browser's own window with a user name, and not the cookie Alex asked for.

## Decided by Alex

- A mode that is switched off is **hidden**: gone from the main menu. Its address still works, for everybody.
- The Debug entry leaves the main menu; the debug pages are reached by address.
- The password is `romero`, remembered in a cookie.
- One settings page for the shown modes and the menu music, every click saved at once.

## The lock

| | |
|---|---|
| Locked pages | `/settings` (new), `/debug`, `/pathdebug`, `/survivors`, `/battle`, `/longsim`, `/llm`, also as `<name>.html` |
| Open pages | main menu, the three modes, `/bugs`, `/credits` |
| Locked requests | everything under `/llm-config` and `/longsim-data`, `POST /music-config`, `POST /asset-config`, `/game-settings` |
| Locked connections | the modes `pathdebug`, `survivors`, `battle`, `longsim` |
| Stays open | `GET /asset-config` and `GET /music-config` (game and menu need them), everything about bug reports |

- `POST /debug-login { password }` sets the cookie `zs_debug`; `GET /debug-login` says whether one is logged in.
- The cookie is `HttpOnly`, `SameSite=Lax`, `Secure` over https, lasts 400 days (the most browsers allow), and
  holds a hash, not the password. Its path is the `X-Forwarded-Prefix` of Traefik (`/zombiesim`), because other
  services share the host; without that header `/`.
- The password page comes at the address that was asked for, with `no-store`. After the right password the page
  loads again and is the one that was wanted. After a wrong one it says so.
- Requests without the cookie get 401, connections `AUTH_ERROR` with the reason `locked`, before a profile is claimed.
- Anybody not logged in sees only Bugs, Credits, Main menu and, in dev, "Log in" in the tab bar of `/bugs` and
  `/credits`. Links from the credits into the asset viewer are only there when logged in.

## The settings page

`/settings`, first tab of the tab bar, in the look of the music page:

```
⚙ Game settings
  Main menu shows     [x] Survival  [x] Waves  [ ] Story
  Menu music          (•) Left Unsaid  ▶   ( ) …   ( ) random   ( ) none
```

- `/music` goes away as a page; the address leads to `/settings`.
- The hidden modes are kept in `data/gameSettings.json` as `{ "hidden": ["story"] }`. What is hidden is kept, not
  what is shown, so a mode added later is visible. A missing or broken file hides nothing. The music keeps its file.
- The game buttons on the right of the tab bar always lead to all three modes.

## The main menu

- The answer to `POST /profile` carries `modes`, the ones to show. The menu waits for that answer already, so there
  is no further request, and no entry appears and vanishes again. Entries and backgrounds are built once it is there.
- When the server does not answer, all three are shown, as today.
- All three hidden: "Nothing to play right now." in place of the entries.

## How to tell it works

- Tests: which pages, requests and connections are locked; the cookie; hidden modes kept and read; a broken file; the
  profile's answer; a real server that answers a locked address with the password page and, with the cookie, the page.
- In the browser on the built server: `/debug` asks, a wrong password says so, "romero" opens it, a reload and a
  second debug page do not ask again. Hide Story: gone from the menu, `/story` still plays. Hide all three.
- `/bugs` and `/credits` open in a private window.

## Left to the builder

Names of files and functions, wording, and the look within that of the present dev pages.

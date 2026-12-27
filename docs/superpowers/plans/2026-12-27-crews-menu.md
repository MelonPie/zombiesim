# Crews and Their Menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Survival players found a crew, invite others who are online, and leaders kick and appoint leaders, all in one menu.

**Architecture:** `server/clans.js` holds all rules in a class that knows nothing of sockets: it gets usernames, who is online and the time. It hangs on the world (`world.clans`) and is saved with it. `server/index.js` passes messages in and sends each client its own view when that changed.

**Tech Stack:** Node, `node --test`, plain DOM

**Spec:** `docs/superpowers/specs/2026-12-27-crews-design.md`, "Card 1". Cards #76 (who owns bases and survivors) and #78 (thieves) are NOT part of this: a crew gives no rights yet.

## Global Constraints

- Survival only (`opts.clans`, set in `survivalWorld`). Horde, story and `/longsim` have neither key nor button.
- In the code it is `clan`, because "crew" means the AI survivors there. Players read "crew".
- One crew per player. Membership is bound to the username, compared without regard to case.
- Crew names: 24 characters, unique without regard to case, white space and control characters cleaned as in `renameBase`.
- An invitation lapses after 60 s. Invitations are not saved.
- The username always comes from the connection (`c.username`), never from the message. Every right is checked on the server.
- Names reach the page as text nodes only.
- Work on `main`, commits carry `(#77)`, never "fixes #77". Found no crew on prod, that is Alex's world.

## Review Focus

- The same player in two tabs: once in the list, both tabs show the same (Task 2).
- Two people accept, kick or leave in the same moment, or somebody accepts after the crew is gone or after founding one: one crew at most, never a crew without a leader (Task 1).
- Messages with a missing name, a number, an object, `__proto__`, or 10,000 characters: refused, the server goes on (Task 1, Task 2).
- The map is started over while the menu or an invitation is open: no crew, no invitation, no error (Task 2, Task 3).
- Typing `Peb m` as a name: no game key reacts, no movement key stays down (Task 3).

---

### Task 1: The rules

**Files:** Create `server/clans.js`, `test/clans.test.js`. Modify `server/World.js` (constructor, `snapshot`, `applySnapshot`), `server/startOver.js` (`survivalWorld`)

**Interfaces:** Produces
- `CLAN = { NAME: 24, INVITE: 60, AGAIN: 60 }` (s)
- `class Clans { constructor(saved?) }`, on `world.clans`, `null` without `opts.clans`. Every action returns `null` when done, else the sentence for the player. `now` in seconds, `online` an array of usernames:
  - `found(who, name)`, `rename(who, name)`, `invite(who, whom, online, now)`, `accept(who, clanId, now)`, `decline(who, clanId, now)`, `makeLeader(who, whom)`, `stepDown(who)`, `kick(who, whom)`, `leave(who)`
  - `of(username) -> clan | null`, `clan = { id, name, members: [{ name, leader, since }] }`
  - `view(username, online, now) -> { clan: { id, name, members: [{ name, leader, online }] } | null, invites: [{ id, name, from }], others: [username] }`: leaders first, then by `since`; `others` are online, without a crew, not oneself
  - `news(username) -> string[]`, told once: what happened to somebody who was not there
  - `save() -> { clans, news }`

- [ ] **Step 1: Tests**, with the sentences as given:
  - `founding`: founder is leader; `'  Mill   Lane '` is `Mill Lane`; `''`, `5`, `null`, `{}`: `A crew needs a name.`; `mill lane` a second time: `There is a crew of that name already.`; whoever has one: `You are in a crew already.`; 500 characters are cut to 24.
  - `inviting`: any member may; accepting makes a member, no leader; offline: `Tom is not here.`; in a crew: `Tom is in a crew already.`; oneself or without a crew: refused. After 61 s accept says `That invitation is no longer open.` The same person cannot be asked again by the same crew while one is open, nor within 60 s of declining: `Tom was asked already.`
  - `invitations of two crews`: accepting one drops the other. Void once the one who sent it is no longer a member.
  - `leaders`: only they kick, rename and appoint: `Only a leader can do that.`; a leader is not kicked: `Tom is a leader.`; two leaders, one steps down; the only one cannot: `Make somebody else leader first.`
  - `leaving`: the only leader leaves, the member with the lowest `since` leads; the last member leaves, the crew is gone and its name free.
  - `kicked while away`: `news` has `You are no longer in Mill Lane.` once, also after `new Clans(JSON.parse(JSON.stringify(c.save())))`.
  - `never without a leader`: 2000 random actions of 6 players from a fixed seed: every crew has a member and a leader, nobody is in two, no two names alike.
  - `saved with the world`: through `snapshot` and `applySnapshot`; a save without `clans` gives none; a world without `opts.clans` saves nothing of it.
- [ ] **Step 2:** `node --test test/clans.test.js`: fails, module missing.
- [ ] **Step 3: Build it.** `since` is a counter, not the clock. Look people up by lower case in a `Map`, not an object.
- [ ] **Step 4:** Run: green. Commit `Crews: founding, inviting, leaders and leaving (#77)`.

### Task 2: Over the wire

**Files:** Modify `shared/protocol.js`, `server/index.js` (message handler beside `C2S.CHAT`, `sendWelcome`, `tickRoom`), `client/net.js`. Create `test/clans.server.test.js`

**Interfaces:** Produces
- `C2S.CLAN = 'clan'`, `{ action, name?, id? }`, action one of `found rename invite accept decline leader stepDown kick leave`
- `S2C.CLAN = 'clan'`, `{ view }` and/or `{ failed }`, `{ news: [string] }`
- `net.clan(action, more = {})`; `WELCOME.clans: true` where `opts.clans`

- [ ] **Step 1: Test** with the real server, `start` and `player` as in `test/startOver.server.test.js`, three players on a port of its own (that file uses `20000 + pid % 20000`, use `40000 + pid % 20000`):
  - Ann founds, invites Bob, Bob's view has the invitation, he accepts, both views have two members; Cleo's `kick` of Bob answers `failed` and changes nothing; Ann kicks Bob, his view has `clan: null`.
  - a second connection of Ann: she is listed once and both get the same view.
  - `{ action: 'found', name: { a: 1 } }`, `{ action: '__proto__' }`, `{}`: no answer but `failed` or none, the server goes on.
  - Bob is kicked while away: `news` on joining. After a restart the crew is there.
  - started over: every view is empty.
- [ ] **Step 2:** It fails.
- [ ] **Step 3: Build it.** Look the action up in a fixed table. Per client compare the JSON of `view` with the last one sent: once a second, and at once after an action. `sendWelcome` forgets the last one. Accepting and founding are logged with `logAction`.
- [ ] **Step 4:** Run both server tests together (`node --test test/clans.server.test.js test/startOver.server.test.js`): green. Commit `Crews: every player hears of their own (#77)`.

### Task 3: The menu

**Files:** Create `client/ui/clanPanel.js`, `test/clanPanel.test.js`. Modify `client/main.js`, `client/survival.html`, `client/ui/styles.css`, `client/ui/chat.js`

**Interfaces:** Consumes S2C.CLAN. Produces `class ClanPanel { constructor({ me, act(action, more), onOpen(), onClose() }); set(view); failed(text); toggle(); close(); get open }`

- [ ] **Step 1: Tests**, stand-in for `document` as in `test/basePanel.test.js`:
  - without a crew: input and `Found a crew`, invitations as `Ann invites you to Mill Lane` with `Accept` and `Decline`.
  - in a crew: rows `Ann · leader · online`; `Make leader` and `Kick` only for a leader and only on ordinary members; `Leave crew`; `Step down` only where there is a second leader; under `Online, without a crew` each with `Invite`, or `Nobody else is here`.
  - `Leave crew` and `Kick` ask once more: the button turns into `Really?` for 3 s.
  - a name `<img src=x onerror=1>` is text; a view that arrives while a name is typed leaves the input alone; the same view again makes no new nodes; keys in the input are stopped as in `BasePanel`, Escape closes.
- [ ] **Step 2:** They fail.
- [ ] **Step 3: Build it**, in the style of `#basepanel`; the list scrolls above 8 rows.
- [ ] **Step 4: Into `main.js`.** Key `P` and a button `👥 Crew` beside Settings, both hidden until WELCOME has `clans`. `clanPanel.open` joins every place that has `basePanel.open` or `basePanel.close()`, and `#clanpanel` with its button the list in `mousedown`. A new invitation: toast `Ann invites you to Mill Lane (P)`, and the button is marked until it is answered or lapses. `failed` and `news` are toasts too. Add `P` wherever the page lists the keys.
- [ ] **Step 5:** In the start-over dialog (`chat.js`): `For everybody: what was built, dug and stored is gone, crews too. Players keep what they carry.`
- [ ] **Step 6:** `npm test`, then in the browser with two players on a world of your own (recipe in memory `zombiesim-client-verification`): the whole way from founding to leaving, pictures of the menu with and without a crew, a narrow window. `/llmzombie` and `/story` have neither key nor button.
- [ ] **Step 7:** Commit `Crews: the menu (#77)`.

### Task 4: Who built it, who recruited them

**Files:** Modify `server/World.js` (`handlePlace`, `snapshot`), `server/Survivor.js` (`makeHuman`), `server/Player.js` (`recruit`, `takeOver`, `leaveBody`), `server/index.js` or `server/stationed.js` (where saved survivors are made, #69 may have moved it). Test `test/clans.test.js`

**Interfaces:** Produces `by: username` on the record of a marker and on a survivor, saved, not sent to anybody. #76 reads it.

- [ ] **Step 1: Tests:** a marker built by Ann has `by: 'Ann'`, one built by a body without username none; recruited by Ann: `by: 'Ann'`; the body Ann leaves on logging out: `by: 'Ann'`; one that Bob takes over loses it, and is Bob's once he leaves it; all of it after a save and load; `netWorld()` and `netState()` do not carry it; structures and survivors of an old save have none.
- [ ] **Step 2:** They fail. Build it. `npm test` green. Commit `Bases and survivors remember who built and recruited them (#77)`.

### Task 5: Notes and deploy

- [ ] **Step 1:** In `CLAUDE.md` a paragraph "Crews of players": `clan` against `crew`, `server/clans.js` has all rules, `world.clans` is saved with the world and gone with it, the username comes from the connection, `by`.
- [ ] **Step 2:** `npm test`, commit, push, `scripts/deploy.sh`. On prod only look: the button is there, the menu opens. Found nothing.
- [ ] **Step 3:** Report on the issue with pictures of the menu, and say that a crew gives no rights before #76.

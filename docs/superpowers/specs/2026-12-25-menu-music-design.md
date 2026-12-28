# Music in the main menu: design (#62)

Agreed with Alex on 2026-12-25. Comes from bug report `w2224`.

## Why

Alex wants the title screen to feel like 28 Days / Weeks Later: slow, bleak, building up. Alex was offered five free
tracks and wants all of them in, with a debug page to listen to them and to choose the one the menu plays.

**Goals:** the chosen track plays in the menu for everybody; it can be changed without a deploy.
**Not part of it:** music while a mode loads or in a game, a volume slider, uploading tracks on the page.
**Would be a failure:** the menu appears later than today, or somebody who switched the music off hears it again.

## Approaches

1. **The server keeps the choice in `data/`, as `/debug` does with models.** Taken: it counts for all players and
   survives a deploy.
2. A choice per browser: Alex would only change their own menu.
3. A constant in the code: every change needs a deploy, and there is no page.

## The tracks (done, in the repo)

`client/public/music/<id>.mp3` and `credits.json`, the only list of tracks. All CC-BY 4.0, licences read on the pages of
the authors on 2026-12-25. 128 kbit/s, one fixed gain each to -21.4 LUFS. No `loudnorm`: it rides the gain
and flattens the build-up these were chosen for.

## The page `/music`

Tab "🎵 Music" in the debug bar.

```
 MENU MUSIC
 The main menu plays, for everybody:
 (•) Post Rock Trailer          Bogart VGM      3:12  [▶ ───────────]
 ( ) Left Unsaid (edit)         Soularflair     4:22  [▶ ───────────]
 ( ) What a Lovely Apocalypse   joeBaxterWebb   2:22  [▶ ───────────]
 ( ) Dust                       Tri-Tachyon     3:31  [▶ ───────────]
 ( ) Against Time               Shane Ivers     3:43  [▶ ───────────]
 ( ) A different one each visit
 ( ) No music
 Saved ✓
```

- A click on a choice saves at once. When that fails the page says so and shows the old choice again.
- Playing a track does not change the choice. One plays at a time, seeking works, nothing loads before ▶.
- Anybody can open the page and change the song, as with `/debug` and `/llm`. Alex knows and agreed.
- Before anybody chose: Post Rock Trailer.

## The menu

- The track fades in over 3 s and loops. Browsers may refuse sound before a click or key press; then it starts with the first.
- It is asked for after the menu is shown. No answer from the server: no music, no message.
- "♪ Music on" / "♪ Music off", top right, remembered per browser (`zs_menu_music`). Off: no track is loaded at all.
  Not there when "No music" is chosen.
- A click on the switch itself never starts the music first: it says "on", so it turns it off.
- It stops when a mode opens, and goes on when the browser's back button brings the page back.

## Credits

`/credits` and `CREDITS.md` name every track: title, author, licence, source, the author's wording, and what was changed.

## Left to the builder

Styles of page and switch, in keeping with `/llm` and the menu.

# Round 2: other tracks (2026-12-27)

Alex, after the review: everything works, but the tracks do not fit. Only Left Unsaid stays; 20 others come in that catch
two things: the supermarket scene of 28 Days Later ("A.M. 180" by Grandaddy: bright toy synth over fuzzy guitar) and the
main theme of 7 Days to Die (players say the old one was close to John Murphy's 28 Days Later theme: starts quietly, keeps
building).

**Approaches:** Alex picks from a listening page first, or all 20 go in and Alex listens on `/music`. Alex wants the second:
the titles alone say nothing.

**Done, in the repo:** the 20 mp3 files and their entries in `client/public/music/credits.json`, each with
`group`: `slow` (12) or `supermarket` (8). CC-BY or CC0, licences read on 2026-12-27. 128 kbit/s, one fixed gain
each to -21.8 LUFS. Nobody has listened to them yet; they were picked by genre and by measuring build-up, tempo and brightness.

**To build:**

1. Remove `post-rock-trailer`, `lovely-apocalypse`, `dust` and `against-time`: mp3 and entry. Left Unsaid gets `group: 'slow'`.
   21 tracks are left. Run `node scripts/credits.mjs`.
2. `DEFAULT` in `server/music.js` is `left-unsaid`. A saved choice that names a removed track already falls back to it.
3. `/music` shows the tracks under two headings, the two choices without a track below them:

```
 SLOW AND BUILDING
 (•) Left Unsaid (edit)              Soularflair   4:22  [▶ ───────]
 ( ) Shape of a Gun (Instrumental)   Nihilore      5:21  [▶ ───────]
 ...
 SUPERMARKET
 ( ) Enthusiast                      Tours         2:51  [▶ ───────]
 ...
 ( ) A different one each visit
 ( ) No music
```

4. `test/music.test.js` uses `dust` and `post-rock-trailer`: take tracks that exist. Every track has one of the two groups.
5. The notes on the menu music in `CLAUDE.md`: number of tracks, `group`.

**Stays as it is:** the switch in the menu, fading, looping, one choice for everybody, nothing loads before ▶.
**Would be a failure:** the menu loads more than the one track it plays.

# Round 3: two tracks, an honest switch (2026-12-28)

Alex, after the review: only Left Unsaid and Who Will Listen on a Dying Planet? stay. And on the first visit no music
played, only after switching it off and on again.

**Why it was silent (read in the code, not reproduced):** the browser refuses sound before the first press, and the switch
said "♪ Music on" all the same. A first click on the switch counted as "off", the second one started the music.

**Approaches:** A, the switch says that it waits, and a click on it starts the music. B, a title screen "Press any key" in
front of the menu: everybody hears music, but one more press per visit. Alex picked A.

**To build:**

1. Reproduce it first, in a fresh browser profile with the usual autoplay block (no flag that lifts it): load the menu, first
   click on the switch. If the first click elsewhere on the page stays silent as well, that is a second bug: find it.
2. The switch (`client/menu/music.js`, `client/menu/main.js`) has three states:
   - `♪ Click for music`: switched on, but the browser refused. The first press that counts, anywhere on the page, the switch
     included, starts the music. The switch must not turn it off in that state, nor write `zs_menu_music`.
   - `♪ Music on`: a click turns it off.
   - `♪ Music off`: a click turns it on.
   The label follows by itself when the music starts through a press elsewhere, and after the browser's back button.
   One click gives several events (`pointerup`, `click`): they must not start the music and turn it off again at once.
   This replaces "A click on the switch itself never starts the music first" of the first round.
3. Only `left-unsaid` and `who-will-listen` stay in `client/public/music/`: the other 19 mp3 files and entries go. Then
   `node scripts/credits.mjs`. A saved choice that names a removed track already falls back to Left Unsaid.
4. `/music` shows the two tracks without headings, the two other choices below them. `client/music/groups.js` and `group` in
   `credits.json` go.
5. `test/music.test.js`: other track names, no groups, tests for the three states (one for a first click on the switch).
6. The notes on the menu music in `CLAUDE.md`: number of tracks, no `group`, the three states.

**Stays as it is:** fading, looping, one choice for everybody, "A different one each visit" (the two take turns), "No music",
Left Unsaid as the default, only the track that plays is loaded, switched off none.
**Not wanted:** a title screen in front of the menu. Whoever clicks straight on a mode hears nothing, that is accepted.

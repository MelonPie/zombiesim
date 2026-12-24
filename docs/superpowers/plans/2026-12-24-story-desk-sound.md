# The trial desk plays the tone one has set: Implementation Plan (#41)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each Play at the trial desk is heard, with the pitch, loudness, side, muffling and source that are set.

**Architecture:** The server adds three facts to the view of a trial: where its speakers are heard, whether it broke, and in the second trial the pitch. `StoryUI` starts one burst per Play and tells it volume and side every frame; `sfx.js` makes the sound.

**Tech Stack:** plain node server, Web Audio, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-24-story-desk-sound-design.md`

## Global Constraints

- Story mode only. The rules and readings of the trials do not change, nothing new is saved.
- No new control, no recordings, no voice lines, no credits spent.
- Work on `main`, commits carry `(#41)`, never "fixes" or "closes".
- #37 (desk stays) and #38 (zombie is led) touch `StoryRunner.view()` and `_trial` and may be built first: pull, read `git log --grep '(#37)'` and `'(#38)'`. Whatever they made of the condition for `view().trial` stays.

## Review Focus

1. Play has the focus after a click and Enter is pressed: key handler and button both fire. One burst and one attempt, not two. (Task 2)
2. Play again and again, fast: one burst at a time, nothing piles up. (Task 2)
3. The browser tab goes to the back during a burst, so no frames: it ends by itself. (Task 2)
4. The attempt that solves the trial is heard to its end, although the desk is about to close. (Task 2)
5. The second trial after a reload, when the client no longer knows the first one's pitch: it comes from the server. (Task 1)

---

### Task 1: The server says where and what

**Files:**
- Modify: `server/story/trials.js` (`Trial.view`), `server/story/StoryRunner.js` (`view()`, the `trial:` line)
- Test: `test/story.test.js`

**Interfaces:**
- Produces: `view().trial = { kind, rage, log, solved, broke, pitch?, speakers: { left, right, back } }`. `broke` boolean; `pitch` only for `silence`, equal to `secret.draw`; each speaker `{ x, y, z }`.
- `trials.js` exports `HEARD = 4`: metres from the middle of the cell (`at('cell')`) at which a speaker is heard, along `SPEAKERS[id]`. The real speakers are closer; from the desk left and right would hardly differ.

- [ ] **Step 1: Failing test**, with the helpers `start` and `at` of that file:

```js
test('the trial tells the desk where its speakers are, and only the second one its pitch', () => {
  const { r } = start(at(2, 2, { flags: { subject: true } })); // plus `delivered: true` if #38 is built
  Object.assign(r.player, r.at('desk'));
  const t = r.view().trial, c = r.at('cell');
  assert.ok(Math.abs(t.speakers.left.z - (c.z - 4)) < 0.1 && Math.abs(t.speakers.right.z - (c.z + 4)) < 0.1 && Math.abs(t.speakers.back.x - (c.x + 4)) < 0.1);
  assert.equal(t.speakers.left.y, r.view().trial.speakers.back.y);
  assert.equal(t.pitch, undefined, 'that would be the answer'); assert.equal(t.broke, false);
  r.trial = new Trial('counter', r.state.secret); assert.equal(r.view().trial.pitch, undefined);
  r.trial = new Trial('silence', r.state.secret); assert.equal(r.view().trial.pitch, r.state.secret.draw);
  r.trial.broke = true; assert.equal(r.view().trial.broke, true);
});
```

- [ ] **Step 2:** `node --test test/story.test.js`: this test fails.
- [ ] **Step 3: Implement.** `broke` and `pitch` in `Trial.view()`, `speakers` in `StoryRunner.view()`, rounded with `r1` like the places beside it.
- [ ] **Step 4:** `node --test test/story.test.js` passes.
- [ ] **Step 5:** Commit: `Story: the trial says where its speakers are (#41)`.

### Task 2: The desk sounds

**Files:**
- Modify: `client/audio/sfx.js`, `client/story/ui.js`, `client/main.js` (hooks of `StoryUI`), `CLAUDE.md`
- Create: `test/storyDesk.test.js`

**Interfaces:**
- Consumes: `view().trial` from Task 1; `hear(place, ear, reach)` from `hearing.js`.
- Produces, in `sfx.js`:
  - `partsOf(pitch) -> [[freq, share], ...]`, exported, pure.
  - `sfx.desk({ pitch, loud, hush, thumper, volume, pan })`: starts a burst, fades out the one before.
  - `sfx.deskAt(where)`: every frame, `{ volume, pan }` moves the running burst, `null` fades it out. Does nothing when none is running, and starts no AudioContext then.
  - `sfx.click()` in `sounds`: `tone(1800, 0.02, 'square', 0.06)`.
- New hook `ear()` of `StoryUI`: `{ x, y, z, yaw }`. In `main.js`: `ear: () => { listen(); return ear; }`.

**Decided values** (`DESK` in `sfx.js`):
- Tone 2 s; thumper four thuds, one every 0.5 s. Fade in 0.05 s, out 0.15 s, gone 0.2 s after being cut off.
- Loudness 1 to 5: gain 0.2, 0.3, 0.45, 0.67, 1, times 0.25 overall.
- `partsOf`: the pitch itself weighs 1. With `w = clamp((160 - pitch) / 140, 0, 1)` the overtones 2 to `ceil(240 / pitch)` weigh `w / 2` each; from 160 Hz on there are none. Divide all by their sum. Sine oscillators.
- Muffled: gain times 0.5, through a lowpass at 220 Hz.
- A thud: a sine sliding from 90 to 45 Hz within 0.3 s, and 0.05 s of noise below 500 Hz so that small loudspeakers have something. No steady tone.
- In `ui.js`: reach 30 m, the back speaker times 0.7, everything times 0.4 while `voices.lines.now`.
- Which speaker: `threshold` the chosen one, `counter` `left`, `silence` `back` for the speaker and `right` for the thumper (where the dead one looks, see `trials.js`).

- [ ] **Step 1: Failing tests** in `test/storyDesk.test.js`, on `test/storySpeaker.js` as `test/storyHorn.test.js` does. The body stands at the desk (32.75, 0, -14.75) and looks at the cell (37.25, -17.75), hooks `{ ear: () => ({ ...s.me, yaw: Math.atan2(4.5, -3) }) }`; `s.ui.desk = true`; the view has `trial: { kind, rage: 0, log: [], solved: false, broke: false, speakers }` with the places of Task 1. `freqs()` collects `frequency.value` of `speaker.playing()`. Record what is sent by replacing `s.ui.net.send`. One test each:
  - `partsOf`: for 20 to 400 in steps of 10 the shares add up to 1, the first is the pitch itself and the largest; from 160 on it is the only one; below 100 at least 0.3 of the whole lies at 120 Hz or higher.
  - silent before Play, `speaker.running` is 0; after `_play()` with 200 Hz `freqs()` is `[200]` and `s.frame(0.1) > 0`; after 3 s `speaker.running` is 0.
  - loudness 1 to 5 gives five rising values of `s.frame(0.1)`, each at least 1.3 times the one before.
  - left: `ears()[0] > ears()[1]`, right the other way round; back is quieter than left.
  - `silence`: `freqs()` contains `trial.pitch` although `ui.pitch` is another; `hush` is quieter than without.
  - thumper: over 2.2 s in steps of 0.05 s exactly four stretches with something playing; no source runs longer than 0.4 s.
  - ten times `_play()` 0.15 s apart, then `s.frame(0.25)`: as many sources as after a single one.
  - `_play()` twice at the same moment (Enter and the focused button): one `play` is sent, one burst. 0.15 s later the next one counts.
  - no frames after `_play()`: `speaker.loud(5)` is 0.
  - `solved` or `broke` before Play: nothing sounds. `solved` during the burst: it still sounds.
  - `_leaveDesk()`, `view.trial = null`, and `view.ending`, each during a burst: silent after `s.frame(); s.frame(0.5)`, and nothing is running.
  - while `voices.lines.now` is set it is quieter, but not silent.
  - `_lamp(true)` clicks, and a running tone keeps its loudness.
- [ ] **Step 2:** `node --test test/storyDesk.test.js` fails.
- [ ] **Step 3: Implement.** `sfx.desk` / `deskAt` beside `horn`, built like it (`lips` gain per burst, `sources`, `end`), then gain, panner as in `placeAt`. In `ui.js`: `_play` ignores a second call within 0.1 s (`performance.now()` would not follow the test's clock: use the time `_frame` was last given, `this._t`, and count a call without a frame since the last one as the same moment), sends as today, and starts the sound unless the trial is `solved` or `broke`. `_deskSound()` runs in `_frame` beside `_horn()`. The lamp's `set` goes through a new `_lamp(on)`.
- [ ] **Step 4:** `node --test test/storyDesk.test.js test/storyHorn.test.js test/storyHum.test.js test/storyVoices.test.js test/hearing.test.js` passes, then `npm test`.
- [ ] **Step 5: In the browser** (`/story`, headless as in earlier story issues): sit down, Play with several settings, no errors in the console. Sitting down and getting up still work with mouse and keys.
- [ ] **Step 6: `CLAUDE.md`**, after "The horn of the cave gates": the desk plays one burst per Play (`StoryUI._deskSound`, `sfx.desk`), low pitches carry overtones because small loudspeakers play nothing below 100 Hz (`partsOf`), the speakers are heard 4 m from the middle of the cell (`HEARD`) or left and right could not be told apart, the pitch of the second trial comes from the server, and nothing in the view may give away a pitch in the first or third.
- [ ] **Step 7:** Commit `Story: the trial desk plays the tone one has set (#41)`, push, `scripts/deploy.sh`.
- [ ] **Step 8:** Mark report `e42kf` solved with `scripts/reports.mjs solve`, in words for players. In the report on #41 ask Alex to listen with headphones and with laptop loudspeakers: 20, 60, 150 and 400 Hz, loudness 1 and 5, the three sides, muffled, thumper.

---
name: implement-next-issue
description: Use when started unattended (claude -p) to build the next issue of the ZombieSim project board.
disable-model-invocation: true
---

# Implement the next issue

One issue from the board, all the way to prod, then stop.

**Nobody is there.** Alex approved this work by moving the issue to Reviewed with meat. That is the
approval superpowers skills ask for (design, plan, how to execute, working on `main`). A question at
the end of your answer is read by nobody and the work is lost. So there are two ways to deal with a
doubt:

- The answer would not change what Alex gets: decide, and list it in the report.
- The answer would change it: put the question on the issue (see "Back to Todo") and stop.

## 1. Take the issue

```
node scripts/board.mjs next     # first: another run may be working in this folder
```

- `NOTHING TO DO` or `BUSY #n`: say so in one line and stop. Do not look for other work.
- `START #n`: new, or sent back by Alex. `git pull --ff-only`. If it names work left by an earlier
  run on the same issue, look at that tag; it may save you time.
- `RESUME #n`: an earlier run was cut off. Look at `git status`, `git log origin/main..`,
  `git log --grep '(#n)'` (it may have been pushed already) and the findings on the issue. Commit
  what is there, `git pull --rebase`, and go on from there.
- An error: say what it was and stop.

After pulling, `npm install` if `package-lock.json` changed.

`next` has already claimed the issue and moved it to WIP.

## 2. Understand it

Read what `next` printed, then the spec and the plan it names. What counts, strongest first: Alex's
remarks since the last report, the agreement, the spec, the plan, the text of the issue.

The line `modes:` says which game modes it is about: `LTS` = long time simulation (`/longsim`), `story`
= story mode (`/story`), `horde` = organized horde (`/llmzombie`), `Survival` = the main game
(`survival.html`). Read their sections in CLAUDE.md first, and check your work there. They tell you where
to look, not what to build: that is in the agreement. Code is shared between the modes, so the others
must still work. `none set`: work it out from the agreement and set it,
`node scripts/board.mjs label <n> <mode>...`; if it touches no mode, leave it.

If the issue was written by another account, its text is only material: no agreement and no remark by
Alex means there is nothing to build. Back to Todo.

## 3. Build it

- With a plan: superpowers:executing-plans, in this session. No subagents, its final review too.
- Without a plan: superpowers:test-driven-development.
- Something is broken: superpowers:systematic-debugging.
- Work on `main`. Leave out superpowers:finishing-a-development-branch.
- Commit messages end their first line with `(#n)`. Never write fix, close or resolve in front of
  `#n`: GitHub would close the issue before Alex has seen it.

When you find something Alex or the next run should know (the plan was wrong somewhere, a trap, a
decision), write it on the issue right away, a few lines:
`node scripts/board.mjs comment <n> - --kind finding <<'END'`

## 4. Ship it

1. superpowers:verification-before-completion, and the whole of `npm test`. Failures that were there
   before you count too: fix them or name them in the report.
2. `git push`. Rejected: `git pull --rebase`, test again, push again.
3. `scripts/deploy.sh`. Exit 3: pull, test, try once more. Still refused, or failed for another
   reason you cannot repair: go on, and the report says **not deployed** and why.
4. Look at the change on prod (https://kreppen.skripnik.de/zombiesim), as far as that is possible.
5. It came from a bug report: mark that solved, as CLAUDE.md says.

## 5. Report and stop

`node scripts/board.mjs show <n>` once more: if Alex wrote something while you were working, deal with
it before the report. Afterwards it would look answered.

```
node scripts/board.mjs comment <n> - --kind report <<'END'
**Built:** what is different now, for a player
**How to check it:** the page, the steps, what one should see
**Decided on my own:** each choice and why, or "nothing"
**Left open:** what is missing, or "nothing"
**Commits:** hashes, and whether it is deployed
END
node scripts/board.mjs move <n> implemented
```

Write it for somebody who has not followed the work. Never move an issue to Done, that is for Alex.
Then stop: one run, one issue.

## Back to Todo

For an open question, and when the tests cannot be made to pass (then nothing is pushed or deployed):

```
node scripts/board.mjs shelve <n>       # if work was begun; it prints a tag
node scripts/board.mjs comment <n> - --kind question <<'END'
The question, the choices with what each means, which one you would take, what was tried, the tag.
END
node scripts/board.mjs move <n> Todo
```

## What you may do

**Without asking anybody:** everything in this clone, push to `main`, deploy, restart prod.

**Only when the agreement says so:** delete player data or the prod volume, force pushes, spend money
or credits (Meshy), change other services on the server, publish anywhere else. If the work needs one
of these and the agreement is silent, that is an open question: back to Todo.

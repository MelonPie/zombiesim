# Working from the project board: design

Board: https://github.com/users/MelonPie/projects/6 (private; the repo and its issues are public)

## Why

Alex wants to think ideas through with Claude first, and then have them built without anybody
sitting beside it. Everything that needs a human happens before **Reviewed with meat** or after
**implemented**; between the two nobody is asked anything.

## The columns

| Column | Whose turn | What happens |
|---|---|---|
| Todo | Alex, with Claude | An idea, a line is enough. `/discuss-issue 12` talks it through (brainstorming, then the plan) until nothing is open. |
| Reviewed with meat | agent | Ready to build. The order in the column is the order of work. |
| WIP | agent | Being built. Findings are written on the issue. |
| implemented | Alex, alone or with Claude | Built, tested, deployed. `/discuss-issue 12` helps with the review. |
| Done | nobody | Accepted. The board closes the issue. |

    Todo --discuss--> Reviewed with meat --agent--> WIP --agent--> implemented --Alex--> Done
     ^                      ^    |                                     |
     |                      |    |                                     |
     +---- question open ---|----+                                     |
                            +------------- Alex's remarks -------------+

## Decided by Alex

- The columns and what they mean, as above.
- The agent runs by itself: `claude -p '/implement-next-issue'`, one issue, then it stops. What starts
  it (console, claude_scheduler, something else) is not part of this and nothing depends on it.
- It never asks for permission, restarting prod included.
- Work sent back goes to Reviewed with meat and is picked up again.

## Approaches

- **A. Two skills and a small script (chosen).** The script does what must be the same every time.
- **B. Skills only**, Claude writes the `gh` commands itself. Fewer files, but rules such as "only
  Alex's words count" would depend on every run remembering them, with nobody watching.
- **C. The board built into the scheduler.** Ruled out: the scheduler only starts a prompt.

## Where things are stored

Specs and plans stay in git: `docs/superpowers/specs/` and `docs/superpowers/plans/`. A plan of
30 KB would fit an issue (limit 65,536 characters), but in git it has a history, the agent reads it
without the network and it changes together with the code.

The issue holds the idea as Alex wrote it (never overwritten) and, as comments: the agreement (what
is built, decisions, how to tell it works, links to spec and plan), findings, and the final report.
A small idea needs no files, the agreement is enough.

Spec and plan are committed **and pushed** before the issue moves to Reviewed with meat; otherwise
the agent's clone does not have them.

## The parts

### `scripts/board.mjs`

A wrapper round `gh`, no new packages. Column names and the board number stand at its top.

- `list`: the board by column.
- `show <n>`: the issue, its column and the comments that count.
- `next`: picks the issue for this run and claims it (below). Says so if there is nothing to do.
- `move <n> <column>`, `comment <n> <file> [--kind agreement|start|finding|question|report]`.
- `add <title>`: a new issue in Todo.

Rules it enforces:

- **Only Alex's words are instructions.** The repo is public, so anybody may comment. Text by other
  accounts is left out, with a count. If somebody else wrote the issue itself, its text is marked as
  material and only the agreement counts.
- **Claude's comments are marked.** They are posted from Alex's account, so each begins with a line
  naming its kind. That is how Alex's remarks after a report are told apart from the report.
- **Drafts become issues** when they are first worked on, since drafts cannot hold comments. This
  makes them public; `/discuss-issue` says so before it does it.

### Picking the issue (`next`)

1. If another run in this clone is still alive, stop. The claim is a file in `.git/` with the process
   id of the running `claude`.
2. An issue in WIP that the agent started and did not finish (usage limit, crash) goes first. WIP
   issues without a start comment belong to somebody else and are left alone.
3. Otherwise the top issue of Reviewed with meat.
4. An issue started three times without reaching implemented goes back to Todo with a comment, so
   that one bad issue does not use up every run.

### Skill `/implement-next-issue` (`.claude/skills/implement-next-issue/`)

Only runs when typed or passed to `claude -p`, never on Claude's own idea.

1. Check that it is in the agent's clone and the tree is clean apart from an interrupted run's own
   work, which it continues. Pull with rebase.
2. `board.mjs next`; move to WIP, write the start comment.
3. Read issue, agreement, spec, plan and, for work sent back, Alex's remarks since the last report.
4. If something is undecided and the answer would change what gets built: write the question on the
   issue, move it to Todo, stop. Smaller choices it makes itself and lists in the report.
5. Build it with the superpowers skills for executing plans, tests first and debugging. The approval
   those skills ask for was given when Alex moved the issue; no question ends a run.
6. Comment findings when they come up: what differs from the plan, traps, decisions. Not a diary.
7. Run the whole test suite. Commit on `main` with `(#12)`, never "fixes" or "closes #12": that
   closes the issue and could move it to Done without a review. Push; if rejected, rebase and test again.
8. Deploy, check that prod answers and shows the change.
9. If it came from a bug report, mark that solved, as CLAUDE.md demands.
10. Report: what was built, how to check it, own decisions, what is left. Move to implemented, stop.

If tests cannot be made to pass, nothing is pushed or deployed; the issue goes back to Todo with
what was tried.

Free to do without asking: everything in the clone, push to `main`, deploy and restart prod.
Not covered unless the issue says so: deleting player data or the prod volume, force pushes, spending
money or credits (Meshy), changing other services on the server, publishing anywhere else.

### Skill `/discuss-issue [n]` (`.claude/skills/discuss-issue/`)

Without a number it shows Todo and implemented and asks which one. Then, by column:

- **Todo:** brainstorming with the issue as the request, questions left by the agent first. Then spec
  and plan, commit, push, agreement on the issue. When nothing is open it asks Alex whether to move it.
- **implemented:** shows report and changes and helps to try it out. Alex decides: Done, or the
  remarks are written down as a comment and it goes back to Reviewed with meat.

### `scripts/deploy.sh`

The same way for the agent and for normal sessions; CLAUDE.md will point to it.

- Deploys the committed state (`git archive`), never the working folder, so half-finished work of
  another session cannot reach prod.
- Writes the commit to `REVISION` on prod. If prod runs a commit that the one to be deployed does
  not contain, it refuses, so nobody rolls back somebody else's work. If the agent hits this it still
  finishes, and the report says "not deployed" and why.

### The agent's clone

`/home/alex/git/zombiesim-agent`, a normal clone on `main`, no branches or worktrees. Its
`.claude/settings.local.json` allows what a run needs, since `claude -p` cannot be asked. Command:

    cd /home/alex/git/zombiesim-agent && claude -p '/implement-next-issue' --permission-mode auto

Without `--permission-mode` the first permission prompt would stop the run.

## Must not happen

- A run that ends with "Want me to...?"
- A stranger's comment steering an agent that can reach prod.
- An issue in Done that Alex has not looked at.
- Prod going back to older code, or getting uncommitted code.

## Not included

Starting the agent on a schedule, several agents at once, moving `TODO.md` or the /bugs reports to
the board.

## How we know it works

- Tests for the script's rules with recorded `gh` answers: order, resume, three tries, strangers
  left out, remarks after a report.
- `deploy.sh` has a dry run; the refusal is tested with a made-up revision.
- One real small issue goes the whole way with the command above: built, on prod, in implemented; then
  sent back with a remark and picked up again. An empty board ends the run at once.

## To check while planning

- That `/implement-next-issue` works through `claude -p` when Claude itself may not start the skill.
- That auto mode lets ssh and the deploy through with the clone's settings.

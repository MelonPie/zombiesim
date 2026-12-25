// The rules of the project board, without any access to GitHub (that is scripts/board.mjs).

export const OWNER = 'MelonPie';          // the only account whose words are instructions
export const COLUMNS = {
  hold: 'on-hold', todo: 'Todo', ready: 'Reviewed with meat', wip: 'WIP', implemented: 'implemented', done: 'Done',
};
export const KINDS = ['agreement', 'start', 'finding', 'question', 'report'];
export const MAX_TRIES = 3;
export const UNTIL = 'Waits until';       // the date field of the board

// A day as the board keeps it, by the clock of this computer.
export const dayOf = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
export function dayAhead(text, today) {
  const at = /^\d{4}-\d\d-\d\d$/.test(text) ? new Date(`${text}T00:00:00Z`) : null;
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== text) throw new Error(`"${text}" is no day, write it like 2027-01-16`);
  if (text <= today) throw new Error(`${text} is not ahead, today is ${today}`);
  return text;
}

// The labels that say which game mode an issue is about, spelled as on GitHub.
export const MODES = {
  LTS: 'long time simulation, /longsim',
  story: 'story mode, /story',
  horde: 'organized horde, /llmzombie',
  Survival: 'the main game, survival.html',
};
export function modeOf(name) {
  const mode = Object.keys(MODES).find((m) => m.toLowerCase() === name.toLowerCase());
  if (!mode) throw new Error(`"${name}" is no game mode, one of: ${Object.keys(MODES).join(', ')}`);
  return mode;
}
export const modesOf = (labels) => Object.keys(MODES).filter((m) => labels.includes(m));

// Claude writes from Alex's account, so its comments say in their first line what they are.
export function mark(kind, text) {
  if (!KINDS.includes(kind)) throw new Error(`unknown kind "${kind}", one of: ${KINDS.join(', ')}`);
  return `**[Claude · ${kind}]**\n\n${text}`;
}

export function kindOf(body) {
  const kind = /^\*\*\[Claude · (\w+)\]\*\*/.exec(body)?.[1];
  return KINDS.includes(kind) ? kind : null;
}

// The repo is public: comments of others are counted, never shown. `fresh` is what Alex wrote since
// the last report, the reason why an issue was sent back.
export function readIssue(raw) {
  const own = raw.comments.filter((c) => c.author === OWNER);
  const lastReport = own.findLastIndex((c) => kindOf(c.body) === 'report');
  const comments = own.map(({ body, at }, n) =>
    ({ kind: kindOf(body), body, at, fresh: lastReport >= 0 && n > lastReport && !kindOf(body) }));
  return {
    number: raw.number, title: raw.title, body: raw.body,
    foreignBody: raw.author !== OWNER,
    comments,
    hidden: raw.comments.length - own.length,
  };
}

// How far the agent got. A remark or a finding in between changes nothing.
const stage = (comments) => comments.findLast((c) => c.kind && c.kind !== 'finding')?.kind;
export const isStarted = (comments) => stage(comments) === 'start';

// A run that died after its last comment and before the move leaves the issue in WIP.
function unmoved(item) {
  if (item.column !== COLUMNS.wip || !item.comments.some((c) => c.kind === 'start')) return null;
  return { report: COLUMNS.implemented, question: COLUMNS.todo }[stage(item.comments)] ?? null;
}

// Starts since anybody last had something new to say about the issue.
export function tries(comments) {
  const fresh = comments.findLastIndex((c) => c.kind !== 'start' && c.kind !== 'finding');
  return comments.slice(fresh + 1).filter((c) => c.kind === 'start').length;
}

export function pick(items) {
  const open = items.filter((i) => i.state === 'OPEN');
  const over = open.find(unmoved);
  if (over) return { action: 'finish', item: over, column: unmoved(over) };
  const wip = open.find((i) => i.column === COLUMNS.wip && isStarted(i.comments));
  const item = wip ?? open.find((i) => i.column === COLUMNS.ready);
  if (!item) return { action: 'none' };
  if (tries(item.comments) >= MAX_TRIES) return { action: 'giveup', item };
  return { action: wip ? 'resume' : 'start', item };
}

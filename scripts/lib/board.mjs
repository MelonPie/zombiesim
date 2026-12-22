// The rules of the project board, without any access to GitHub (that is scripts/board.mjs).

export const OWNER = 'MelonPie';          // the only account whose words are instructions
export const COLUMNS = {
  todo: 'Todo', ready: 'Reviewed with meat', wip: 'WIP', implemented: 'implemented', done: 'Done',
};
export const KINDS = ['agreement', 'start', 'finding', 'question', 'report'];
export const MAX_TRIES = 3;

// Claude writes from Alex's account, so its comments say in their first line what they are.
export function mark(kind, text) {
  if (!KINDS.includes(kind)) throw new Error(`unknown kind "${kind}", one of: ${KINDS.join(', ')}`);
  return `**[Claude · ${kind}]**\n\n${text}`;
}

export function kindOf(body) {
  const kind = /^\*\*\[Claude · (\w+)\]\*\*/.exec(body)?.[1];
  return KINDS.includes(kind) ? kind : null;
}

const strip = (body) => body.replace(/^.*\r?\n\s*/, '');

// The repo is public: comments of others are counted, never shown.
export function readIssue(raw) {
  const own = raw.comments.filter((c) => c.author === OWNER);
  const comments = own.map(({ body, at }) => ({ kind: kindOf(body), body, at }));
  const lastReport = comments.findLastIndex((c) => c.kind === 'report');
  const agreement = comments.findLast((c) => c.kind === 'agreement');
  return {
    number: raw.number, title: raw.title, body: raw.body,
    foreignBody: raw.author !== OWNER,
    agreement: agreement ? strip(agreement.body) : null,
    remarks: comments.slice(lastReport + 1).filter((c) => !c.kind).map((c) => c.body),
    comments,
    hidden: raw.comments.length - own.length,
  };
}

// Started by the agent and not finished. A remark or a finding in between changes nothing.
export function isStarted(comments) {
  return comments.findLast((c) => c.kind && c.kind !== 'finding')?.kind === 'start';
}

// Starts since anybody last had something new to say about the issue.
export function tries(comments) {
  const fresh = comments.findLastIndex((c) => c.kind !== 'start' && c.kind !== 'finding');
  return comments.slice(fresh + 1).filter((c) => c.kind === 'start').length;
}

export function pick(items) {
  const open = items.filter((i) => i.state === 'OPEN');
  const wip = open.find((i) => i.column === COLUMNS.wip && isStarted(i.comments));
  const item = wip ?? open.find((i) => i.column === COLUMNS.ready);
  if (!item) return { action: 'none' };
  if (tries(item.comments) >= MAX_TRIES) return { action: 'giveup', item };
  return { action: wip ? 'resume' : 'start', item };
}

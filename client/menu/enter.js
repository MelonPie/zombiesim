// Who sees the menu and who is asked for a name first. No DOM in here: test/menu.test.js runs it.
//   ask(name)  the server's answer to POST /profile; rejects when there is none
//   stored     the name this browser remembers, or null
// `modes`, which entries to show, comes with every answer; without an answer there is none and all are shown.

export async function enter(ask, stored) {
  let answer;
  try { answer = await ask(stored || ''); } catch {
    // the games will say for themselves that the server is gone
    return stored ? { view: 'menu', name: stored } : { view: 'name', say: 'The server does not answer. Try again in a moment.' };
  }
  const modes = answer?.modes ? { modes: answer.modes } : {};
  if (answer?.name) return { view: 'menu', name: answer.name, ...modes }; // the server's name counts, not the stored one
  if (answer?.error === 'no-name') return { view: 'name', ...modes };
  return {
    view: 'name',
    say: answer?.error === 'name-taken' ? 'That username is already taken on another device.' : 'Could not log in — pick a username.',
    ...modes,
  };
}

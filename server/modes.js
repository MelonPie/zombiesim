// Which room a connection asks for. 'survival' is the persistent world on the front page; pages
// that were open before it had that name still say 'main'.
const MODES = ['horde', 'pathdebug', 'survivors', 'battle', 'longsim', 'story'];
export const modeOf = (raw) => (MODES.includes(raw) ? raw : 'survival');

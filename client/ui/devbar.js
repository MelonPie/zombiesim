// Shared tab bar for the DEBUG pages (asset viewer, pathfinding level, bug
// tracker): tabs on the left, launch buttons for the game modes on the right.
// The main menu and the game modes (survival/llmzombie/story) never load this module. Self-contained:
// injects its own styles and a fixed 38 px bar; the #app flex pages get their
// height trimmed to fit, pathdebug shifts its overlays in its own CSS.
//
// It also mounts the shared 🐞 bug report button, so every dev page can file a
// report without hopping into the game first. Pages that own a renderer import
// `bugReport` from here and hand it their own screenshot capture.
//
// Load this module ONCE per page: either a <script> tag (bugs.html) or an import
// from the page's main.js (debug, pathdebug) — never both. In dev the two paths
// instantiate the module twice and the page gets two bars and two 🐞 buttons
// stacked on each other.

import { mountBugReport } from './bugreport.js';
import { loggedIn } from './loggedIn.js';

const BASE = import.meta.env.BASE_URL || '/';

// `open`: for everybody. The others need the password of the debug pages (server/debugLock.js).
const TABS = [
  { href: 'settings.html', match: /\/(settings|music)(\.html)?$/, label: '⚙ Settings' }, // it was /music before
  { href: 'debug.html', match: /\/debug(\.html)?$/, label: '🧟 Assets' },
  { href: 'pathdebug.html', match: /\/pathdebug(\.html)?$/, label: '🧭 Pathfinding' },
  { href: 'survivors.html', match: /\/survivors(\.html)?$/, label: '🤝 Survivors' },
  { href: 'battle.html', match: /\/battle(\.html)?$/, label: '⚔️ Battle' },
  { href: 'longsim.html', match: /\/longsim(\.html)?$/, label: '⏳ Long time simulation' },
  { href: 'llm.html', match: /\/llm(\.html)?$/, label: '🤖 LLM' },
  { href: 'bugs.html', match: /\/bugs(\.html)?$/, label: '🐞 Bugs', open: true },
  { href: 'credits.html', match: /\/credits(\.html)?$/, label: '🎨 Credits', open: true },
];
const GAMES = [
  { href: '', label: 'Main menu', open: true },
  { href: 'survival.html', label: '▶ Survival' },
  { href: 'llmzombie.html', label: '▶ Waves' },
  { href: 'story.html', label: '▶ Story' },
];

const style = document.createElement('style');
style.textContent = `
  #devbar {
    position: fixed; top: 0; left: 0; right: 0; height: 38px; z-index: 100;
    display: flex; align-items: stretch; gap: 2px; box-sizing: border-box;
    background: #0d1013; border-bottom: 1px solid #2a2f36;
    font-family: system-ui, sans-serif; font-size: 13px; padding: 0 8px;
  }
  #devbar .tab, #devbar .play {
    display: flex; align-items: center; padding: 0 14px;
    color: #9aa4af; text-decoration: none; border-bottom: 2px solid transparent;
    white-space: nowrap;
  }
  #devbar .tab:hover { color: #e6edf3; background: #161b21; }
  #devbar .tab.active {
    color: #fff; background: #18202a; border-bottom-color: #1f6feb; font-weight: 600;
  }
  #devbar .spacer { flex: 1; }
  #devbar .play { color: #7ee787; }
  #devbar .play:hover { background: #16211b; }
  /* the asset viewer + bug tracker are 100vh flex apps — make room for the bar */
  #app { margin-top: 38px; height: calc(100vh - 38px) !important; }
`;
document.head.appendChild(style);

const bar = document.createElement('nav');
bar.id = 'devbar';
const path = location.pathname;
function add(className, href, label) {
  const a = document.createElement('a');
  a.className = className;
  a.href = BASE + href;
  a.textContent = label;
  bar.appendChild(a);
}
loggedIn.then((all) => {
  for (const t of TABS) if (all || t.open) add('tab' + (t.match.test(path) ? ' active' : ''), t.href, t.label);
  // in dev vite serves the locked pages without asking, only their requests are refused
  if (!all && import.meta.env.DEV) add('tab', 'login.html', '🔒 Log in');
  const spacer = document.createElement('div');
  spacer.className = 'spacer';
  bar.appendChild(spacer);
  for (const g of GAMES) if (all || g.open) add('play', g.href, g.label);
});
document.body.prepend(bar);

// 🐞 button, bottom-right exactly like in-game. Named after the active tab so
// /bugs shows where a report came from.
const active = TABS.find((t) => t.match.test(path));
export const bugReport = mountBugReport({
  page: active ? active.href.replace('.html', '') : 'dev',
});

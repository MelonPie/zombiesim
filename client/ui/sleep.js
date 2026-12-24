// The dark over everything while all players sleep through the night (server/night.js). It lies over the picture
// and below every panel, and takes no clicks.

const FADE = 1.5, EARLY = 0.5; // s; black so long before the clock jumps, the news of it takes a moment

// `after`: s until the morning comes; it is all black by then. Null: back to the light. (The pages
// of the other modes have no such element: nobody sleeps through a night there.)
export function sleepDark(after = null, el = document.getElementById('sleepdark')) {
  if (!el) return;
  el.style.transition = `opacity ${FADE}s linear ${after === null ? 0 : Math.max(0, after - FADE - EARLY)}s`;
  el.style.opacity = after === null ? 0 : 1;
}

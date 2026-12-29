// Whether this browser knows the password of the debug pages (#84). The cookie itself is hidden from scripts.
export const loggedIn = fetch(`${import.meta.env.BASE_URL || '/'}debug-login`, { signal: AbortSignal.timeout(8000) })
  .then((r) => r.json()).then((a) => a.in === true).catch(() => false);

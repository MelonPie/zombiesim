// The password of the debug pages (#84). The server answers a locked address with this page, so after the
// right password loading again brings the page that was wanted.

const BASE = import.meta.env.BASE_URL || '/';
const $ = (id) => document.getElementById(id);
const field = $('password'), enter = $('enter'), say = $('say');

$('login').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (enter.disabled) return;
  enter.disabled = true;
  say.textContent = '';
  let status = 0;
  try {
    status = (await fetch(`${BASE}debug-login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: field.value }), signal: AbortSignal.timeout(8000),
    })).status;
  } catch { /* said below */ }
  if (status === 200) {
    if (/\/login(\.html)?\/?$/.test(location.pathname)) location.replace(`${BASE}settings`);
    else location.reload();
    return;
  }
  enter.disabled = false;
  say.textContent = status === 403 ? 'Wrong password.' : 'The server does not answer.';
  field.select();
});

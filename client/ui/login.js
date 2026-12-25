// Persistent identity: a device token (localStorage) + a username. On first run
// the player picks a username; the token quietly identifies them across restarts.

const TOKEN_KEY = 'zs_token';
export const NAME_KEY = 'zs_name';

export function getToken() {
  let t = localStorage.getItem(TOKEN_KEY);
  if (!t) {
    t = (crypto.randomUUID && crypto.randomUUID()) || (Date.now() + '-' + Math.random().toString(36).slice(2));
    localStorage.setItem(TOKEN_KEY, t);
  }
  return t;
}

// Wires the login overlay. Connects immediately if a username is already stored;
// otherwise shows the overlay. Re-prompts on AUTH_ERROR (e.g. name taken).
export function startLogin(net) {
  const overlay = document.getElementById('login');
  const input = document.getElementById('login-name');
  const go = document.getElementById('login-go');
  const err = document.getElementById('login-err');
  const token = getToken();

  const submit = () => {
    const name = input.value.trim();
    if (name.length < 2) { err.textContent = 'Name must be at least 2 characters.'; return; }
    localStorage.setItem(NAME_KEY, name);
    err.textContent = 'Connecting…';
    net.connect(token, name);
  };

  // Called by main on an AUTH_ERROR to re-prompt for a different name.
  net.onAuthError = (reason) => {
    overlay.classList.remove('hidden');
    err.textContent = reason === 'name-taken'
      ? 'That username is already taken on another device.'
      : 'Could not log in — pick a username.';
    localStorage.removeItem(NAME_KEY);
    input.focus();
  };

  go.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

  const savedName = localStorage.getItem(NAME_KEY);
  if (savedName) {
    overlay.classList.add('hidden');
    net.connect(token, savedName);
  } else {
    overlay.classList.remove('hidden');
    input.focus();
  }
}

export function hideLogin() {
  document.getElementById('login').classList.add('hidden');
}

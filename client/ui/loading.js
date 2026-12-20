// Startup loading overlay: shown while preload.js warms every model/texture,
// hidden right before the login overlay takes over (see main.js).

export function showLoading() {
  document.getElementById('loading').classList.remove('hidden');
}

export function hideLoading() {
  document.getElementById('loading').classList.add('hidden');
}

export function updateLoadingProgress(loaded, total) {
  const pct = total ? Math.round((loaded / total) * 100) : 100;
  document.getElementById('loading-fill').style.width = `${pct}%`;
  document.getElementById('loading-text').textContent = total
    ? `Loading assets… ${loaded} / ${total}`
    : 'Loading assets…';
}

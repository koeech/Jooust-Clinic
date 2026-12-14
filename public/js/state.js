// Shared app state + tiny navigation helpers (kept separate to avoid circular imports).
export const state = { me: null, settings: null };

export function go(path) {
  if (location.hash === '#' + path) rerender();
  else location.hash = path;
}
export function rerender() {
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

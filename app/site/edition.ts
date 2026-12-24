// Bite the Octagon edition: a phone opens the player at 960x540, as this site always did. The engine reads its
// output scale from `?scale=` when its modules load, so this module runs first (boot.ts imports it first) and puts
// the scale into the address for that moment. A visitor who picks a resolution has `?scale=` and keeps it.
const phone = () => matchMedia('(pointer: coarse)').matches || /iPhone|iPad|iPod|Android/.test(navigator.userAgent);
const asked = new URL(location.href);
const lowered = !asked.searchParams.has('scale') && phone();
if (lowered) {
  const u = new URL(asked);
  u.searchParams.set('scale', '0.5');
  history.replaceState(history.state, '', u);
}

/** Takes the scale out of the address again, once the engine has read it: a link that a phone shares opens at 1x on a computer. */
export function restoreAddress() {
  if (!lowered) return;
  const u = new URL(location.href);
  u.searchParams.delete('scale');
  history.replaceState(history.state, '', u);
}

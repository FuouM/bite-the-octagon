// Bite the Octagon edition: what this site adds to the page of the pve player. boot.ts imports this module first.
//
// 1. A phone opens the player at 960x540, as this site always did. The engine reads its output scale from `?scale=`
//    when its modules load, so this module puts the scale into the address for that moment. A visitor who picks a
//    resolution has `?scale=` and keeps it. On a computer the address has no scale: RES is on Auto.
// 2. The menu bar leads to the source of this repository, and to the recording of the player (watch.html).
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

// the links of the menu bar
const source = document.querySelector<HTMLAnchorElement>('a.daw-menu-btn[href*="probable-video-editor"]');
if (source) {
  source.href = 'https://github.com/MisterMeanGreen/bite-the-octagon';
  const video = document.createElement('a');
  video.className = source.className;
  video.href = './watch.html';
  video.textContent = 'Video only';
  // the recording starts where the song is, and the Back button of the browser returns to that time
  video.addEventListener('click', () => {
    const [m, sec] = (document.getElementById('time-now')?.textContent ?? '').split(':').map(Number);
    const t = (m ?? 0) * 60 + (sec ?? 0);
    if (!(t > 0)) return;
    const there = new URL(video.href);
    there.searchParams.set('t', String(t));
    video.href = there.href;
    const here = new URL(location.href);
    here.searchParams.set('t', String(t));
    history.replaceState(history.state, '', here);
  });
  source.after(video);
}

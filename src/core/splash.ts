/** The loading screen lives in index.html (so it paints before any script runs) and only becomes visible 250 ms after
 *  load. If the window is ready before that, it is simply removed (no flash at all). Otherwise it stays until it has
 *  been fully visible for a moment, then fades out, so a slow start shows one calm screen rather than a blink. */
const APPEARS_MS = 250;
const MIN_VISIBLE_MS = 450;

export function dismissSplash(): void {
  const el = document.getElementById('splash');
  if (!el) return;
  const now = performance.now();
  if (now < APPEARS_MS) {
    el.remove();
    return;
  }
  const wait = Math.max(0, APPEARS_MS + MIN_VISIBLE_MS - now);
  setTimeout(() => {
    el.classList.add('done');
    // remove after the fade; a missed transitionend (reduced motion) is covered by the timer
    const gone = () => el.remove();
    el.addEventListener('transitionend', gone, { once: true });
    setTimeout(gone, 600);
  }, wait);
}

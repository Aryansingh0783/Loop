/** The loading screen lives in index.html (so it paints before any script runs). It is always shown: once the window is
 *  ready it stays until it has been on screen for MIN_VISIBLE_MS (counted from the frame it was first drawn, which index.html records), then fades out. */
const MIN_VISIBLE_MS = 300;

export function dismissSplash(): void {
  const el = document.getElementById('splash');
  if (!el) return;
  // not drawn yet (a slow first frame): the whole minimum is still to come
  const now = performance.now();
  const shownAt = (window as { __splashShownAt?: number }).__splashShownAt ?? now;
  const wait = Math.max(0, MIN_VISIBLE_MS - (now - shownAt));
  setTimeout(() => {
    el.classList.add('done');
    // remove after the fade; a missed transitionend (reduced motion) is covered by the timer
    const gone = () => el.remove();
    el.addEventListener('transitionend', gone, { once: true });
    setTimeout(gone, 600);
  }, wait);
}

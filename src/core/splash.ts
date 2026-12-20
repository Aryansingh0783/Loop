/** The loading screen lives in index.html (so it paints before any script runs). It is always shown: once the window is
 *  ready it stays until it has been on screen for MIN_VISIBLE_MS (counted from the start of the page load), then fades out. */
const MIN_VISIBLE_MS = 300;

export function dismissSplash(): void {
  const el = document.getElementById('splash');
  if (!el) return;
  const wait = Math.max(0, MIN_VISIBLE_MS - performance.now());
  setTimeout(() => {
    el.classList.add('done');
    // remove after the fade; a missed transitionend (reduced motion) is covered by the timer
    const gone = () => el.remove();
    el.addEventListener('transitionend', gone, { once: true });
    setTimeout(gone, 600);
  }, wait);
}

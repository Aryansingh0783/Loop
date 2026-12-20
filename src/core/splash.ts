/** The loading screen lives in index.html (so it paints before any script runs). This fades it out once the window
 *  is ready, but never sooner than MIN_MS after it appeared, so a fast start shows a calm fade rather than a flash. */
const MIN_MS = 450;

export function dismissSplash(): void {
  const el = document.getElementById('splash');
  if (!el) return;
  const shown = performance.now();
  const wait = Math.max(0, MIN_MS - shown);
  setTimeout(() => {
    el.classList.add('done');
    // remove after the fade; a missed transitionend (reduced motion) is covered by the timer
    const gone = () => el.remove();
    el.addEventListener('transitionend', gone, { once: true });
    setTimeout(gone, 600);
  }, wait);
}

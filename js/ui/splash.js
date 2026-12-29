const SPLASH_START_MS = performance.now();
const MIN_SPLASH_MS = 1220;
const REDUCED_SPLASH_MS = 140;
const EXIT_DURATION_MS = 460;

let dismissed = false;

/**
 * Dismisses the choreographed Onyx launch splash once initial app render is ready
 * and the logo weave animation has completed its visual lock-in.
 */
export function dismissAppSplash() {
  if (dismissed) return;
  dismissed = true;

  const splash = document.getElementById('app-splash');
  if (!splash) return;

  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const targetMs = reduced ? REDUCED_SPLASH_MS : MIN_SPLASH_MS;
  const elapsed = performance.now() - SPLASH_START_MS;
  const waitMs = Math.max(0, targetMs - elapsed);

  window.setTimeout(() => {
    document.body.classList.remove('is-splashing');
    const shell = document.querySelector('.app-shell');
    if (shell) shell.classList.add('is-revealed');
    splash.classList.add('is-leaving');

    window.setTimeout(() => {
      splash.remove();
    }, reduced ? 160 : EXIT_DURATION_MS);
  }, waitMs);
}

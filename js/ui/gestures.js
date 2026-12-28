import { isSheetCurrentlyOpen } from './sheet.js';

/**
 * Prevents double-tap and pinch zoom across the entire PWA content on iOS/Android
 * without interfering with rapid single/double clicks on buttons or controls.
 */
export function initNoZoomGuards() {
  document.addEventListener('dblclick', (e) => {
    if (e.target && e.target.closest('input, textarea')) return;
    e.preventDefault();
  }, { passive: false });

  // iOS Safari gesture events (pinch / double-tap zoom)
  for (const evtName of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(evtName, (e) => {
      e.preventDefault();
    }, { passive: false });
  }
}

/**
 * Requests portrait-primary orientation lock via Screen Orientation API where supported
 * (Android Chrome / Chromium PWAs). Silently no-ops on iOS WebKit, which falls back to
 * the CSS landscape guard overlay.
 */
export function initPortraitLock() {
  const tryLock = () => {
    try {
      if (screen.orientation && typeof screen.orientation.lock === 'function') {
        const res = screen.orientation.lock('portrait-primary');
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch {
      // Unsupported on iOS Safari / desktop browsers
    }
  };

  tryLock();
  window.addEventListener('orientationchange', tryLock, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tryLock();
  });
}

/**
 * Native iOS / Google style top pull-to-refresh:
 * pulling content downward from the top reveals a 12-spoke activity spinner
 * above the header, smoothly shifts content down, refreshes silently without toasts,
 * and springs cleanly back into place.
 */
export function initSwipeRefresh({ onRefresh }) {
  const stage = document.getElementById('ptr-stage');
  const spinner = document.getElementById('ptr-ios');
  const header = document.querySelector('.app-header');
  const main = document.getElementById('app-main');
  if (!stage || !spinner || !header || !main) return;

  const spokes = Array.from(spinner.querySelectorAll('span'));
  const THRESHOLD = 62;
  const HOLD_HEIGHT = 56;
  const MAX_PULL = 112;
  const SETTLE_MS = 280;

  let tracking = false;
  let pulling = false;
  let startX = 0;
  let startY = 0;
  let pullDist = 0;
  let isRefreshing = false;
  let clearTimer = null;

  function isAtTop() {
    return (window.scrollY || document.documentElement.scrollTop || 0) <= 1;
  }

  function setShift(px, animate = false) {
    clearTimeout(clearTimer);
    header.classList.toggle('ptr-settling', animate);
    main.classList.toggle('ptr-settling', animate);
    stage.classList.toggle('ptr-settling', animate);

    if (px <= 0) {
      header.style.transform = animate ? 'translate3d(0, 0, 0)' : '';
      main.style.transform = animate ? 'translate3d(0, 0, 0)' : '';
      stage.style.opacity = '0';
      stage.style.transform = 'translate3d(0, -4px, 0)';
      if (animate) {
        clearTimer = window.setTimeout(() => {
          header.classList.remove('ptr-settling');
          main.classList.remove('ptr-settling');
          stage.classList.remove('ptr-settling');
          header.style.transform = '';
          main.style.transform = '';
        }, SETTLE_MS);
      }
      return;
    }

    header.style.transform = `translate3d(0, ${px}px, 0)`;
    main.style.transform = `translate3d(0, ${px}px, 0)`;
    const spinnerY = Math.round(Math.min(26, px * 0.28));
    stage.style.transform = `translate3d(0, ${spinnerY}px, 0)`;
  }

  function updateSpokes(progress) {
    const activeCount = Math.max(1, Math.round(progress * spokes.length));
    spokes.forEach((spoke, idx) => {
      spoke.style.opacity = idx < activeCount ? String(0.32 + (idx / spokes.length) * 0.63) : '0';
    });
  }

  function clearSpokeInlineStyles() {
    spokes.forEach((spoke) => {
      spoke.style.opacity = '';
    });
  }

  function resetVisual(animate = true) {
    spinner.classList.remove('is-ready', 'is-loading');
    stage.classList.remove('is-active');
    clearSpokeInlineStyles();
    pullDist = 0;
    setShift(0, animate);
  }

  document.addEventListener('touchstart', (e) => {
    if (isRefreshing || isSheetCurrentlyOpen() || e.touches.length !== 1) return;
    if (e.target && e.target.closest('input, textarea, select, .cf-scroll, .chip-row, .sheet')) return;

    clearTimeout(clearTimer);
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    pullDist = 0;
    pulling = false;
    tracking = isAtTop();
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!tracking || isRefreshing || isSheetCurrentlyOpen() || e.touches.length !== 1) return;

    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;

    if (!pulling) {
      if (Math.abs(dy) < 8) return;
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || !isAtTop()) {
        tracking = false;
        return;
      }
      pulling = true;
    }

    if (dy <= 0) {
      resetVisual(false);
      return;
    }

    // Smooth rubber-band resistance curve
    pullDist = Math.min(MAX_PULL, Math.pow(dy, 0.86) * 0.92);
    if (pullDist > 4 && e.cancelable) {
      e.preventDefault();
    }

    const progress = Math.min(1, pullDist / THRESHOLD);
    const ready = pullDist >= THRESHOLD;

    stage.classList.add('is-active');
    stage.style.opacity = String(Math.min(1, progress * 1.15));
    spinner.classList.toggle('is-ready', ready);
    spinner.classList.remove('is-loading');
    updateSpokes(progress);
    setShift(pullDist, false);
  }, { passive: false });

  async function finishTouch() {
    if (!tracking) return;
    const shouldRefresh = pulling && pullDist >= THRESHOLD;
    tracking = false;
    pulling = false;

    if (!shouldRefresh) {
      if (pullDist > 0) resetVisual(true);
      return;
    }

    isRefreshing = true;
    clearSpokeInlineStyles();
    stage.classList.add('is-active');
    stage.style.opacity = '1';
    spinner.classList.remove('is-ready');
    spinner.classList.add('is-loading');
    setShift(HOLD_HEIGHT, true);

    const minDelay = new Promise((r) => setTimeout(r, 520));
    try {
      await Promise.all([Promise.resolve(onRefresh?.()), minDelay]);
    } finally {
      isRefreshing = false;
      resetVisual(true);
    }
  }

  document.addEventListener('touchend', finishTouch, { passive: true });
  document.addEventListener('touchcancel', () => {
    tracking = false;
    pulling = false;
    if (!isRefreshing && pullDist > 0) resetVisual(true);
  }, { passive: true });
}

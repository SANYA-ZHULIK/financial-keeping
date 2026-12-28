import { isSheetCurrentlyOpen } from './sheet.js';

const SVG_ARROW = `<svg class="ptr-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>`;
const SVG_SPINNER = `<svg class="ptr-spinner" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;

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
 * Native-feel swipe-to-refresh supporting:
 * - Pulling UP at the bottom of the screen (overscroll upward — "свайп вверх")
 * - Pulling DOWN at the top of the screen (classic iOS pull-to-refresh)
 */
export function initSwipeRefresh({ onRefresh }) {
  const indicator = document.createElement('div');
  indicator.className = 'ptr-pill';
  indicator.setAttribute('aria-live', 'polite');
  indicator.innerHTML = `<span class="ptr-glyph">${SVG_ARROW}</span><span class="ptr-text">Обновить</span>`;
  document.body.appendChild(indicator);

  const glyphEl = indicator.querySelector('.ptr-glyph');
  const textEl = indicator.querySelector('.ptr-text');

  const THRESHOLD = 62;
  const MAX_PULL = 104;

  let tracking = false;
  let mode = null; // 'top' | 'bottom'
  let startX = 0;
  let startY = 0;
  let pullDist = 0;
  let isRefreshing = false;

  function isAtTop() {
    return (window.scrollY || document.documentElement.scrollTop || 0) <= 1;
  }

  function isAtBottom() {
    const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
    const viewportH = window.innerHeight || document.documentElement.clientHeight || 0;
    const docH = document.documentElement.scrollHeight || document.body.scrollHeight || 0;
    return scrollY + viewportH >= docH - 2;
  }

  function resetIndicator() {
    indicator.classList.remove('is-visible', 'is-ready', 'is-loading', 'is-top', 'is-bottom');
    indicator.style.transform = '';
    indicator.style.opacity = '';
    glyphEl.innerHTML = SVG_ARROW;
    pullDist = 0;
  }

  function updateVisual(dist, activeMode) {
    const progress = Math.min(1, dist / THRESHOLD);
    const ready = dist >= THRESHOLD;

    indicator.classList.add('is-visible');
    indicator.classList.toggle('is-top', activeMode === 'top');
    indicator.classList.toggle('is-bottom', activeMode === 'bottom');
    indicator.classList.toggle('is-ready', ready);
    indicator.classList.remove('is-loading');

    const shift = Math.round(dist * 0.55);
    indicator.style.transform = activeMode === 'top'
      ? `translateX(-50%) translateY(${shift}px)`
      : `translateX(-50%) translateY(${-shift}px)`;
    indicator.style.opacity = String(Math.min(1, 0.25 + progress * 0.85));

    if (ready) {
      textEl.textContent = 'Отпустите для обновления';
    } else {
      textEl.textContent = activeMode === 'bottom'
        ? 'Свайп вверх — обновить'
        : 'Потяните — обновить';
    }
  }

  document.addEventListener('touchstart', (e) => {
    if (isRefreshing || isSheetCurrentlyOpen() || e.touches.length !== 1) return;
    if (e.target && e.target.closest('input, textarea, select, .cf-scroll, .chip-row, .sheet')) return;

    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    pullDist = 0;
    mode = null;
    tracking = isAtTop() || isAtBottom();
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!tracking || isRefreshing || isSheetCurrentlyOpen() || e.touches.length !== 1) return;

    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;

    if (!mode) {
      if (Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        tracking = false;
        return;
      }
      if (dy > 0 && isAtTop()) {
        mode = 'top';
      } else if (dy < 0 && isAtBottom()) {
        mode = 'bottom';
      } else {
        tracking = false;
        return;
      }
    }

    const raw = mode === 'top' ? dy : -dy;
    if (raw <= 0) {
      resetIndicator();
      return;
    }

    // Damped rubber-band pull curve
    pullDist = Math.min(MAX_PULL, raw * 0.48);
    if (pullDist > 6 && e.cancelable) {
      e.preventDefault();
    }
    updateVisual(pullDist, mode);
  }, { passive: false });

  async function finishTouch() {
    if (!tracking) return;
    const activeMode = mode;
    const finalPull = pullDist;
    tracking = false;
    mode = null;

    if (!activeMode || finalPull < THRESHOLD) {
      resetIndicator();
      return;
    }

    isRefreshing = true;
    indicator.classList.add('is-visible', 'is-loading');
    indicator.classList.toggle('is-top', activeMode === 'top');
    indicator.classList.toggle('is-bottom', activeMode === 'bottom');
    indicator.classList.remove('is-ready');
    indicator.style.transform = activeMode === 'top'
      ? 'translateX(-50%) translateY(30px)'
      : 'translateX(-50%) translateY(-30px)';
    indicator.style.opacity = '1';
    glyphEl.innerHTML = SVG_SPINNER;
    textEl.textContent = 'Обновление…';

    const minDelay = new Promise((r) => setTimeout(r, 380));
    try {
      await Promise.all([Promise.resolve(onRefresh?.()), minDelay]);
    } finally {
      isRefreshing = false;
      resetIndicator();
    }
  }

  document.addEventListener('touchend', finishTouch, { passive: true });
  document.addEventListener('touchcancel', () => {
    tracking = false;
    mode = null;
    if (!isRefreshing) resetIndicator();
  }, { passive: true });
}

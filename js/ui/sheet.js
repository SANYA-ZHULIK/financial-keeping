import { esc } from '../utils.js';
import { bindAmountInputs } from './inputs.js';

const sheetBackdrop = document.getElementById('sheet-backdrop');
const sheetContainer = document.getElementById('sheet-container');
const sheetDragZone = document.getElementById('sheet-drag-zone');
const sheetTitle = document.getElementById('sheet-title');
const sheetBody = document.getElementById('sheet-body');
const toastContainer = document.getElementById('toast-container');

let isSheetOpen = false;
let sheetCloseTimer = null;

export function getSheetBody() {
  return sheetBody;
}

export function isSheetCurrentlyOpen() {
  return isSheetOpen;
}

export function showToast(message) {
  toastContainer.innerHTML = `<div class="toast">${esc(message)}</div>`;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toastContainer.innerHTML = '';
  }, 2200);
}

export function openSheet(title, htmlContent) {
  clearTimeout(sheetCloseTimer);
  sheetTitle.textContent = title;
  sheetBody.innerHTML = htmlContent;
  sheetBody.scrollTop = 0;
  bindAmountInputs(sheetBody);

  sheetContainer.classList.remove('is-dragging');
  sheetBackdrop.classList.remove('is-dragging');
  sheetContainer.style.transform = '';
  sheetBackdrop.style.opacity = '';

  if (!isSheetOpen) {
    isSheetOpen = true;
    document.body.classList.add('sheet-open');
    document.body.style.overflow = 'hidden';
    sheetBackdrop.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => {
      sheetBackdrop.classList.add('is-open');
    });
  }
}

export function updateSheetContent(title, htmlContent) {
  sheetTitle.textContent = title;
  sheetBody.innerHTML = htmlContent;
  bindAmountInputs(sheetBody);
}

export function closeSheet() {
  if (!isSheetOpen) return;
  isSheetOpen = false;

  if (document.activeElement && sheetContainer.contains(document.activeElement)) {
    document.activeElement.blur();
  }

  sheetContainer.classList.remove('is-dragging');
  sheetBackdrop.classList.remove('is-dragging');
  sheetContainer.style.transform = '';
  sheetBackdrop.style.opacity = '';

  sheetBackdrop.classList.remove('is-open');
  sheetBackdrop.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('sheet-open');
  document.body.style.overflow = '';

  clearTimeout(sheetCloseTimer);
  sheetCloseTimer = setTimeout(() => {
    if (!isSheetOpen) sheetBody.innerHTML = '';
  }, 330);
}

export function initSheetController() {
  let startY = 0;
  let currentY = 0;
  let startTime = 0;
  let dragging = false;
  let canDragFromBody = false;

  function onStart(clientY, fromHeader) {
    if (!isSheetOpen) return;
    startY = clientY;
    currentY = clientY;
    startTime = performance.now();
    dragging = fromHeader;
    canDragFromBody = !fromHeader && sheetBody.scrollTop <= 0;
    if (dragging) {
      sheetContainer.classList.add('is-dragging');
      sheetBackdrop.classList.add('is-dragging');
    }
  }

  function onMove(clientY, event) {
    if (!isSheetOpen) return;
    const dy = clientY - startY;

    if (!dragging && canDragFromBody) {
      if (dy > 8 && sheetBody.scrollTop <= 0) {
        dragging = true;
        startY = clientY;
        startTime = performance.now();
        sheetContainer.classList.add('is-dragging');
        sheetBackdrop.classList.add('is-dragging');
      } else if (dy < -4) {
        canDragFromBody = false;
        return;
      } else {
        return;
      }
    }

    if (!dragging) return;
    currentY = clientY;
    const clampedDy = Math.max(0, currentY - startY);
    if (clampedDy > 0 && event.cancelable) event.preventDefault();
    sheetContainer.style.transform = `translateY(${clampedDy}px)`;
    sheetBackdrop.style.opacity = String(Math.max(0.15, 1 - clampedDy / 380));
  }

  function onEnd() {
    if (!dragging) {
      canDragFromBody = false;
      return;
    }
    const dy = Math.max(0, currentY - startY);
    const elapsed = Math.max(1, performance.now() - startTime);
    const velocity = dy / elapsed;

    dragging = false;
    canDragFromBody = false;

    if (dy > 95 || (dy > 32 && velocity > 0.45)) {
      closeSheet();
    } else {
      sheetContainer.classList.remove('is-dragging');
      sheetBackdrop.classList.remove('is-dragging');
      sheetContainer.style.transform = '';
      sheetBackdrop.style.opacity = '';
    }
  }

  sheetDragZone.addEventListener('touchstart', (e) => {
    if (e.target.closest('button')) return;
    onStart(e.touches[0].clientY, true);
  }, { passive: true });

  sheetBody.addEventListener('touchstart', (e) => {
    if (e.target.closest('input, select, textarea, .savings-slider')) return;
    onStart(e.touches[0].clientY, false);
  }, { passive: true });

  sheetContainer.addEventListener('touchmove', (e) => {
    if (e.touches.length === 1) onMove(e.touches[0].clientY, e);
  }, { passive: false });

  sheetContainer.addEventListener('touchend', onEnd, { passive: true });
  sheetContainer.addEventListener('touchcancel', onEnd, { passive: true });

  sheetDragZone.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    onStart(e.clientY, true);
    const onMouseMove = (ev) => onMove(ev.clientY, ev);
    const onMouseUp = () => {
      onEnd();
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  });

  document.getElementById('btn-sheet-close').addEventListener('click', closeSheet);
  sheetBackdrop.addEventListener('click', (e) => {
    if (e.target === sheetBackdrop) closeSheet();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isSheetOpen) closeSheet();
  });
}

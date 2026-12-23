import {
  CURRENCY,
  loadState,
  saveState,
  ensureMonthPlan,
  createEmptyState,
  createDemoState,
  exportStateJSON,
  parseImportedJSON,
  getMonthKey,
  formatDateISO,
  uid
} from './storage.js';
import {
  computeMonthMetrics,
  getCurrentPeriodKey,
  getPeriodBounds,
  normalizePayday,
  formatMonthTitle,
  formatMonthNameOnly,
  formatMonthPrep,
  shiftMonthKey,
  formatNumber,
  formatMoney,
  formatShortDate,
  build503020Limits
} from './finance.js';
import {
  renderSegmentedRing,
  renderSplineWave
} from './charts.js';

let state = loadState();
let activeTab = 'overview';
let currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);

let txFilterType = 'all';
let txFilterCategory = 'all';
let txSearchQuery = '';
let analyticsMode = 'month';

const mainEl = document.getElementById('app-main');
const pageTitleEl = document.getElementById('page-title');
const monthNavEl = document.getElementById('month-nav');
const monthLabelEl = document.getElementById('btn-month-label');
const sheetBackdrop = document.getElementById('sheet-backdrop');
const sheetContainer = document.getElementById('sheet-container');
const sheetDragZone = document.getElementById('sheet-drag-zone');
const sheetTitle = document.getElementById('sheet-title');
const sheetBody = document.getElementById('sheet-body');
const toastContainer = document.getElementById('toast-container');
const importFileInput = document.getElementById('import-file-input');

const TAB_TITLES = {
  overview: '',
  plan: 'План',
  analytics: 'Анализ',
  transactions: 'История'
};

const SVG_CHECK = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
const SVG_SEARCH = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.4" y2="16.4"/></svg>`;
const SVG_CLEAR = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function parseAmountValue(raw) {
  const cleaned = String(raw ?? '')
    .replace(/\s+/g, '')
    .replace(',', '.')
    .replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
  const num = parseFloat(normalized);
  if (!Number.isFinite(num)) return NaN;
  return Math.round(num * 100) / 100;
}

function formatInputInitial(val) {
  if (val === null || val === undefined || val === '' || Number(val) === 0) return '';
  const rounded = Math.round(Number(val) * 100) / 100;
  return String(rounded).replace('.', ',');
}

/**
 * Precision BYN amount input with:
 * - Zero placeholder/caret collision
 * - Auto-select on focus so typing cleanly replaces old sum
 * - Instant clear (×) button
 * - Comma & dot decimal support on mobile keypads
 */
function renderAmountField({ id, value = '', placeholder = '0', compact = false, required = false }) {
  const strVal = formatInputInitial(value);
  return `
    <div class="amount-wrap ${compact ? 'amount-wrap-compact' : ''} ${strVal ? 'has-value' : ''}">
      <input
        class="amount-field num"
        id="${id}"
        type="text"
        inputmode="decimal"
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
        placeholder="${esc(placeholder)}"
        value="${esc(strVal)}"
        data-amount-input="1"
        ${required ? 'required' : ''}
      />
      <span class="amount-currency">${CURRENCY}</span>
      <button type="button" class="amount-clear" data-clear-for="${id}" tabindex="-1" aria-label="Очистить">
        ${SVG_CLEAR}
      </button>
    </div>
  `;
}

function bindAmountInputs(root) {
  root.querySelectorAll('[data-amount-input]').forEach((input) => {
    const wrap = input.closest('.amount-wrap');
    input.dataset.origPh = input.getAttribute('placeholder') || '0';

    const syncHasValue = () => {
      if (wrap) wrap.classList.toggle('has-value', input.value.trim().length > 0);
    };

    input.addEventListener('focus', () => {
      // Explicitly clear placeholder in JS as well — iOS Safari ignores CSS :focus::placeholder in some PWA builds
      input.setAttribute('placeholder', '');
      if (input.value === '0' || input.value === '0,00') {
        input.value = '';
        syncHasValue();
      } else if (input.value.length > 0) {
        setTimeout(() => {
          try {
            input.setSelectionRange(0, input.value.length);
          } catch (_) {
            input.select();
          }
        }, 0);
      }
    });

    input.addEventListener('blur', () => {
      if (!input.value.trim()) {
        input.setAttribute('placeholder', input.dataset.origPh || '0');
      }
    });

    input.addEventListener('input', () => {
      // Allow digits, single comma/dot, max 2 decimals
      let v = input.value.replace(/\./g, ',').replace(/[^0-9,]/g, '');
      const commaIdx = v.indexOf(',');
      if (commaIdx !== -1) {
        const intPart = v.slice(0, commaIdx);
        const decPart = v.slice(commaIdx + 1).replace(/,/g, '').slice(0, 2);
        v = `${intPart},${decPart}`;
      }
      if (input.value !== v) {
        input.value = v;
      }
      syncHasValue();
    });

    syncHasValue();
  });

  root.querySelectorAll('[data-clear-for]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = root.querySelector(`#${btn.dataset.clearFor}`);
      if (!target) return;
      target.value = '';
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.focus();
    });
  });
}

function showToast(message) {
  toastContainer.innerHTML = `<div class="toast">${esc(message)}</div>`;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toastContainer.innerHTML = '';
  }, 2200);
}

function applyTheme() {
  const theme = state.settings.theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.getElementById('meta-theme-color');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#F5F5F7' : '#0A0A0C');
}

function persistAndRender() {
  saveState(state);
  render(false);
}

function getCategoryById(id) {
  if (id === 'saving') {
    return { id: 'saving', name: 'Копилка', color: '#FFA94D', type: 'saving' };
  }
  return state.categories.find((c) => c.id === id) || {
    id: 'other', name: 'Прочее', color: '#71717A', type: 'expense'
  };
}

// =========================================================================
// SMOOTH BOTTOM SHEET CONTROLLER + SWIPE-DOWN TO CLOSE
// =========================================================================
let isSheetOpen = false;
let sheetCloseTimer = null;

function openSheet(title, htmlContent) {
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

function updateSheetContent(title, htmlContent) {
  sheetTitle.textContent = title;
  sheetBody.innerHTML = htmlContent;
  bindAmountInputs(sheetBody);
}

function closeSheet() {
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

(function initSheetSwipeGesture() {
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
})();

// =========================================================================
// MAIN RENDER
// =========================================================================
function render(animate = false) {
  applyTheme();
  ensureMonthPlan(state, currentMonthKey);

  const tabTitle = TAB_TITLES[activeTab] || '';
  if (tabTitle) {
    pageTitleEl.hidden = false;
    pageTitleEl.textContent = tabTitle;
    monthNavEl.classList.remove('is-primary');
  } else {
    pageTitleEl.hidden = true;
    pageTitleEl.textContent = '';
    monthNavEl.classList.add('is-primary');
  }

  monthLabelEl.textContent = formatMonthTitle(currentMonthKey, state.settings.payday);

  document.querySelectorAll('.dock-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === activeTab);
  });

  const metrics = computeMonthMetrics(state, currentMonthKey);

  if (animate) {
    mainEl.classList.remove('view-anim');
    void mainEl.offsetWidth;
    mainEl.classList.add('view-anim');
  }

  if (activeTab === 'overview') {
    mainEl.innerHTML = renderOverviewTab(metrics);
  } else if (activeTab === 'plan') {
    mainEl.innerHTML = renderPlanTab(metrics);
  } else if (activeTab === 'analytics') {
    mainEl.innerHTML = renderAnalyticsTab(metrics);
  } else if (activeTab === 'transactions') {
    mainEl.innerHTML = renderTransactionsTab(metrics);
  }
}

// =========================================================================
// TAB 1: OVERVIEW (Clean, zero redundancy, BYN everywhere)
// =========================================================================
function renderOverviewTab(m) {
  const isOverToday = m.mode === 'current' && m.safeTodayLeft < 0;
  const heroVal = m.mode === 'current' ? m.safeTodayLeft : m.mode === 'future' ? m.dailyAllowance : m.flexibleRemaining;
  const heroLabel = m.mode === 'current'
    ? (isOverToday ? 'Перерасход за сегодня' : 'Можно потратить сегодня')
    : m.mode === 'future'
      ? 'Плановый лимит в день'
      : 'Остаток за период';

  const daysText = m.payday > 1 ? `до ЗП ${m.daysRemaining} дн.` : `осталось ${m.daysRemaining} дн.`;
  const heroSub = m.mode === 'current'
    ? `Норма ${formatMoney(Math.max(0, m.dailyAllowance))}/день · ${daysText}`
    : `Свободный бюджет: ${formatMoney(m.flexibleBudget)}`;

  const demoBar = state.isDemo ? `
    <div class="demo-bar">
      <span>Демо-данные в ${CURRENCY}</span>
      <button class="btn btn-primary btn-inline" data-action="start-clean">Начать с нуля</button>
    </div>
  ` : '';

  const billsBlock = m.upcomingBills.length > 0 ? `
    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Ожидают оплаты</h2>
        <button class="text-action" data-action="goto-tab" data-tab="plan">Все</button>
      </div>
      <div class="clean-list">
        ${m.upcomingBills.slice(0, 3).map((b) => `
          <div class="clean-row">
            <div class="row-main">
              <button class="bill-box ${b.paid ? 'paid' : ''}" data-action="toggle-bill" data-id="${b.id}" aria-label="Отметить оплату">
                ${b.paid ? SVG_CHECK : ''}
              </button>
              <div class="row-text">
                <div class="row-title">${esc(b.name)}</div>
                <div class="row-sub">До ${b.day || 1}-го числа</div>
              </div>
            </div>
            <div class="row-amount num">${formatMoney(b.amount)}</div>
          </div>
        `).join('')}
      </div>
    </section>
  ` : '';

  const recentTxs = m.monthTxs.slice(0, 5);
  const periodPrep = formatMonthPrep(m.monthKey, m.payday);
  const spentLabel = m.payday > 1 ? 'Потрачено до ЗП' : `Потрачено в ${periodPrep}`;

  return `
    ${demoBar}

    <section class="surface">
      <div class="hero-top">
        <span>${heroLabel}</span>
        <button class="sync-link" data-action="sync-balance">Обновить баланс</button>
      </div>
      <div class="hero-number num" style="color:${isOverToday ? 'var(--coral)' : 'var(--text-primary)'}">
        ${formatNumber(heroVal)}<span class="unit">${CURRENCY}</span>
      </div>
      <div class="hero-sub">${heroSub}</div>

      <div class="hero-stats">
        <button class="stat-cell-btn" data-action="sync-balance" title="Сверить реальный баланс">
          <div class="stat-label">Баланс</div>
          <div class="stat-val num">${formatMoney(m.currentBalance)}</div>
        </button>
        <div style="padding: 6px 0;">
          <div class="stat-label">${spentLabel}</div>
          <div class="stat-val num">${formatMoney(m.actualExpense)}</div>
        </div>
      </div>
    </section>

    <div class="action-pair">
      <button class="pill-btn pill-btn-solid" data-action="quick-tx" data-type="expense">− Расход</button>
      <button class="pill-btn" data-action="quick-tx" data-type="income">+ Доход</button>
    </div>

    <section class="surface surface-tight">
      <div class="section-header" style="margin-bottom:10px;">
        <h2 class="section-title">Копилка</h2>
        <button class="sync-link" data-action="open-savings-plan">
          ${m.savingsTarget > 0 ? `План ${formatMoney(m.savingsTarget)}` : 'Задать план'}
        </button>
      </div>

      <div class="stash-total num">
        ${formatNumber(m.totalSavingsStash)}<span class="unit">${CURRENCY}</span>
      </div>

      <div class="stash-meta">
        <span>В ${periodPrep}: <strong style="color:var(--text-primary); font-weight:600;" class="num">${formatMoney(m.actualSaved)}</strong>${m.savingsTarget > 0 ? ` из ${formatMoney(m.savingsTarget)}` : ''}</span>
        <span class="num">${m.actualSavingsProgress}%</span>
      </div>

      <div class="progress-line">
        <div class="progress-line-fill" style="width:${Math.min(100, m.actualSavingsProgress)}%; background:var(--amber);"></div>
      </div>

      <div class="stash-actions">
        <button class="subtle-btn" data-action="quick-tx" data-type="saving">+ Отложить</button>
        <button class="subtle-btn" data-action="edit-stash">Уже отложено</button>
      </div>
    </section>

    ${billsBlock}

    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Последние операции</h2>
        <button class="text-action" data-action="goto-tab" data-tab="transactions">Все (${m.monthTxs.length})</button>
      </div>
      ${recentTxs.length === 0 ? `
        <div class="empty-state">Записей пока нет. Добавьте расход или обновите баланс.</div>
      ` : `
        <div class="clean-list">
          ${recentTxs.map((tx) => renderTxRow(tx)).join('')}
        </div>
      `}
    </section>
  `;
}

// =========================================================================
// TAB 2: PLAN
// =========================================================================
function renderPlanTab(m) {
  const unallocated = m.flexibleBudget - m.totalCategoryLimits;
  const paydaySub = m.payday > 1
    ? `Цикл с ${m.payday}-го числа (${m.bounds.shortLabel}, ${m.totalDays} дн.)`
    : 'Календарный месяц (с 1-го числа)';

  return `
    <section class="surface surface-tight clickable" data-action="edit-payday" style="cursor:pointer;">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:12px;">
        <div>
          <div class="section-title" style="margin-bottom:2px;">День зарплаты</div>
          <div style="font-size:12.5px; color:var(--text-secondary);">${paydaySub}</div>
        </div>
        <span class="sync-link">${m.payday}-е число</span>
      </div>
    </section>

    <div class="metric-grid-2">
      <div class="metric-card" data-action="edit-month-core">
        <div class="metric-label">Доход (план)</div>
        <div class="metric-value num">${formatNumber(m.plannedIncome)}<span class="unit">${CURRENCY}</span></div>
        <div class="metric-sub">Факт: ${formatMoney(m.actualIncome)}</div>
      </div>
      <div class="metric-card" data-action="open-savings-plan">
        <div class="metric-label">Отложить (${m.plannedSavingsRate}%)</div>
        <div class="metric-value num">${formatNumber(m.savingsTarget)}<span class="unit">${CURRENCY}</span></div>
        <div class="metric-sub">План с зарплаты</div>
      </div>
    </div>

    <section class="surface surface-tight">
      <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom:12px;">
        <div>
          <div class="section-title" style="margin-bottom:3px;">Свободно на жизнь</div>
          <div style="font-size:12.5px; color:var(--text-secondary);">≈ ${formatMoney(m.flexibleBudget / m.totalDays)} в день</div>
        </div>
        <div class="num" style="font-size:20px; font-weight:700;">${formatMoney(m.flexibleBudget)}</div>
      </div>
      <div class="action-pair">
        <button class="pill-btn" style="height:38px; font-size:12.5px;" data-action="apply-preset" data-mode="503020">План 50/30/20</button>
        <button class="pill-btn" style="height:38px; font-size:12.5px;" data-action="apply-preset" data-mode="saver">Экономия 30%</button>
      </div>
    </section>

    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Обязательные платежи (${formatMoney(m.totalFixedBills)})</h2>
        <button class="text-action" data-action="add-bill">+ Добавить</button>
      </div>
      ${m.fixedBills.length === 0 ? `
        <div class="empty-state">Аренда, коммуналка, подписки — вычитаются из бюджета заранее.</div>
      ` : `
        <div class="clean-list">
          ${m.fixedBills.sort((a, b) => (a.day || 31) - (b.day || 31)).map((b) => `
            <div class="clean-row ${b.paid ? 'is-paid' : ''}">
              <div class="row-main">
                <button class="bill-box ${b.paid ? 'paid' : ''}" data-action="toggle-bill" data-id="${b.id}" aria-label="Оплачено">
                  ${b.paid ? SVG_CHECK : ''}
                </button>
                <div class="row-text" data-action="edit-bill" data-id="${b.id}" style="cursor:pointer; flex:1;">
                  <div class="row-title">${esc(b.name)}</div>
                  <div class="row-sub">${b.day || 1}-е число</div>
                </div>
              </div>
              <div class="row-amount num" data-action="edit-bill" data-id="${b.id}" style="cursor:pointer;">${formatMoney(b.amount)}</div>
            </div>
          `).join('')}
        </div>
      `}
    </section>

    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Лимиты по категориям</h2>
        <span class="num" style="font-size:12px; color:${unallocated < 0 ? 'var(--coral)' : 'var(--text-secondary)'}">
          ${unallocated >= 0 ? `Запас ${formatMoney(unallocated)}` : `Перебор ${formatMoney(Math.abs(unallocated))}`}
        </span>
      </div>
      <div class="clean-list">
        ${m.categoryStats.map((c) => renderCategoryLimitRow(c)).join('')}
      </div>
    </section>

    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Цели накоплений</h2>
        <button class="text-action" data-action="add-goal">+ Цель</button>
      </div>
      ${state.goals.length === 0 ? `
        <div class="empty-state">Создайте цель, чтобы видеть прогресс накоплений.</div>
      ` : `
        <div class="clean-list">
          ${state.goals.map((g) => {
            const pct = g.target > 0 ? Math.min(100, Math.round((g.saved / g.target) * 100)) : 0;
            return `
              <div class="limit-item" data-action="edit-goal" data-id="${g.id}">
                <div class="limit-top">
                  <span class="limit-name">${esc(g.name)}</span>
                  <span class="limit-nums num"><strong>${formatMoney(g.saved)}</strong> / ${formatMoney(g.target)}</span>
                </div>
                <div class="progress-line">
                  <div class="progress-line-fill" style="width:${pct}%; background:var(--amber);"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </section>
  `;
}

// =========================================================================
// TAB 3: ANALYTICS
// =========================================================================
function renderAnalyticsTab(m) {
  const isForecast = analyticsMode === 'forecast';
  const mainVal = isForecast ? m.projectedEndBalance : m.flexibleRemaining;
  const mainLabel = isForecast ? 'Прогноз свободного остатка' : 'Свободный остаток';

  const totalOut = m.actualExpense + m.totalFixedBills;
  const savedVal = isForecast ? Math.max(0, m.projectedTotalSavings) : m.actualSaved;
  const ratioTotal = Math.max(1, m.incomeBase + totalOut + savedVal);
  const incShare = Math.round((m.incomeBase / ratioTotal) * 100);
  const expShare = Math.round((totalOut / ratioTotal) * 100);
  const savShare = Math.max(0, 100 - incShare - expShare);

  const splineStroke = isForecast ? '#8ED1FC' : '#D4FF52';
  const splineBadgeVal = isForecast ? formatMoney(Math.max(0, m.projectedTotalSavings)) : formatMoney(m.actualExpense);
  const periodShort = formatMonthNameOnly(m.monthKey, m.payday);
  const splineTitle = isForecast ? 'Прогноз накоплений' : `Траты (${periodShort.toLowerCase()})`;

  const topLeaks = m.categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 3);

  return `
    <div class="toggle-row">
      <span style="font-size:13px; color:var(--text-secondary);">${periodShort}</span>
      <div class="pill-toggle">
        <button class="pill-toggle-btn ${!isForecast ? 'active' : ''}" data-action="analytics-mode" data-val="month">Факт</button>
        <button class="pill-toggle-btn ${isForecast ? 'active' : ''}" data-action="analytics-mode" data-val="forecast">Прогноз</button>
      </div>
    </div>

    <section class="surface">
      <div class="hero-top">
        <span>${mainLabel}</span>
        <span>Ср. трата ${formatMoney(m.avgDailySpend)}/день</span>
      </div>
      <div class="hero-number num" style="font-size:34px; color:${mainVal < 0 ? 'var(--coral)' : 'var(--text-primary)'}">
        ${formatNumber(mainVal)}<span class="unit">${CURRENCY}</span>
      </div>
      <div class="stacked-bar">
        <div class="stacked-seg" style="width:${incShare}%; background:var(--lime);"></div>
        <div class="stacked-seg" style="width:${expShare}%; background:var(--coral);"></div>
        <div class="stacked-seg" style="width:${savShare}%; background:var(--amber);"></div>
      </div>
      <div class="ratio-stats">
        <div>
          <div class="stat-label">Доходы</div>
          <div class="stat-val num" style="font-size:14.5px;">${formatMoney(m.incomeBase)}</div>
        </div>
        <div>
          <div class="stat-label">Все расходы</div>
          <div class="stat-val num" style="font-size:14.5px;">${formatMoney(totalOut)}</div>
        </div>
        <div>
          <div class="stat-label">Копилка</div>
          <div class="stat-val num" style="font-size:14.5px;">${formatMoney(savedVal)}</div>
        </div>
      </div>
    </section>

    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Структура расходов</h2>
        <span class="num" style="font-size:13px; font-weight:600;">${formatMoney(m.actualExpense)}</span>
      </div>
      ${renderSegmentedRing(m.categoryStats, m.actualExpense)}
    </section>

    <section class="surface surface-tight">
      <div class="section-header" style="margin-bottom:14px;">
        <h2 class="section-title">${splineTitle}</h2>
        <span class="lime-badge num" style="${isForecast ? 'background:var(--sky); color:#0A0A0C;' : ''}">${splineBadgeVal}</span>
      </div>
      ${renderSplineWave(m.splineBuckets, m.splineLabels, splineStroke)}
    </section>

    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Где можно сэкономить (−15%)</h2>
      </div>
      ${topLeaks.length === 0 ? `
        <div class="empty-state">Недостаточно данных за этот месяц.</div>
      ` : `
        <div class="clean-list">
          ${topLeaks.map((c) => {
            const cut15 = Math.round((c.spent * 0.15) * 10) / 10;
            return `
              <div class="clean-row">
                <div class="row-main">
                  <span class="row-bar" style="background:${c.color}"></span>
                  <div class="row-text">
                    <div class="row-title">${esc(c.name)}</div>
                    <div class="row-sub">Экономия ≈ ${formatMoney(cut15)}</div>
                  </div>
                </div>
                <div class="row-amount num">${formatMoney(c.spent)}</div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </section>
  `;
}

// =========================================================================
// TAB 4: TRANSACTIONS
// =========================================================================
function renderTransactionsTab(m) {
  const q = txSearchQuery.trim().toLowerCase();

  const filtered = m.monthTxs.filter((tx) => {
    if (txFilterType === 'expense' && tx.type !== 'expense') return false;
    if (txFilterType === 'income' && tx.type !== 'income') return false;
    if (txFilterCategory !== 'all' && tx.categoryId !== txFilterCategory) return false;
    if (q) {
      const cat = getCategoryById(tx.categoryId);
      const hay = `${tx.note || ''} ${cat.name}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const groups = new Map();
  for (const tx of filtered) {
    if (!groups.has(tx.date)) groups.set(tx.date, []);
    groups.get(tx.date).push(tx);
  }

  let listHtml = '';
  if (filtered.length === 0) {
    listHtml = `<div class="surface empty-state">Операций не найдено.</div>`;
  } else {
    for (const [date, items] of groups.entries()) {
      const dayExpense = items.filter((i) => i.type === 'expense').reduce((s, i) => s + Number(i.amount), 0);
      listHtml += `
        <div class="date-group">
          <div class="date-heading">
            <span>${formatShortDate(date)}</span>
            ${dayExpense > 0 ? `<span class="num">−${formatMoney(dayExpense)}</span>` : ''}
          </div>
          <section class="surface surface-tight">
            <div class="clean-list">
              ${items.map((tx) => renderTxRow(tx)).join('')}
            </div>
          </section>
        </div>
      `;
    }
  }

  const filterCats = state.categories.filter((c) => txFilterType === 'income' ? c.type === 'income' : c.type === 'expense');

  return `
    <div class="segmented">
      <button class="seg-btn ${txFilterType === 'all' ? 'active' : ''}" data-action="tx-filter-type" data-val="all">Все</button>
      <button class="seg-btn ${txFilterType === 'expense' ? 'active' : ''}" data-action="tx-filter-type" data-val="expense">Расходы</button>
      <button class="seg-btn ${txFilterType === 'income' ? 'active' : ''}" data-action="tx-filter-type" data-val="income">Доходы</button>
    </div>

    <div class="search-box">
      ${SVG_SEARCH}
      <input class="search-input" id="tx-search-input" type="search" placeholder="Поиск по заметке или категории" value="${esc(txSearchQuery)}" />
    </div>

    <div class="chip-row">
      <button class="chip ${txFilterCategory === 'all' ? 'active' : ''}" data-action="tx-filter-cat" data-val="all">Все</button>
      ${filterCats.map((c) => `
        <button class="chip ${txFilterCategory === c.id ? 'active' : ''}" data-action="tx-filter-cat" data-val="${c.id}">
          ${esc(c.name)}
        </button>
      `).join('')}
    </div>

    ${listHtml}
  `;
}

// =========================================================================
// SHARED ROWS
// =========================================================================
function renderCategoryLimitRow(c) {
  const fillClass = c.status === 'danger' ? 'danger' : c.status === 'warn' ? 'warn' : '';
  const widthPct = c.limit > 0 ? Math.min(100, c.pct) : (c.spent > 0 ? 100 : 0);

  return `
    <div class="limit-item" data-action="edit-cat-limit" data-id="${c.id}">
      <div class="limit-top">
        <span class="limit-name">${esc(c.name)}</span>
        <span class="limit-nums num">
          <strong>${formatMoney(c.spent)}</strong>${c.limit > 0 ? ` / ${formatMoney(c.limit)}` : ''}
        </span>
      </div>
      <div class="progress-line">
        <div class="progress-line-fill ${fillClass}" style="width:${widthPct}%; ${!fillClass ? `background:${c.color};` : ''}"></div>
      </div>
    </div>
  `;
}

function renderTxRow(tx) {
  const cat = getCategoryById(tx.categoryId);
  const goal = tx.goalId ? state.goals.find((g) => g.id === tx.goalId) : null;
  const title = tx.note?.trim() || (goal ? goal.name : cat.name);
  const subtitle = `${cat.name}, ${formatShortDate(tx.date)}`;
  const prefix = tx.type === 'income' ? '+' : tx.type === 'saving' ? '' : '−';

  return `
    <div class="clean-row clickable" data-action="edit-tx" data-id="${tx.id}">
      <div class="row-main">
        <span class="row-bar" style="background:${cat.color}"></span>
        <div class="row-text">
          <div class="row-title">${esc(title)}</div>
          <div class="row-sub">${esc(subtitle)}</div>
        </div>
      </div>
      <div class="row-amount ${tx.type} num">${prefix}${formatMoney(tx.amount)}</div>
    </div>
  `;
}

// =========================================================================
// SHEETS
// =========================================================================

// 1. Dedicated UX-Canonical Savings Plan Sheet ("План копилки на месяц")
function openSavingsPlanSheet() {
  const plan = ensureMonthPlan(state, currentMonthKey);
  const metrics = computeMonthMetrics(state, currentMonthKey);
  const salaryBase = plan.plannedIncome > 0 ? plan.plannedIncome : metrics.incomeBase;
  const maxSlider = Math.max(2000, Math.round((salaryBase > 0 ? salaryBase * 0.6 : 2000) / 10) * 10);
  const initialSave = plan.savingsTarget || 0;

  openSheet('План копилки на месяц', `
    <form id="savings-plan-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Зарплата / доход за месяц</label>
        ${renderAmountField({ id: 'sp-income', value: salaryBase, placeholder: '0', compact: true })}
      </div>

      <div class="field">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <label class="field-label">Хочу отложить в месяц</label>
          <span class="num" id="sp-pct-label" style="font-size:12.5px; font-weight:600; color:var(--amber);">
            ${salaryBase > 0 ? `${Math.round((initialSave / salaryBase) * 100)}% от дохода` : ''}
          </span>
        </div>
        ${renderAmountField({ id: 'sp-amount', value: initialSave, placeholder: '0' })}
      </div>

      <div class="slider-wrap">
        <input
          type="range"
          id="sp-slider"
          class="savings-slider"
          min="0"
          max="${maxSlider}"
          step="10"
          value="${Math.min(maxSlider, initialSave)}"
        />
        <div class="chip-row">
          <button type="button" class="chip" data-sp-pct="10">10%</button>
          <button type="button" class="chip" data-sp-pct="15">15%</button>
          <button type="button" class="chip" data-sp-pct="20">20%</button>
          <button type="button" class="chip" data-sp-pct="25">25%</button>
          <button type="button" class="chip" data-sp-pct="30">30%</button>
        </div>
      </div>

      <div class="plan-impact-grid">
        <div class="impact-box">
          <div class="impact-label">Накопится за год</div>
          <div class="impact-val num" id="sp-yearly">${formatMoney(initialSave * 12)}</div>
        </div>
        <div class="impact-box">
          <div class="impact-label">Дневной лимит</div>
          <div class="impact-val num" id="sp-daily">${formatMoney(Math.max(0, (salaryBase - initialSave - metrics.totalFixedBills) / metrics.totalDays))}</div>
        </div>
      </div>

      <button class="btn btn-primary" type="submit">Сохранить план</button>
    </form>
  `);

  const incInput = document.getElementById('sp-income');
  const amtInput = document.getElementById('sp-amount');
  const slider = document.getElementById('sp-slider');
  const pctLabel = document.getElementById('sp-pct-label');
  const yearlyEl = document.getElementById('sp-yearly');
  const dailyEl = document.getElementById('sp-daily');

  function updateDerived(syncSlider = true) {
    const inc = Math.max(0, parseAmountValue(incInput.value) || 0);
    const save = Math.max(0, parseAmountValue(amtInput.value) || 0);
    const newMax = Math.max(1000, Math.round((inc > 0 ? inc * 0.65 : 2000) / 10) * 10, Math.ceil(save / 10) * 10);
    slider.max = String(newMax);
    if (syncSlider) slider.value = String(Math.min(newMax, save));

    const pct = inc > 0 ? Math.round((save / inc) * 100) : 0;
    pctLabel.textContent = inc > 0 ? `${pct}% от дохода` : '';
    yearlyEl.textContent = formatMoney(save * 12);
    const flex = Math.max(0, inc - save - metrics.totalFixedBills);
    dailyEl.textContent = `${formatMoney(flex / metrics.totalDays)}/день`;

    sheetBody.querySelectorAll('[data-sp-pct]').forEach((chip) => {
      chip.classList.toggle('active', inc > 0 && Math.abs(pct - Number(chip.dataset.spPct)) <= 1);
    });
  }

  incInput.addEventListener('input', () => updateDerived(true));
  amtInput.addEventListener('input', () => updateDerived(true));

  slider.addEventListener('input', () => {
    const v = Number(slider.value) || 0;
    amtInput.value = v > 0 ? String(v) : '';
    amtInput.closest('.amount-wrap')?.classList.toggle('has-value', v > 0);
    updateDerived(false);
  });

  sheetBody.querySelectorAll('[data-sp-pct]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inc = Math.max(0, parseAmountValue(incInput.value) || 0);
      if (inc <= 0) {
        showToast('Сначала введите доход за месяц');
        incInput.focus();
        return;
      }
      const pct = Number(btn.dataset.spPct);
      const val = Math.round((inc * pct / 100) / 10) * 10;
      amtInput.value = val > 0 ? String(val) : '';
      amtInput.closest('.amount-wrap')?.classList.toggle('has-value', val > 0);
      updateDerived(true);
    });
  });

  updateDerived(true);

  document.getElementById('savings-plan-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const inc = Math.max(0, parseAmountValue(incInput.value) || 0);
    const save = Math.max(0, parseAmountValue(amtInput.value) || 0);
    if (inc > 0) plan.plannedIncome = inc;
    plan.savingsTarget = save;
    state.isDemo = false;
    closeSheet();
    showToast(`План копилки: ${formatMoney(save)}/мес`);
    persistAndRender();
  });
}

// 2. Stable Already-Saved Stash Sheet ("Уже отложено в копилку")
function openStashSheet() {
  const metrics = computeMonthMetrics(state, currentMonthKey);
  const allTimeSavedTxs = Math.round((metrics.totalSavingsStash - (Number(state.stashSaved) || 0)) * 100) / 100;
  let mode = 'add'; // 'add' | 'set'

  function buildHtml() {
    return `
      <div class="segmented" style="grid-template-columns:1fr 1fr;">
        <button type="button" class="seg-btn ${mode === 'add' ? 'active' : ''}" data-stash-mode="add">Добавить сумму</button>
        <button type="button" class="seg-btn ${mode === 'set' ? 'active' : ''}" data-stash-mode="set">Указать всего</button>
      </div>

      <form id="stash-form" style="display:flex; flex-direction:column; gap:14px;">
        <div class="balance-diff-box">
          <span>Сейчас всего в копилке</span>
          <strong class="num">${formatMoney(metrics.totalSavingsStash)}</strong>
        </div>

        <div class="field">
          <label class="field-label">
            ${mode === 'add' ? 'Сколько уже стабильно отложено (добавить)' : 'Итоговая сумма в копилке сейчас'}
          </label>
          ${renderAmountField({
            id: 'stash-amount',
            value: mode === 'set' ? metrics.totalSavingsStash : '',
            placeholder: '0',
            required: true
          })}
          <span style="font-size:12px; color:var(--text-muted); line-height:1.4;">
            Не списывается из бюджета текущего месяца — учитывает деньги, которые уже лежат в копилке.
          </span>
        </div>

        <button class="btn btn-primary" type="submit">
          ${mode === 'add' ? 'Добавить в копилку' : 'Сохранить сумму'}
        </button>
      </form>
    `;
  }

  function bindEvents() {
    sheetBody.querySelectorAll('[data-stash-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mode = btn.dataset.stashMode;
        updateSheetContent('Уже отложено', buildHtml());
        bindEvents();
      });
    });

    document.getElementById('stash-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = parseAmountValue(document.getElementById('stash-amount').value);
      if (Number.isNaN(val) || val < 0) return;

      if (mode === 'add') {
        if (val <= 0) return;
        state.stashSaved = Math.round(((Number(state.stashSaved) || 0) + val) * 100) / 100;
        showToast(`В копилку добавлено ${formatMoney(val)}`);
      } else {
        state.stashSaved = Math.round((val - allTimeSavedTxs) * 100) / 100;
        showToast(`Копилка обновлена: ${formatMoney(val)}`);
      }
      state.isDemo = false;
      closeSheet();
      persistAndRender();
    });
  }

  openSheet('Уже отложено', buildHtml());
  bindEvents();
}

// 3. Instant Balance Sync Sheet ("Обновить баланс")
function openSyncBalanceSheet() {
  const metrics = computeMonthMetrics(state, currentMonthKey);
  const currentBal = metrics.currentBalance;
  const expenseCats = state.categories.filter((c) => c.type === 'expense');
  let pickedCatId = 'other';

  openSheet('Обновить баланс', `
    <form id="sync-balance-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="balance-diff-box">
        <span>По расчёту сейчас</span>
        <strong class="num">${formatMoney(currentBal)}</strong>
      </div>

      <div class="field">
        <label class="field-label">Сколько денег реально есть сейчас</label>
        ${renderAmountField({ id: 'sync-new-balance', value: '', placeholder: '0', required: true })}
      </div>

      <div class="balance-diff-box" id="sync-preview-box">
        <span>Разница</span>
        <strong class="num">Введите текущую сумму</strong>
      </div>

      <div class="field" id="sync-cat-wrap" style="display:none;">
        <label class="field-label">Категория неучтённого расхода</label>
        <div class="chip-row" id="sync-cat-row">
          ${expenseCats.map((c) => `
            <button type="button" class="chip ${c.id === pickedCatId ? 'active' : ''}" data-sync-cat="${c.id}">
              ${esc(c.name)}
            </button>
          `).join('')}
        </div>
      </div>

      <button class="btn btn-primary" type="submit">Обновить баланс</button>
    </form>
  `);

  const inputEl = document.getElementById('sync-new-balance');
  const previewBox = document.getElementById('sync-preview-box');
  const catWrap = document.getElementById('sync-cat-wrap');

  sheetBody.querySelectorAll('[data-sync-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pickedCatId = btn.dataset.syncCat;
      sheetBody.querySelectorAll('[data-sync-cat]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  function refreshPreview() {
    const raw = inputEl.value.trim();
    if (raw === '') {
      previewBox.className = 'balance-diff-box';
      previewBox.innerHTML = `<span>Разница</span><strong class="num">Введите текущую сумму</strong>`;
      catWrap.style.display = 'none';
      return;
    }
    const target = parseAmountValue(raw);
    if (Number.isNaN(target)) return;
    const diff = Math.round((target - currentBal) * 100) / 100;

    if (Math.abs(diff) < 0.01) {
      previewBox.className = 'balance-diff-box';
      previewBox.innerHTML = `<span>Статус</span><strong>Баланс уже совпадает</strong>`;
      catWrap.style.display = 'none';
    } else if (diff < 0) {
      previewBox.className = 'balance-diff-box is-expense';
      previewBox.innerHTML = `<span>Запишется расход</span><strong class="num">−${formatMoney(Math.abs(diff))}</strong>`;
      catWrap.style.display = 'flex';
    } else {
      previewBox.className = 'balance-diff-box is-income';
      previewBox.innerHTML = `<span>Запишется пополнение</span><strong class="num">+${formatMoney(diff)}</strong>`;
      catWrap.style.display = 'none';
    }
  }

  inputEl.addEventListener('input', refreshPreview);

  document.getElementById('sync-balance-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const target = parseAmountValue(inputEl.value);
    if (Number.isNaN(target)) return;

    const diff = Math.round((target - currentBal) * 100) / 100;
    if (Math.abs(diff) < 0.01) {
      closeSheet();
      showToast('Баланс уже актуален');
      return;
    }

    const txDate = metrics.mode === 'current'
      ? formatDateISO(new Date())
      : metrics.bounds.startISO;

    if (diff < 0) {
      state.transactions.push({
        id: uid('tx'),
        type: 'expense',
        amount: Math.abs(diff),
        categoryId: pickedCatId,
        date: txDate,
        note: 'Корректировка баланса',
        isAdjustment: true
      });
    } else {
      state.transactions.push({
        id: uid('tx'),
        type: 'income',
        amount: diff,
        categoryId: 'other_inc',
        date: txDate,
        note: 'Корректировка баланса',
        isAdjustment: true
      });
    }

    state.isDemo = false;
    closeSheet();
    showToast(`Баланс обновлён: ${formatMoney(target)}`);
    persistAndRender();
  });
}

// 4. Add / Edit Transaction Sheet
function openTxSheet({ type = 'expense', tx = null } = {}) {
  const isEdit = Boolean(tx);
  let activeType = tx ? tx.type : type;
  let selectedCatId = tx ? tx.categoryId : null;
  let selectedGoalId = tx?.goalId || (state.goals[0]?.id || '');
  let draftAmount = tx ? tx.amount : '';
  let draftNote = tx?.note || '';
  const bounds = getPeriodBounds(currentMonthKey, state.settings.payday);
  const todayISO = formatDateISO(new Date());
  let draftDate = tx?.date || (
    todayISO >= bounds.startISO && todayISO <= bounds.endISO
      ? todayISO
      : bounds.startISO
  );

  function buildFormHtml() {
    const cats = state.categories.filter((c) => c.type === activeType);
    if (activeType !== 'saving' && (!selectedCatId || !cats.some((c) => c.id === selectedCatId))) {
      selectedCatId = cats[0]?.id || 'other';
    }

    const catOrGoalBlock = activeType === 'saving'
      ? `
        <div class="field">
          <label class="field-label">Цель накопления</label>
          <select class="select" id="tx-goal">
            ${state.goals.length === 0
              ? '<option value="">Общая копилка</option>'
              : state.goals.map((g) => `<option value="${g.id}" ${g.id === selectedGoalId ? 'selected' : ''}>${esc(g.name)} (${formatMoney(g.saved)})</option>`).join('')
            }
          </select>
        </div>
      `
      : `
        <div class="field">
          <label class="field-label">Категория</label>
          <div class="cat-grid">
            ${cats.map((c) => `
              <button type="button" class="cat-tile ${c.id === selectedCatId ? 'active' : ''}" data-pick-cat="${c.id}">
                ${esc(c.name)}
              </button>
            `).join('')}
          </div>
        </div>
      `;

    return `
      <div class="segmented">
        <button type="button" class="seg-btn ${activeType === 'expense' ? 'active' : ''}" data-pick-type="expense">Расход</button>
        <button type="button" class="seg-btn ${activeType === 'income' ? 'active' : ''}" data-pick-type="income">Доход</button>
        <button type="button" class="seg-btn ${activeType === 'saving' ? 'active' : ''}" data-pick-type="saving">В копилку</button>
      </div>

      <form id="tx-form" style="display:flex; flex-direction:column; gap:14px;">
        <div class="field">
          <label class="field-label">Сумма</label>
          ${renderAmountField({ id: 'tx-amount', value: draftAmount, placeholder: '0', required: true })}
        </div>

        ${catOrGoalBlock}

        <div class="btn-row">
          <div class="field">
            <label class="field-label">Дата</label>
            <input class="input" id="tx-date" type="date" value="${esc(draftDate)}" required />
          </div>
          <div class="field">
            <label class="field-label">Заметка</label>
            <input class="input" id="tx-note" type="text" placeholder="Комментарий" value="${esc(draftNote)}" />
          </div>
        </div>

        <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить' : 'Добавить'}</button>
        ${isEdit ? `<button class="btn btn-danger" type="button" id="btn-delete-tx">Удалить операцию</button>` : ''}
      </form>
    `;
  }

  function bindFormEvents() {
    sheetBody.querySelectorAll('[data-pick-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const parsed = parseAmountValue(document.getElementById('tx-amount')?.value);
        draftAmount = Number.isNaN(parsed) ? '' : parsed;
        draftNote = document.getElementById('tx-note')?.value || '';
        draftDate = document.getElementById('tx-date')?.value || draftDate;
        activeType = btn.dataset.pickType;
        updateSheetContent(isEdit ? 'Изменить операцию' : 'Новая операция', buildFormHtml());
        bindFormEvents();
      });
    });

    sheetBody.querySelectorAll('[data-pick-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCatId = btn.dataset.pickCat;
        sheetBody.querySelectorAll('[data-pick-cat]').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    document.getElementById('tx-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = parseAmountValue(document.getElementById('tx-amount').value);
      const date = document.getElementById('tx-date').value;
      const note = document.getElementById('tx-note').value.trim();
      const goalEl = document.getElementById('tx-goal');
      const goalId = activeType === 'saving' && goalEl ? goalEl.value : undefined;
      if (Number.isNaN(amount) || amount <= 0) return;

      if (isEdit) {
        if (tx.type === 'saving' && tx.goalId) {
          const oldGoal = state.goals.find((g) => g.id === tx.goalId);
          if (oldGoal) oldGoal.saved = Math.max(0, Math.round(((oldGoal.saved || 0) - Number(tx.amount)) * 100) / 100);
        }
        tx.type = activeType;
        tx.amount = amount;
        tx.categoryId = activeType === 'saving' ? 'saving' : selectedCatId;
        tx.goalId = goalId;
        tx.date = date;
        tx.note = note;
        if (tx.type === 'saving' && tx.goalId) {
          const newGoal = state.goals.find((g) => g.id === tx.goalId);
          if (newGoal) newGoal.saved = Math.round(((newGoal.saved || 0) + amount) * 100) / 100;
        }
        showToast('Сохранено');
      } else {
        state.transactions.push({
          id: uid('tx'),
          type: activeType,
          amount,
          categoryId: activeType === 'saving' ? 'saving' : selectedCatId,
          goalId,
          date,
          note
        });
        if (activeType === 'saving' && goalId) {
          const g = state.goals.find((x) => x.id === goalId);
          if (g) g.saved = Math.round(((g.saved || 0) + amount) * 100) / 100;
        }
        state.isDemo = false;
        showToast(activeType === 'saving' ? 'Отложено в копилку' : 'Добавлено');
      }

      closeSheet();
      persistAndRender();
    });

    const delBtn = document.getElementById('btn-delete-tx');
    if (delBtn && isEdit) {
      delBtn.addEventListener('click', () => {
        if (tx.type === 'saving' && tx.goalId) {
          const g = state.goals.find((x) => x.id === tx.goalId);
          if (g) g.saved = Math.max(0, Math.round(((g.saved || 0) - Number(tx.amount)) * 100) / 100);
        }
        state.transactions = state.transactions.filter((x) => x.id !== tx.id);
        closeSheet();
        showToast('Удалено');
        persistAndRender();
      });
    }
  }

  openSheet(isEdit ? 'Изменить операцию' : 'Новая операция', buildFormHtml());
  bindFormEvents();
}

// 5. Monthly Income & Savings Target
function openMonthCoreSheet() {
  const plan = ensureMonthPlan(state, currentMonthKey);

  openSheet(formatMonthTitle(currentMonthKey, state.settings.payday), `
    <form id="core-plan-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Плановый доход за месяц</label>
        ${renderAmountField({ id: 'plan-income', value: plan.plannedIncome, placeholder: '0', required: true })}
      </div>
      <div class="field">
        <label class="field-label">Отложить в копилку с дохода</label>
        ${renderAmountField({ id: 'plan-savings', value: plan.savingsTarget, placeholder: '0', compact: true })}
        <div class="chip-row" style="margin-top:4px;">
          <button type="button" class="chip" data-save-pct="10">10%</button>
          <button type="button" class="chip" data-save-pct="15">15%</button>
          <button type="button" class="chip" data-save-pct="20">20%</button>
          <button type="button" class="chip" data-save-pct="30">30%</button>
        </div>
      </div>
      <button class="btn btn-primary" type="submit">Сохранить план</button>
    </form>
  `);

  sheetBody.querySelectorAll('[data-save-pct]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inc = Math.max(0, parseAmountValue(document.getElementById('plan-income').value) || 0);
      const pct = Number(btn.dataset.savePct);
      const targetEl = document.getElementById('plan-savings');
      const val = Math.round((inc * pct / 100) / 10) * 10;
      targetEl.value = val > 0 ? String(val) : '';
      targetEl.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });

  document.getElementById('core-plan-form').addEventListener('submit', (e) => {
    e.preventDefault();
    plan.plannedIncome = Math.max(0, parseAmountValue(document.getElementById('plan-income').value) || 0);
    plan.savingsTarget = Math.max(0, parseAmountValue(document.getElementById('plan-savings').value) || 0);
    state.isDemo = false;
    closeSheet();
    showToast('План обновлён');
    persistAndRender();
  });
}

// 6. Fixed Bill Sheet
function openBillSheet(bill = null) {
  const plan = ensureMonthPlan(state, currentMonthKey);
  const isEdit = Boolean(bill);

  openSheet(isEdit ? 'Платёж' : 'Обязательный платёж', `
    <form id="bill-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Название</label>
        <input class="input" id="bill-name" type="text" placeholder="Аренда, коммуналка, связь" value="${esc(bill?.name || '')}" required />
      </div>
      <div class="btn-row">
        <div class="field">
          <label class="field-label">Сумма</label>
          ${renderAmountField({ id: 'bill-amount', value: bill?.amount || '', placeholder: '0', compact: true, required: true })}
        </div>
        <div class="field">
          <label class="field-label">День оплаты</label>
          <input class="input num" id="bill-day" type="text" inputmode="numeric" value="${bill?.day || 10}" required />
        </div>
      </div>
      <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить' : 'Добавить'}</button>
      ${isEdit ? `<button class="btn btn-danger" type="button" id="btn-del-bill">Удалить платёж</button>` : ''}
    </form>
  `);

  document.getElementById('bill-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('bill-name').value.trim();
    const amount = parseAmountValue(document.getElementById('bill-amount').value);
    const day = Math.max(1, Math.min(31, parseInt(document.getElementById('bill-day').value, 10) || 1));
    if (!name || Number.isNaN(amount) || amount <= 0) return;

    if (isEdit) {
      bill.name = name;
      bill.amount = amount;
      bill.day = day;
      showToast('Обновлено');
    } else {
      plan.fixedBills.push({ id: uid('bill'), name, amount, day, paid: false });
      showToast('Платёж добавлен');
    }
    state.isDemo = false;
    closeSheet();
    persistAndRender();
  });

  const delBtn = document.getElementById('btn-del-bill');
  if (delBtn && isEdit) {
    delBtn.addEventListener('click', () => {
      plan.fixedBills = plan.fixedBills.filter((b) => b.id !== bill.id);
      closeSheet();
      showToast('Удалено');
      persistAndRender();
    });
  }
}

// 7. Category Limit Sheet
function openCategoryLimitSheet(catId) {
  const cat = getCategoryById(catId);
  const plan = ensureMonthPlan(state, currentMonthKey);
  const currentLimit = plan.categoryLimits[catId] || '';

  openSheet(`Лимит — ${cat.name}`, `
    <form id="cat-limit-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Лимит на месяц</label>
        ${renderAmountField({ id: 'cat-limit-val', value: currentLimit, placeholder: '0' })}
        <span style="font-size:12px; color:var(--text-muted);">Оставьте пустым, чтобы убрать лимит.</span>
      </div>
      <button class="btn btn-primary" type="submit">Сохранить</button>
    </form>
  `);

  document.getElementById('cat-limit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = Math.max(0, parseAmountValue(document.getElementById('cat-limit-val').value) || 0);
    plan.categoryLimits[catId] = val;
    closeSheet();
    showToast('Лимит сохранён');
    persistAndRender();
  });
}

// 8. Savings Goal Sheet
function openGoalSheet(goal = null) {
  const isEdit = Boolean(goal);

  openSheet(isEdit ? 'Цель накоплений' : 'Новая цель', `
    <form id="goal-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Название</label>
        <input class="input" id="goal-name" type="text" placeholder="Подушка безопасности, отпуск" value="${esc(goal?.name || '')}" required />
      </div>
      <div class="btn-row">
        <div class="field">
          <label class="field-label">Цель</label>
          ${renderAmountField({ id: 'goal-target', value: goal?.target || '', placeholder: '0', compact: true, required: true })}
        </div>
        <div class="field">
          <label class="field-label">Отложено</label>
          ${renderAmountField({ id: 'goal-saved', value: goal?.saved ?? '', placeholder: '0', compact: true })}
        </div>
      </div>
      <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить' : 'Создать цель'}</button>
      ${isEdit ? `<button class="btn btn-danger" type="button" id="btn-del-goal">Удалить цель</button>` : ''}
    </form>
  `);

  document.getElementById('goal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('goal-name').value.trim();
    const target = parseAmountValue(document.getElementById('goal-target').value);
    const saved = Math.max(0, parseAmountValue(document.getElementById('goal-saved').value) || 0);
    if (!name || Number.isNaN(target) || target <= 0) return;

    if (isEdit) {
      goal.name = name;
      goal.target = target;
      goal.saved = saved;
      showToast('Обновлено');
    } else {
      state.goals.push({ id: uid('goal'), name, target, saved });
      showToast('Цель создана');
    }
    closeSheet();
    persistAndRender();
  });

  const delBtn = document.getElementById('btn-del-goal');
  if (delBtn && isEdit) {
    delBtn.addEventListener('click', () => {
      state.goals = state.goals.filter((g) => g.id !== goal.id);
      closeSheet();
      showToast('Удалено');
      persistAndRender();
    });
  }
}

// 9. Payday Selector Sheet ("День зарплаты")
function openPaydaySheet() {
  const currentPd = normalizePayday(state.settings.payday);
  const presets = [
    { day: 1, label: '1-е (месяц)' },
    { day: 5, label: '5-е' },
    { day: 10, label: '10-е' },
    { day: 15, label: '15-е' },
    { day: 20, label: '20-е' },
    { day: 25, label: '25-е' }
  ];

  openSheet('День зарплаты', `
    <form id="payday-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Быстрый выбор числа</label>
        <div class="chip-row" style="flex-wrap:wrap;">
          ${presets.map((p) => `
            <button type="button" class="chip ${p.day === currentPd ? 'active' : ''}" data-pick-payday="${p.day}">
              ${p.label}
            </button>
          `).join('')}
        </div>
      </div>

      <div class="field">
        <label class="field-label">Или укажите любое число месяца (1–31)</label>
        <input class="input num" id="payday-input" type="text" inputmode="numeric" value="${currentPd}" required />
      </div>

      <div class="balance-diff-box" id="payday-preview">
        <span>Текущий период</span>
        <strong class="num"></strong>
      </div>

      <button class="btn btn-primary" type="submit">Применить цикл</button>
    </form>
  `);

  const pdInput = document.getElementById('payday-input');
  const preview = document.getElementById('payday-preview');

  function refreshPreview() {
    const pd = normalizePayday(pdInput.value);
    const pk = getCurrentPeriodKey(new Date(), pd);
    const b = getPeriodBounds(pk, pd);
    preview.innerHTML = `<span>Текущий период</span><strong class="num">${b.label} (${b.totalDays} дн.)</strong>`;
    sheetBody.querySelectorAll('[data-pick-payday]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.pickPayday) === pd);
    });
  }

  pdInput.addEventListener('focus', () => {
    setTimeout(() => {
      try { pdInput.setSelectionRange(0, pdInput.value.length); } catch (_) { pdInput.select(); }
    }, 0);
  });

  pdInput.addEventListener('input', () => {
    pdInput.value = pdInput.value.replace(/[^0-9]/g, '').slice(0, 2);
    refreshPreview();
  });

  sheetBody.querySelectorAll('[data-pick-payday]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pdInput.value = btn.dataset.pickPayday;
      refreshPreview();
    });
  });

  refreshPreview();

  document.getElementById('payday-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const pd = normalizePayday(pdInput.value);
    state.settings.payday = pd;
    currentMonthKey = getCurrentPeriodKey(new Date(), pd);
    closeSheet();
    showToast(pd === 1 ? 'Расчёт по календарному месяцу' : `Цикл от ЗП: с ${pd}-го числа`);
    persistAndRender();
  });
}

// 10. Settings Sheet
function openSettingsSheet() {
  let armedWipe = false;

  function buildSettingsHtml() {
    const isDark = state.settings.theme !== 'light';
    const pd = normalizePayday(state.settings.payday);
    return `
      <div class="field">
        <label class="field-label">Расчётный период (от ЗП до ЗП)</label>
        <button type="button" class="btn btn-secondary" id="btn-open-payday" style="justify-content:space-between; padding:0 16px;">
          <span>День зарплаты</span>
          <span class="num" style="color:var(--text-secondary);">${pd === 1 ? '1-е (месяц)' : `${pd}-е число`}</span>
        </button>
      </div>

      <div class="field">
        <label class="field-label">Тема</label>
        <div class="segmented" style="grid-template-columns:1fr 1fr;">
          <button type="button" class="seg-btn ${isDark ? 'active' : ''}" data-set-theme="dark">Тёмная</button>
          <button type="button" class="seg-btn ${!isDark ? 'active' : ''}" data-set-theme="light">Светлая</button>
        </div>
      </div>

      <div class="field">
        <label class="field-label">Резервная копия (хранится на устройстве)</label>
        <div class="btn-row">
          <button type="button" class="btn btn-secondary" id="btn-export-json">Экспорт JSON</button>
          <button type="button" class="btn btn-secondary" id="btn-import-json">Импорт JSON</button>
        </div>
      </div>

      <div class="field">
        <label class="field-label">Управление данными</label>
        <div class="btn-row">
          <button type="button" class="btn btn-secondary" id="btn-load-demo">Демо (${CURRENCY})</button>
          <button type="button" class="btn btn-danger" id="btn-wipe-all">${armedWipe ? 'Точно удалить?' : 'Очистить всё'}</button>
        </div>
      </div>
    `;
  }

  function bindSettingsEvents() {
    document.getElementById('btn-open-payday').addEventListener('click', () => {
      openPaydaySheet();
    });

    sheetBody.querySelectorAll('[data-set-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.theme = btn.dataset.setTheme;
        persistAndRender();
        updateSheetContent('Настройки', buildSettingsHtml());
        bindSettingsEvents();
      });
    });

    document.getElementById('btn-export-json').addEventListener('click', () => {
      exportStateJSON(state);
      showToast('Резервная копия скачана');
    });

    document.getElementById('btn-import-json').addEventListener('click', () => {
      importFileInput.click();
    });

    document.getElementById('btn-load-demo').addEventListener('click', () => {
      state = createDemoState();
      currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);
      closeSheet();
      showToast(`Загружен пример в ${CURRENCY}`);
      persistAndRender();
    });

    document.getElementById('btn-wipe-all').addEventListener('click', () => {
      if (!armedWipe) {
        armedWipe = true;
        updateSheetContent('Настройки', buildSettingsHtml());
        bindSettingsEvents();
        return;
      }
      state = createEmptyState();
      currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);
      closeSheet();
      showToast('Данные очищены');
      persistAndRender();
    });
  }

  openSheet('Настройки', buildSettingsHtml());
  bindSettingsEvents();
}

// =========================================================================
// EVENTS
// =========================================================================
document.getElementById('btn-prev-month').addEventListener('click', () => {
  currentMonthKey = shiftMonthKey(currentMonthKey, -1);
  render(true);
});

document.getElementById('btn-next-month').addEventListener('click', () => {
  currentMonthKey = shiftMonthKey(currentMonthKey, 1);
  render(true);
});

document.getElementById('btn-month-label').addEventListener('click', () => {
  currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);
  render(true);
});

document.getElementById('btn-open-settings').addEventListener('click', openSettingsSheet);
document.getElementById('btn-quick-add').addEventListener('click', () => openTxSheet({ type: 'expense' }));

document.querySelectorAll('.dock-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.tab === activeTab) return;
    activeTab = btn.dataset.tab;
    render(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
});

document.getElementById('btn-sheet-close').addEventListener('click', closeSheet);
sheetBackdrop.addEventListener('click', (e) => {
  if (e.target === sheetBackdrop) closeSheet();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isSheetOpen) closeSheet();
});

importFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      state = parseImportedJSON(String(reader.result));
      closeSheet();
      showToast('Данные восстановлены');
      persistAndRender();
    } catch (err) {
      showToast(err.message || 'Неверный формат файла');
    } finally {
      importFileInput.value = '';
    }
  };
  reader.readAsText(file);
});

mainEl.addEventListener('click', (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  if (action === 'sync-balance') {
    openSyncBalanceSheet();
  } else if (action === 'edit-payday') {
    openPaydaySheet();
  } else if (action === 'open-savings-plan') {
    openSavingsPlanSheet();
  } else if (action === 'edit-stash') {
    openStashSheet();
  } else if (action === 'quick-tx') {
    openTxSheet({ type: target.dataset.type || 'expense' });
  } else if (action === 'goto-tab') {
    activeTab = target.dataset.tab;
    render(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
  } else if (action === 'start-clean') {
    state = createEmptyState();
    currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);
    activeTab = 'overview';
    persistAndRender();
    openSavingsPlanSheet();
  } else if (action === 'edit-tx') {
    const tx = state.transactions.find((t) => t.id === target.dataset.id);
    if (tx) openTxSheet({ tx });
  } else if (action === 'toggle-bill') {
    const plan = ensureMonthPlan(state, currentMonthKey);
    const bill = plan.fixedBills.find((b) => b.id === target.dataset.id);
    if (bill) {
      bill.paid = !bill.paid;
      showToast(bill.paid ? `Оплачено: ${bill.name}` : `Снята отметка: ${bill.name}`);
      persistAndRender();
    }
  } else if (action === 'add-bill') {
    openBillSheet();
  } else if (action === 'edit-bill') {
    const plan = ensureMonthPlan(state, currentMonthKey);
    const bill = plan.fixedBills.find((b) => b.id === target.dataset.id);
    if (bill) openBillSheet(bill);
  } else if (action === 'edit-month-core') {
    openMonthCoreSheet();
  } else if (action === 'edit-cat-limit') {
    openCategoryLimitSheet(target.dataset.id);
  } else if (action === 'apply-preset') {
    const plan = ensureMonthPlan(state, currentMonthKey);
    if (!plan.plannedIncome || plan.plannedIncome <= 0) {
      showToast('Сначала укажите доход');
      openSavingsPlanSheet();
      return;
    }
    const fixedTotal = plan.fixedBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
    const ratio = target.dataset.mode === 'saver' ? 0.30 : 0.20;
    const auto = build503020Limits(plan.plannedIncome, fixedTotal, ratio);
    plan.savingsTarget = auto.savingsTarget;
    plan.categoryLimits = auto.categoryLimits;
    showToast(target.dataset.mode === 'saver' ? 'Применён план экономии 30%' : 'Применён план 50/30/20');
    persistAndRender();
  } else if (action === 'add-goal') {
    openGoalSheet();
  } else if (action === 'edit-goal') {
    const g = state.goals.find((x) => x.id === target.dataset.id);
    if (g) openGoalSheet(g);
  } else if (action === 'tx-filter-type') {
    txFilterType = target.dataset.val;
    txFilterCategory = 'all';
    render(false);
  } else if (action === 'tx-filter-cat') {
    txFilterCategory = target.dataset.val;
    render(false);
  } else if (action === 'analytics-mode') {
    analyticsMode = target.dataset.val;
    render(false);
  }
});

mainEl.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'tx-search-input') {
    txSearchQuery = e.target.value;
    const cursorPos = e.target.selectionStart;
    render(false);
    const newInput = document.getElementById('tx-search-input');
    if (newInput) {
      newInput.focus();
      newInput.setSelectionRange(cursorPos, cursorPos);
    }
  }
});

if ('serviceWorker' in navigator) {
  let reloadedForSw = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadedForSw) return;
    reloadedForSw = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.update().catch(() => {});
    }).catch(() => {});
  });
}

render(false);

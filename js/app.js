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
  formatMonthTitle,
  formatMonthNameOnly,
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
let currentMonthKey = getMonthKey(new Date());

let txFilterType = 'all';
let txFilterCategory = 'all';
let txSearchQuery = '';
let analyticsMode = 'month';

const mainEl = document.getElementById('app-main');
const pageTitleEl = document.getElementById('page-title');
const monthLabelEl = document.getElementById('btn-month-label');
const sheetBackdrop = document.getElementById('sheet-backdrop');
const sheetContainer = document.getElementById('sheet-container');
const sheetDragZone = document.getElementById('sheet-drag-zone');
const sheetTitle = document.getElementById('sheet-title');
const sheetBody = document.getElementById('sheet-body');
const toastContainer = document.getElementById('toast-container');
const importFileInput = document.getElementById('import-file-input');

const TAB_TITLES = {
  overview: 'Обзор',
  plan: 'План',
  analytics: 'Анализ',
  transactions: 'История'
};

const SVG_CHECK = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
const SVG_SEARCH = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.4" y2="16.4"/></svg>`;

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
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

  // Reset any leftover drag inline transforms
  sheetContainer.classList.remove('is-dragging');
  sheetBackdrop.classList.remove('is-dragging');
  sheetContainer.style.transform = '';
  sheetBackdrop.style.opacity = '';

  if (!isSheetOpen) {
    isSheetOpen = true;
    document.body.classList.add('sheet-open');
    document.body.style.overflow = 'hidden';
    sheetBackdrop.setAttribute('aria-hidden', 'false');
    // Trigger CSS transition cleanly on next frame
    requestAnimationFrame(() => {
      sheetBackdrop.classList.add('is-open');
    });
  }
}

function updateSheetContent(title, htmlContent) {
  sheetTitle.textContent = title;
  sheetBody.innerHTML = htmlContent;
}

function closeSheet() {
  if (!isSheetOpen) return;
  isSheetOpen = false;

  // Dismiss mobile keyboard if any input inside sheet was focused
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
    if (!isSheetOpen) {
      sheetBody.innerHTML = '';
    }
  }, 330);
}

// Swipe-down gesture (works on handle, header, and top of scrollable body)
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
    if (clampedDy > 0 && event.cancelable) {
      event.preventDefault();
    }
    sheetContainer.style.transform = `translateY(${clampedDy}px)`;
    const ratio = Math.max(0.15, 1 - clampedDy / 380);
    sheetBackdrop.style.opacity = String(ratio);
  }

  function onEnd() {
    if (!dragging) {
      canDragFromBody = false;
      return;
    }
    const dy = Math.max(0, currentY - startY);
    const elapsed = Math.max(1, performance.now() - startTime);
    const velocity = dy / elapsed; // px per ms

    dragging = false;
    canDragFromBody = false;

    if (dy > 95 || (dy > 32 && velocity > 0.45)) {
      closeSheet();
    } else {
      // Spring smoothly back to open state
      sheetContainer.classList.remove('is-dragging');
      sheetBackdrop.classList.remove('is-dragging');
      sheetContainer.style.transform = '';
      sheetBackdrop.style.opacity = '';
    }
  }

  // Touch events for mobile Safari / Chrome
  sheetDragZone.addEventListener('touchstart', (e) => {
    if (e.target.closest('button')) return;
    onStart(e.touches[0].clientY, true);
  }, { passive: true });

  sheetBody.addEventListener('touchstart', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    onStart(e.touches[0].clientY, false);
  }, { passive: true });

  sheetContainer.addEventListener('touchmove', (e) => {
    if (e.touches.length === 1) onMove(e.touches[0].clientY, e);
  }, { passive: false });

  sheetContainer.addEventListener('touchend', onEnd, { passive: true });
  sheetContainer.addEventListener('touchcancel', onEnd, { passive: true });

  // Mouse drag support on drag handle/header for desktop testing
  sheetDragZone.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    onStart(e.clientY, true);
    const handleMouseMove = (ev) => onMove(ev.clientY, ev);
    const handleMouseUp = () => {
      onEnd();
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  });
})();

// =========================================================================
// MAIN RENDER
// =========================================================================
function render(animate = false) {
  applyTheme();
  ensureMonthPlan(state, currentMonthKey);

  pageTitleEl.textContent = TAB_TITLES[activeTab] || 'Обзор';
  monthLabelEl.textContent = formatMonthTitle(currentMonthKey);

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
// TAB 1: OVERVIEW
// =========================================================================
function renderOverviewTab(m) {
  const isOverToday = m.mode === 'current' && m.safeTodayLeft < 0;
  const heroVal = m.mode === 'current' ? m.safeTodayLeft : m.mode === 'future' ? m.dailyAllowance : m.flexibleRemaining;
  const heroLabel = m.mode === 'current'
    ? (isOverToday ? 'Перерасход за сегодня' : 'Можно потратить сегодня')
    : m.mode === 'future'
      ? 'Плановый лимит в день'
      : 'Остаток за месяц';

  const heroSub = m.mode === 'current'
    ? `Норма ${formatMoney(Math.max(0, m.dailyAllowance))}/день · сегодня −${formatMoney(m.spentToday)}`
    : `Свободный бюджет: ${formatMoney(m.flexibleBudget)}`;

  const demoBar = state.isDemo ? `
    <div class="demo-bar">
      <span>Демо-данные в BYN</span>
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
          <div class="stat-label">Баланс сейчас</div>
          <div class="stat-val num">${formatMoney(m.currentBalance)}</div>
        </button>
        <div>
          <div class="stat-label">Остаток мес.</div>
          <div class="stat-val num">${formatMoney(m.flexibleRemaining)}</div>
        </div>
        <div>
          <div class="stat-label">Потрачено</div>
          <div class="stat-val num">${formatMoney(m.actualExpense)}</div>
        </div>
      </div>
    </section>

    <div class="action-pair">
      <button class="pill-btn pill-btn-solid" data-action="quick-tx" data-type="expense">− Расход</button>
      <button class="pill-btn" data-action="quick-tx" data-type="income">+ Доход</button>
    </div>

    <section class="surface surface-tight">
      <div class="section-header" style="margin-bottom:8px;">
        <h2 class="section-title">Копилка за месяц</h2>
        <button class="text-action" data-action="quick-tx" data-type="saving">Отложить</button>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom:10px;">
        <span class="num" style="font-size:16px; font-weight:600;">${formatMoney(m.actualSaved)} <span style="font-size:13px; font-weight:400; color:var(--text-secondary);">из ${formatMoney(m.savingsTarget)}</span></span>
        <span class="num" style="font-size:13px; color:var(--text-secondary);">${m.actualSavingsProgress}%</span>
      </div>
      <div class="progress-line">
        <div class="progress-line-fill" style="width:${Math.min(100, m.actualSavingsProgress)}%; background:var(--amber);"></div>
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

  return `
    <div class="metric-grid-2">
      <div class="metric-card" data-action="edit-month-core">
        <div class="metric-label">Доход (план)</div>
        <div class="metric-value num">${formatNumber(m.plannedIncome)}<span class="unit">${CURRENCY}</span></div>
        <div class="metric-sub">Факт: ${formatMoney(m.actualIncome)}</div>
      </div>
      <div class="metric-card" data-action="edit-month-core">
        <div class="metric-label">В копилку (${m.plannedSavingsRate}%)</div>
        <div class="metric-value num">${formatNumber(m.savingsTarget)}<span class="unit">${CURRENCY}</span></div>
        <div class="metric-sub">Откладываем сразу</div>
      </div>
    </div>

    <section class="surface surface-tight">
      <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom:12px;">
        <div>
          <div class="section-title" style="margin-bottom:3px;">Свободно на жизнь</div>
          <div style="font-size:12.5px; color:var(--text-secondary);">≈ ${formatMoney(m.flexibleBudget / m.totalDays)} в день</div>
        </div>
        <div class="num" style="font-size:21px; font-weight:700;">${formatMoney(m.flexibleBudget)}</div>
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
  const splineTitle = isForecast ? 'Прогноз накоплений' : `Траты за ${formatMonthNameOnly(m.monthKey).toLowerCase()}`;

  const topLeaks = m.categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 3);

  return `
    <div class="toggle-row">
      <span style="font-size:13px; color:var(--text-secondary);">${formatMonthNameOnly(m.monthKey)}</span>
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
          <div class="stat-val num">${formatMoney(m.incomeBase)}</div>
        </div>
        <div>
          <div class="stat-label">Все расходы</div>
          <div class="stat-val num">${formatMoney(totalOut)}</div>
        </div>
        <div>
          <div class="stat-label">Копилка</div>
          <div class="stat-val num">${formatMoney(savedVal)}</div>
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

// Instant Balance Sync Sheet ("Сверить / Обновить баланс")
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
        <label class="field-label">Сколько денег реально есть сейчас (${CURRENCY})</label>
        <input
          class="input amount-input num"
          id="sync-new-balance"
          type="number"
          inputmode="decimal"
          step="0.01"
          placeholder="${currentBal.toFixed(2).replace(/\.00$/, '')}"
          required
        />
      </div>

      <div class="balance-diff-box" id="sync-preview-box">
        <span>Разница</span>
        <strong class="num">Введите текущую сумму</strong>
      </div>

      <div class="field" id="sync-cat-wrap" style="display:none;">
        <label class="field-label">Куда отнести неучтённый расход</label>
        <div class="chip-row" id="sync-cat-row">
          ${expenseCats.map((c) => `
            <button type="button" class="chip ${c.id === pickedCatId ? 'active' : ''}" data-sync-cat="${c.id}">
              ${esc(c.name)}
            </button>
          `).join('')}
        </div>
      </div>

      <button class="btn btn-primary" type="submit" id="sync-submit-btn">Обновить баланс</button>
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
    const target = Math.round((Number(raw) || 0) * 100) / 100;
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
    const raw = inputEl.value.trim();
    if (raw === '') return;

    const target = Math.round((Number(raw) || 0) * 100) / 100;
    const diff = Math.round((target - currentBal) * 100) / 100;

    if (Math.abs(diff) < 0.01) {
      closeSheet();
      showToast('Баланс уже актуален');
      return;
    }

    const txDate = currentMonthKey === getMonthKey(new Date())
      ? formatDateISO(new Date())
      : `${currentMonthKey}-01`;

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

// Add / Edit Transaction Sheet
function openTxSheet({ type = 'expense', tx = null } = {}) {
  const isEdit = Boolean(tx);
  let activeType = tx ? tx.type : type;
  let selectedCatId = tx ? tx.categoryId : null;
  let selectedGoalId = tx?.goalId || (state.goals[0]?.id || '');
  let draftAmount = tx ? String(tx.amount) : '';
  let draftNote = tx?.note || '';
  let draftDate = tx?.date || (
    currentMonthKey === getMonthKey(new Date())
      ? formatDateISO(new Date())
      : `${currentMonthKey}-01`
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
          <label class="field-label">Сумма (${CURRENCY})</label>
          <input class="input amount-input num" id="tx-amount" type="number" inputmode="decimal" step="0.01" min="0.01" placeholder="0" value="${esc(draftAmount)}" required />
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
        draftAmount = document.getElementById('tx-amount')?.value || '';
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
      const amount = Math.round((Number(document.getElementById('tx-amount').value) || 0) * 100) / 100;
      const date = document.getElementById('tx-date').value;
      const note = document.getElementById('tx-note').value.trim();
      const goalEl = document.getElementById('tx-goal');
      const goalId = activeType === 'saving' && goalEl ? goalEl.value : undefined;
      if (!amount || amount <= 0) return;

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

function openMonthCoreSheet() {
  const plan = ensureMonthPlan(state, currentMonthKey);

  openSheet(formatMonthTitle(currentMonthKey), `
    <form id="core-plan-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Плановый доход (${CURRENCY})</label>
        <input class="input amount-input num" id="plan-income" type="number" inputmode="decimal" step="0.01" min="0" value="${plan.plannedIncome || ''}" placeholder="3000" required />
      </div>
      <div class="field">
        <label class="field-label">Цель в копилку (${CURRENCY})</label>
        <input class="input num" id="plan-savings" type="number" inputmode="decimal" step="0.01" min="0" value="${plan.savingsTarget || ''}" placeholder="600" />
        <div class="chip-row" style="margin-top:4px;">
          <button type="button" class="chip" data-save-pct="10">10%</button>
          <button type="button" class="chip" data-save-pct="20">20%</button>
          <button type="button" class="chip" data-save-pct="30">30%</button>
        </div>
      </div>
      <button class="btn btn-primary" type="submit">Сохранить план</button>
    </form>
  `);

  sheetBody.querySelectorAll('[data-save-pct]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inc = Number(document.getElementById('plan-income').value) || 0;
      const pct = Number(btn.dataset.savePct);
      document.getElementById('plan-savings').value = Math.round((inc * pct / 100) / 10) * 10;
    });
  });

  document.getElementById('core-plan-form').addEventListener('submit', (e) => {
    e.preventDefault();
    plan.plannedIncome = Math.max(0, Number(document.getElementById('plan-income').value) || 0);
    plan.savingsTarget = Math.max(0, Number(document.getElementById('plan-savings').value) || 0);
    state.isDemo = false;
    closeSheet();
    showToast('План обновлён');
    persistAndRender();
  });
}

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
          <label class="field-label">Сумма (${CURRENCY})</label>
          <input class="input num" id="bill-amount" type="number" inputmode="decimal" step="0.01" min="0.01" value="${bill?.amount || ''}" required />
        </div>
        <div class="field">
          <label class="field-label">День оплаты</label>
          <input class="input num" id="bill-day" type="number" inputmode="numeric" min="1" max="31" value="${bill?.day || 10}" required />
        </div>
      </div>
      <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить' : 'Добавить'}</button>
      ${isEdit ? `<button class="btn btn-danger" type="button" id="btn-del-bill">Удалить платёж</button>` : ''}
    </form>
  `);

  document.getElementById('bill-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('bill-name').value.trim();
    const amount = Number(document.getElementById('bill-amount').value);
    const day = Math.max(1, Math.min(31, Number(document.getElementById('bill-day').value) || 1));
    if (!name || !amount) return;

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

function openCategoryLimitSheet(catId) {
  const cat = getCategoryById(catId);
  const plan = ensureMonthPlan(state, currentMonthKey);
  const currentLimit = plan.categoryLimits[catId] || '';

  openSheet(`Лимит — ${cat.name}`, `
    <form id="cat-limit-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Лимит на месяц (${CURRENCY})</label>
        <input class="input amount-input num" id="cat-limit-val" type="number" inputmode="decimal" step="0.01" min="0" value="${currentLimit}" placeholder="0" />
        <span style="font-size:12px; color:var(--text-muted);">Укажите 0, чтобы убрать лимит.</span>
      </div>
      <button class="btn btn-primary" type="submit">Сохранить</button>
    </form>
  `);

  document.getElementById('cat-limit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = Math.max(0, Number(document.getElementById('cat-limit-val').value) || 0);
    plan.categoryLimits[catId] = val;
    closeSheet();
    showToast('Лимит сохранён');
    persistAndRender();
  });
}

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
          <label class="field-label">Цель (${CURRENCY})</label>
          <input class="input num" id="goal-target" type="number" inputmode="decimal" step="0.01" min="1" value="${goal?.target || ''}" required />
        </div>
        <div class="field">
          <label class="field-label">Отложено (${CURRENCY})</label>
          <input class="input num" id="goal-saved" type="number" inputmode="decimal" step="0.01" min="0" value="${goal?.saved ?? 0}" />
        </div>
      </div>
      <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить' : 'Создать цель'}</button>
      ${isEdit ? `<button class="btn btn-danger" type="button" id="btn-del-goal">Удалить цель</button>` : ''}
    </form>
  `);

  document.getElementById('goal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('goal-name').value.trim();
    const target = Number(document.getElementById('goal-target').value);
    const saved = Math.max(0, Number(document.getElementById('goal-saved').value) || 0);
    if (!name || !target) return;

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

function openSettingsSheet() {
  let armedWipe = false;

  function buildSettingsHtml() {
    const isDark = state.settings.theme !== 'light';
    return `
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
          <button type="button" class="btn btn-secondary" id="btn-load-demo">Демо (BYN)</button>
          <button type="button" class="btn btn-danger" id="btn-wipe-all">${armedWipe ? 'Точно удалить?' : 'Очистить всё'}</button>
        </div>
      </div>
    `;
  }

  function bindSettingsEvents() {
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
      currentMonthKey = getMonthKey(new Date());
      closeSheet();
      showToast('Загружен пример в BYN');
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
      currentMonthKey = getMonthKey(new Date());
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
  currentMonthKey = getMonthKey(new Date());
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
  } else if (action === 'quick-tx') {
    openTxSheet({ type: target.dataset.type || 'expense' });
  } else if (action === 'goto-tab') {
    activeTab = target.dataset.tab;
    render(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
  } else if (action === 'start-clean') {
    state = createEmptyState();
    currentMonthKey = getMonthKey(new Date());
    activeTab = 'plan';
    persistAndRender();
    openMonthCoreSheet();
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
      openMonthCoreSheet();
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
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

render(false);

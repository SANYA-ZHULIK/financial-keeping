import {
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
  renderMiniRing,
  renderDotMatrix,
  renderSegmentedRing,
  renderRatioPie,
  renderSplineWave
} from './charts.js';

// Runtime state
let state = loadState();
let activeTab = 'overview';
let currentMonthKey = getMonthKey(new Date());

// Sub-filters
let txFilterType = 'all';
let txFilterCategory = 'all';
let txSearchQuery = '';
let analyticsMode = 'month'; // 'month' | 'forecast'

// DOM refs
const mainEl = document.getElementById('app-main');
const pageTitleEl = document.getElementById('page-title');
const monthLabelEl = document.getElementById('btn-month-label');
const sheetBackdrop = document.getElementById('sheet-backdrop');
const sheetTitle = document.getElementById('sheet-title');
const sheetBody = document.getElementById('sheet-body');
const toastContainer = document.getElementById('toast-container');
const importFileInput = document.getElementById('import-file-input');

const TAB_TITLES = {
  overview: 'Финансы',
  plan: 'План',
  analytics: 'Статистика',
  transactions: 'Операции'
};

// Reusable crisp line SVGs (no emojis anywhere)
const SVG = {
  sliders: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="20" x2="6" y2="14"/><line x1="6" y1="10" x2="6" y2="4"/><line x1="18" y1="20" x2="18" y2="12"/><line x1="18" y1="8" x2="18" y2="4"/><circle cx="6" cy="12" r="2"/><circle cx="18" cy="10" r="2"/></svg>`,
  minus: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="6" y1="12" x2="18" y2="12"/></svg>`,
  plus: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="12" y1="6" x2="12" y2="18"/><line x1="6" y1="12" x2="18" y2="12"/></svg>`,
  target: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>`,
  check: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  search: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.4" y2="16.4"/></svg>`,
  chevronRight: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`
};

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function showToast(message) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2200);
}

function applyTheme() {
  const theme = state.settings.theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.getElementById('meta-theme-color');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#F4F4F6' : '#000000');
}

function persistAndRender() {
  saveState(state);
  render();
}

function getCategoryById(id) {
  if (id === 'saving') {
    return { id: 'saving', name: 'В копилку', color: '#FFA94D', type: 'saving' };
  }
  return state.categories.find((c) => c.id === id) || {
    id: 'other', name: 'Прочее', color: '#6E6E76', type: 'expense'
  };
}

function openSheet(title, htmlContent) {
  sheetTitle.textContent = title;
  sheetBody.innerHTML = htmlContent;
  sheetBackdrop.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeSheet() {
  sheetBackdrop.hidden = true;
  sheetBody.innerHTML = '';
  document.body.style.overflow = '';
}

// =========================================================================
// MAIN RENDER
// =========================================================================
function render() {
  applyTheme();
  ensureMonthPlan(state, currentMonthKey);

  pageTitleEl.textContent = TAB_TITLES[activeTab] || 'Финансы';
  monthLabelEl.textContent = formatMonthTitle(currentMonthKey);

  document.querySelectorAll('.dock-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === activeTab);
  });

  const metrics = computeMonthMetrics(state, currentMonthKey);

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
// TAB 1: OVERVIEW (Reference 1 Bento Obsidian Style)
// =========================================================================
function renderOverviewTab(m) {
  const cur = state.settings.currency;

  const todayRatioPct = m.dailyAllowance > 0
    ? Math.max(0, Math.min(100, Math.round((Math.max(0, m.safeTodayLeft) / m.dailyAllowance) * 100)))
    : 0;

  const isOverToday = m.mode === 'current' && m.safeTodayLeft < 0;
  const leftCardMetric = m.mode === 'current' ? m.safeTodayLeft : m.dailyAllowance;
  const leftCardTitle = m.mode === 'current'
    ? (isOverToday ? 'Перерасход дня' : 'На сегодня')
    : 'Лимит в день';
  const leftCardSub = m.mode === 'current'
    ? `норма ${formatMoney(Math.max(0, m.dailyAllowance), cur)}`
    : `${m.totalDays} дн. в месяце`;

  const saveFillPct = Math.max(6, Math.min(100, m.actualSavingsProgress));
  const disciplinePct = m.daysElapsed > 0 ? Math.round((m.disciplinedDays / m.daysElapsed) * 100) : 100;

  const demoStrip = state.isDemo ? `
    <div class="insight-strip" style="padding:11px 14px;">
      <div class="insight-left">
        <span class="insight-dot" style="background:var(--sky);"></span>
        <div>
          <div class="insight-title">Демо-режим</div>
          <div class="insight-desc">Очистите пример, чтобы завести свой реальный бюджет</div>
        </div>
      </div>
      <button class="btn btn-primary btn-sm" data-action="start-clean" style="flex-shrink:0;">С нуля</button>
    </div>
  ` : '';

  // Upcoming bill or discipline footer inside dot-matrix bento card
  const nextBill = m.upcomingBills[0];
  const dotFooterTitle = nextBill
    ? `${nextBill.name} · ${formatMoney(nextBill.amount, cur)}`
    : `Дисциплина: ${m.disciplinedDays} из ${m.daysElapsed} дн.`;
  const dotFooterSub = nextBill
    ? `Платёж до ${nextBill.day}-го · всего в норме ${m.disciplinedDays} дн.`
    : 'Дни, когда расходы не превышали норму';

  const recentTxs = m.monthTxs.slice(0, 4);

  return `
    ${demoStrip}

    <!-- Top 2-column Bento Squares (Reference 1 layout) -->
    <div class="bento-grid-2">
      <div class="bento-card bento-square clickable" data-action="quick-tx" data-type="expense">
        <div class="bento-top-row">
          ${renderMiniRing(todayRatioPct, m.mode === 'current' ? `${m.daysRemaining}` : `${m.totalDays}`)}
          <span class="corner-icon">${SVG.sliders}</span>
        </div>
        <div>
          <div class="big-metric num" style="font-size:23px; margin-bottom:8px; color:${isOverToday ? 'var(--coral)' : 'var(--text-primary)'};">
            ${formatNumber(leftCardMetric)}<span class="unit">${cur}</span>
          </div>
          <div class="bento-foot-title">${leftCardTitle}</div>
          <div class="bento-foot-sub">${leftCardSub}</div>
        </div>
      </div>

      <div class="bento-card bento-square clickable" data-action="goto-tab" data-tab="plan">
        <div class="bento-top-row">
          <div class="big-metric num">
            ${formatNumber(m.flexibleRemaining)}<span class="unit">${cur}</span>
          </div>
          <span class="corner-icon">${SVG.sliders}</span>
        </div>
        <div>
          <div class="bento-foot-title">Остаток месяца</div>
          <div class="bento-foot-sub">из ${formatMoney(m.flexibleBudget, cur)}</div>
        </div>
      </div>
    </div>

    <!-- Dot-Matrix Discipline Calendar Card (Reference 1 signature block) -->
    <div class="bento-card clickable" data-action="goto-tab" data-tab="analytics">
      <div class="dot-matrix-header">
        <span class="dot-matrix-months">${formatMonthNameOnly(m.monthKey)} · темп по дням</span>
        <div class="dot-matrix-legend">
          <span class="dot-legend-pair"><span class="day-dot saved" style="width:5px;height:5px;"></span> экономия</span>
          <span class="dot-legend-pair"><span class="day-dot over" style="width:5px;height:5px;"></span> перебор</span>
        </div>
      </div>
      ${renderDotMatrix(m.spentByDay, m.flexibleBudget / m.totalDays, m.daysElapsed, m.mode)}
      <div class="dot-card-footer">
        <div class="dot-card-left">
          ${renderMiniRing(disciplinePct, `${m.disciplinedDays}`, true)}
          <div class="row-info">
            <div class="bento-foot-title" style="font-size:14px;">${esc(dotFooterTitle)}</div>
            <div class="bento-foot-sub">${esc(dotFooterSub)}</div>
          </div>
        </div>
        <span class="corner-icon">${SVG.sliders}</span>
      </div>
    </div>

    <!-- Split-Fill Progress Card (Reference 1 "Volume lifted | 3.200 lbs" card) -->
    <div class="split-bar-card" data-action="quick-tx" data-type="saving">
      <div class="split-bar-fill" style="width:${saveFillPct}%"></div>
      <div class="split-bar-left">
        <div class="bento-foot-title">Копилка месяца</div>
        <div class="bento-foot-sub">Цель ${formatMoney(m.savingsTarget, cur)} · ${m.actualSavingsProgress}%</div>
      </div>
      <div class="split-bar-right">
        <div class="split-val num">${formatNumber(m.actualSaved)}<span class="unit">${cur}</span></div>
        <span class="corner-icon">${SVG.sliders}</span>
      </div>
    </div>

    <!-- Quick Minimalist Action Tiles -->
    <div class="action-tiles-row">
      <button class="action-tile" data-action="quick-tx" data-type="expense">
        ${SVG.minus}
        <span>Расход</span>
      </button>
      <button class="action-tile accent-tile" data-action="quick-tx" data-type="income">
        ${SVG.plus}
        <span>Доход</span>
      </button>
      <button class="action-tile" data-action="quick-tx" data-type="saving">
        ${SVG.target}
        <span>Отложить</span>
      </button>
    </div>

    <!-- Subtle Status Strip -->
    <div class="insight-strip ${m.advisor.tone}">
      <div class="insight-left">
        <span class="insight-dot"></span>
        <div>
          <div class="insight-title">${esc(m.advisor.title)}</div>
          <div class="insight-desc">${esc(m.advisor.text)}</div>
        </div>
      </div>
    </div>

    <!-- Recent Operations -->
    <div class="bento-card">
      <div class="section-head">
        <h3 class="section-label">Последние операции</h3>
        <button class="text-btn" data-action="goto-tab" data-tab="transactions">Все (${m.monthTxs.length})</button>
      </div>
      ${recentTxs.length === 0 ? `
        <div class="empty-state" style="padding:14px 0;">
          <div class="empty-desc">Операций пока нет. Нажмите + в правом верхнем углу.</div>
        </div>
      ` : `
        <div class="list-stack">
          ${recentTxs.map((tx) => renderTxRow(tx, cur)).join('')}
        </div>
      `}
    </div>
  `;
}

// =========================================================================
// TAB 2: PLAN (Monthly Budget, Fixed Bills, Category Limits & Goals)
// =========================================================================
function renderPlanTab(m) {
  const cur = state.settings.currency;
  const unallocated = m.flexibleBudget - m.totalCategoryLimits;
  const allocatedPct = m.flexibleBudget > 0
    ? Math.min(100, Math.round((m.totalCategoryLimits / m.flexibleBudget) * 100))
    : 0;

  return `
    <!-- Core Income & Savings Target Squares -->
    <div class="bento-grid-2">
      <div class="bento-card bento-square clickable" data-action="edit-month-core" style="min-height:142px;">
        <div class="bento-top-row">
          <div class="big-metric num" style="font-size:24px;">
            ${formatNumber(m.plannedIncome)}<span class="unit">${cur}</span>
          </div>
          <span class="corner-icon">${SVG.sliders}</span>
        </div>
        <div>
          <div class="bento-foot-title">Плановый доход</div>
          <div class="bento-foot-sub">Факт: ${formatMoney(m.actualIncome, cur)}</div>
        </div>
      </div>

      <div class="bento-card bento-square clickable" data-action="edit-month-core" style="min-height:142px;">
        <div class="bento-top-row">
          <div class="big-metric num" style="font-size:24px; color:var(--tangerine);">
            ${formatNumber(m.savingsTarget)}<span class="unit">${cur}</span>
          </div>
          <span class="corner-icon">${SVG.sliders}</span>
        </div>
        <div>
          <div class="bento-foot-title">В копилку (${m.plannedSavingsRate}%)</div>
          <div class="bento-foot-sub">Резерв с дохода</div>
        </div>
      </div>
    </div>

    <!-- Split-Fill Flexible Pool Card -->
    <div class="split-bar-card" data-action="edit-month-core">
      <div class="split-bar-fill" style="width:${allocatedPct}%"></div>
      <div class="split-bar-left">
        <div class="bento-foot-title">Свободно на жизнь</div>
        <div class="bento-foot-sub">≈ ${formatMoney(m.flexibleBudget / m.totalDays, cur)}/день · распределено ${allocatedPct}%</div>
      </div>
      <div class="split-bar-right">
        <div class="split-val num">${formatNumber(m.flexibleBudget)}<span class="unit">${cur}</span></div>
      </div>
    </div>

    <!-- Auto-Plan Presets -->
    <div class="preset-row">
      <button class="preset-btn" data-action="apply-preset" data-mode="503020">
        Автоплан 50/30/20
        <small>20% в копилку и лимиты</small>
      </button>
      <button class="preset-btn" data-action="apply-preset" data-mode="saver">
        Экономия 30%
        <small>Усиленный план накоплений</small>
      </button>
    </div>

    <!-- Fixed Bills -->
    <div class="bento-card">
      <div class="section-head">
        <h3 class="section-label">Обязательные платежи · ${formatMoney(m.totalFixedBills, cur)}</h3>
        <button class="text-btn" data-action="add-bill">+ Добавить</button>
      </div>
      ${m.fixedBills.length === 0 ? `
        <div class="empty-state" style="padding:12px 0;">
          <div class="empty-desc">Аренда, ЖКХ, подписки — суммы сразу вычитаются из дневного лимита.</div>
        </div>
      ` : `
        <div class="list-stack">
          ${m.fixedBills.sort((a, b) => (a.day || 31) - (b.day || 31)).map((b) => `
            <div class="flat-row ${b.paid ? 'is-paid' : ''}">
              <div class="row-left" style="flex:1;">
                <button class="bill-check ${b.paid ? 'paid' : ''}" data-action="toggle-bill" data-id="${b.id}" aria-label="Отметить оплату">
                  ${b.paid ? SVG.check : ''}
                </button>
                <div class="row-info" data-action="edit-bill" data-id="${b.id}" style="cursor:pointer; flex:1;">
                  <div class="row-title">${esc(b.name)}</div>
                  <div class="row-sub">${b.day || 1}-е число · ${b.paid ? 'оплачено' : 'ожидает'}</div>
                </div>
              </div>
              <div class="row-amount num" data-action="edit-bill" data-id="${b.id}" style="cursor:pointer;">
                ${formatMoney(b.amount, cur)}
              </div>
            </div>
          `).join('')}
        </div>
      `}
    </div>

    <!-- Category Limits -->
    <div class="bento-card">
      <div class="section-head">
        <h3 class="section-label">Лимиты по категориям</h3>
        <span class="num" style="font-size:12px; color:${unallocated < 0 ? 'var(--coral)' : 'var(--text-secondary)'};">
          ${unallocated >= 0 ? `Запас ${formatMoney(unallocated, cur)}` : `Перебор ${formatMoney(Math.abs(unallocated), cur)}`}
        </span>
      </div>
      <div class="list-stack">
        ${m.categoryStats.map((c) => renderCategoryLimitRow(c, cur)).join('')}
      </div>
    </div>

    <!-- Savings Goals -->
    <div class="bento-card">
      <div class="section-head">
        <h3 class="section-label">Цели накоплений</h3>
        <button class="text-btn" data-action="add-goal">+ Новая цель</button>
      </div>
      ${state.goals.length === 0 ? `
        <div class="empty-state" style="padding:12px 0;">
          <div class="empty-desc">Добавьте финансовую цель, чтобы отслеживать прогресс.</div>
        </div>
      ` : `
        <div class="list-stack">
          ${state.goals.map((g) => {
            const pct = g.target > 0 ? Math.min(100, Math.round((g.saved / g.target) * 100)) : 0;
            return `
              <div class="limit-row" data-action="edit-goal" data-id="${g.id}">
                <div class="limit-row-top">
                  <div class="limit-cat">
                    <span class="status-dot" style="background:var(--tangerine)"></span>
                    <span>${esc(g.name)}</span>
                  </div>
                  <span class="limit-nums num"><strong>${formatMoney(g.saved, cur)}</strong> / ${formatMoney(g.target, cur)}</span>
                </div>
                <div class="thin-track">
                  <div class="thin-fill" style="width:${pct}%; background:var(--tangerine);"></div>
                </div>
                <div style="display:flex; justify-content:space-between; font-size:11.5px; color:var(--text-muted);">
                  <span>Осталось ${formatMoney(Math.max(0, g.target - g.saved), cur)}</span>
                  <span class="num">${pct}%</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>
  `;
}

// =========================================================================
// TAB 3: ANALYTICS (Reference 2 Precision Fintech Statistics Style)
// =========================================================================
function renderAnalyticsTab(m) {
  const cur = state.settings.currency;
  const ring = renderSegmentedRing(m.categoryStats, m.actualExpense);
  const ratio = renderRatioPie(
    m.incomeBase,
    m.actualExpense + m.totalFixedBills,
    analyticsMode === 'forecast' ? Math.max(0, m.projectedTotalSavings) : m.actualSaved
  );

  const balanceDisplay = analyticsMode === 'forecast' ? m.projectedEndBalance : m.flexibleRemaining;
  const balanceTitle = analyticsMode === 'forecast' ? 'ПРОГНОЗ ОСТАТКА' : 'СВОБОДНЫЙ ОСТАТОК';

  const splineStroke = analyticsMode === 'forecast' ? '#8ED1FC' : '#D4FF52';
  const splineHighlightVal = analyticsMode === 'forecast'
    ? formatMoney(Math.max(0, m.projectedTotalSavings), cur)
    : formatMoney(m.actualExpense, cur);
  const splineLabel = analyticsMode === 'forecast' ? 'К накоплению' : 'Траты за период';

  const topLeaks = m.categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 3);

  return `
    <!-- Balance Summary Card (Reference 2 Top Card) -->
    <div class="balance-card">
      <div class="balance-card-top">
        <span class="balance-brand">${balanceTitle}</span>
        <div class="balance-amount num">
          <span class="unit">${cur}</span>${formatNumber(balanceDisplay)}
        </div>
      </div>
      <div style="font-size:12.5px; color:var(--text-muted); margin-top:4px;">
        ${formatMonthTitle(m.monthKey)} · ср. трата ${formatMoney(m.avgDailySpend, cur)}/день
      </div>
      <div class="balance-card-meta">
        <span>Доход <strong>${formatMoney(m.incomeBase, cur)}</strong></span>
        <span>Расходы <strong>${formatMoney(m.actualExpense + m.totalFixedBills, cur)}</strong></span>
      </div>
    </div>

    <!-- Reference 2 Pill Controls Row -->
    <div class="controls-row">
      <div class="status-pill" data-action="goto-tab" data-tab="transactions">
        <span class="status-dot" style="background:var(--coral);"></span>
        <span>Расходы</span>
      </div>
      <div class="pill-toggle">
        <button class="pill-toggle-btn ${analyticsMode === 'month' ? 'active' : ''}" data-action="analytics-mode" data-val="month">Факт</button>
        <button class="pill-toggle-btn ${analyticsMode === 'forecast' ? 'active' : ''}" data-action="analytics-mode" data-val="forecast">Прогноз</button>
      </div>
    </div>

    <!-- Dual Side-by-Side Charts (Reference 2 Core Section) -->
    <div class="bento-card">
      <div class="charts-duo">
        <div class="chart-col">
          ${ring.chartHtml}
          ${ring.legendHtml}
        </div>
        <div class="chart-col">
          <div style="font-size:15px; font-weight:600; align-self:flex-start; margin-bottom:-10px;">
            ${formatMonthNameOnly(m.monthKey)}
          </div>
          ${ratio.chartHtml}
          ${ratio.legendHtml}
        </div>
      </div>
    </div>

    <!-- Smooth Glowing Wave Spline (Reference 2 Bottom Section) -->
    <div class="bento-card spline-card">
      <div class="spline-head">
        <div class="status-pill" style="padding:6px 12px;">
          <span class="status-dot" style="background:${splineStroke};"></span>
          <span>${splineLabel}</span>
        </div>
        <div class="spline-right">
          <span>${formatMonthNameOnly(m.monthKey)}</span>
          <span class="lime-pill num" style="${analyticsMode === 'forecast' ? 'background:var(--sky);' : ''}">${splineHighlightVal}</span>
        </div>
      </div>
      ${renderSplineWave(m.splineBuckets, m.splineLabels, splineStroke)}
    </div>

    <!-- Where to Save (Minimalist List) -->
    <div class="bento-card">
      <div class="section-head">
        <h3 class="section-label">Потенциал экономии (−15%)</h3>
        <span class="num" style="font-size:12px; color:var(--text-secondary);">
          Норма сбережений ${m.incomeBase > 0 ? Math.max(0, Math.round((m.projectedTotalSavings / m.incomeBase) * 100)) : 0}%
        </span>
      </div>
      ${topLeaks.length === 0 ? `
        <div class="empty-state" style="padding:10px 0;">
          <div class="empty-desc">Недостаточно данных за этот месяц.</div>
        </div>
      ` : `
        <div class="list-stack">
          ${topLeaks.map((c) => {
            const cut15 = Math.round((c.spent * 0.15) / 100) * 100;
            return `
              <div class="flat-row">
                <div class="row-left">
                  <div class="cat-glyph"><span class="cat-dot-lg" style="background:${c.color}"></span></div>
                  <div class="row-info">
                    <div class="row-title">${esc(c.name)}</div>
                    <div class="row-sub">Можно сохранить ≈ ${formatMoney(cut15, cur)}</div>
                  </div>
                </div>
                <div class="row-amount num">${formatMoney(c.spent, cur)}</div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>
  `;
}

// =========================================================================
// TAB 4: TRANSACTIONS
// =========================================================================
function renderTransactionsTab(m) {
  const cur = state.settings.currency;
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
    listHtml = `
      <div class="bento-card empty-state">
        <div class="empty-title">Операций не найдено</div>
        <div class="empty-desc">Измените фильтр или добавьте новую запись.</div>
      </div>
    `;
  } else {
    for (const [date, items] of groups.entries()) {
      const dayExpense = items.filter((i) => i.type === 'expense').reduce((s, i) => s + Number(i.amount), 0);
      listHtml += `
        <div class="date-group-row">
          <span>${formatShortDate(date)}</span>
          ${dayExpense > 0 ? `<span class="num">−${formatMoney(dayExpense, cur)}</span>` : ''}
        </div>
        <div class="list-stack">
          ${items.map((tx) => renderTxRow(tx, cur)).join('')}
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
      ${SVG.search}
      <input class="search-input" id="tx-search-input" type="search" placeholder="Поиск по заметке или категории" value="${esc(txSearchQuery)}" />
    </div>

    <div class="chip-row">
      <button class="chip ${txFilterCategory === 'all' ? 'active' : ''}" data-action="tx-filter-cat" data-val="all">Все</button>
      ${filterCats.map((c) => `
        <button class="chip ${txFilterCategory === c.id ? 'active' : ''}" data-action="tx-filter-cat" data-val="${c.id}">
          <span class="status-dot" style="background:${c.color}; width:6px; height:6px;"></span>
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
function renderCategoryLimitRow(c, cur) {
  const fillClass = c.status === 'danger' ? 'danger' : c.status === 'warn' ? 'warn' : '';
  const widthPct = c.limit > 0 ? Math.min(100, c.pct) : (c.spent > 0 ? 100 : 0);
  const subLabel = c.limit > 0
    ? (c.remaining >= 0 ? `Осталось ${formatMoney(c.remaining, cur)}` : `Перерасход ${formatMoney(Math.abs(c.remaining), cur)}`)
    : 'Без лимита';

  return `
    <div class="limit-row" data-action="edit-cat-limit" data-id="${c.id}">
      <div class="limit-row-top">
        <div class="limit-cat">
          <span class="status-dot" style="background:${c.color}"></span>
          <span>${esc(c.name)}</span>
        </div>
        <div class="limit-nums num">
          <strong>${formatMoney(c.spent, cur)}</strong>${c.limit > 0 ? ` / ${formatMoney(c.limit, cur)}` : ''}
        </div>
      </div>
      <div class="thin-track">
        <div class="thin-fill ${fillClass}" style="width:${widthPct}%; ${!fillClass ? `background:${c.color};` : ''}"></div>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:11.5px; color:${c.status === 'danger' ? 'var(--coral)' : 'var(--text-muted)'};">
        <span>${subLabel}</span>
        ${c.limit > 0 ? `<span class="num">${c.pct}%</span>` : ''}
      </div>
    </div>
  `;
}

function renderTxRow(tx, cur) {
  const cat = getCategoryById(tx.categoryId);
  const goal = tx.goalId ? state.goals.find((g) => g.id === tx.goalId) : null;
  const title = tx.note?.trim() || (goal ? goal.name : cat.name);
  const subtitle = `${cat.name} · ${formatShortDate(tx.date)}`;
  const prefix = tx.type === 'income' ? '+' : tx.type === 'saving' ? '→ ' : '−';

  return `
    <div class="flat-row clickable" data-action="edit-tx" data-id="${tx.id}">
      <div class="row-left">
        <div class="cat-glyph">
          <span class="cat-dot-lg" style="background:${cat.color}"></span>
        </div>
        <div class="row-info">
          <div class="row-title">${esc(title)}</div>
          <div class="row-sub">${esc(subtitle)}</div>
        </div>
      </div>
      <div class="row-amount ${tx.type} num">${prefix}${formatMoney(tx.amount, cur)}</div>
    </div>
  `;
}

// =========================================================================
// BOTTOM SHEETS
// =========================================================================
function openTxSheet({ type = 'expense', tx = null } = {}) {
  const isEdit = Boolean(tx);
  let activeType = tx ? tx.type : type;
  let selectedCatId = tx ? tx.categoryId : null;
  let selectedGoalId = tx?.goalId || (state.goals[0]?.id || '');

  const defaultDate = tx?.date || (
    currentMonthKey === getMonthKey(new Date())
      ? formatDateISO(new Date())
      : `${currentMonthKey}-01`
  );

  function renderForm() {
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
              : state.goals.map((g) => `<option value="${g.id}" ${g.id === selectedGoalId ? 'selected' : ''}>${esc(g.name)} (${formatMoney(g.saved, state.settings.currency)})</option>`).join('')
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
                <span class="status-dot" style="background:${c.color}"></span>
                <span>${esc(c.name)}</span>
              </button>
            `).join('')}
          </div>
        </div>
      `;

    openSheet(isEdit ? 'Изменить операцию' : 'Новая операция', `
      <div class="segmented">
        <button type="button" class="seg-btn ${activeType === 'expense' ? 'active' : ''}" data-pick-type="expense">Расход</button>
        <button type="button" class="seg-btn ${activeType === 'income' ? 'active' : ''}" data-pick-type="income">Доход</button>
        <button type="button" class="seg-btn ${activeType === 'saving' ? 'active' : ''}" data-pick-type="saving">В копилку</button>
      </div>

      <form id="tx-form" style="display:flex; flex-direction:column; gap:14px;">
        <div class="field">
          <label class="field-label">Сумма (${state.settings.currency})</label>
          <input class="input amount-input num" id="tx-amount" type="number" inputmode="decimal" step="any" min="1" placeholder="0" value="${tx ? tx.amount : ''}" required autofocus />
        </div>

        ${catOrGoalBlock}

        <div class="btn-row">
          <div class="field">
            <label class="field-label">Дата</label>
            <input class="input" id="tx-date" type="date" value="${defaultDate}" required />
          </div>
          <div class="field">
            <label class="field-label">Заметка</label>
            <input class="input" id="tx-note" type="text" placeholder="Комментарий" value="${esc(tx?.note || '')}" />
          </div>
        </div>

        <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить' : 'Добавить'}</button>
        ${isEdit ? `<button class="btn btn-danger" type="button" id="btn-delete-tx">Удалить операцию</button>` : ''}
      </form>
    `);

    sheetBody.querySelectorAll('[data-pick-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeType = btn.dataset.pickType;
        renderForm();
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
      const amount = Number(document.getElementById('tx-amount').value);
      const date = document.getElementById('tx-date').value;
      const note = document.getElementById('tx-note').value.trim();
      const goalEl = document.getElementById('tx-goal');
      const goalId = activeType === 'saving' && goalEl ? goalEl.value : undefined;
      if (!amount || amount <= 0) return;

      if (isEdit) {
        if (tx.type === 'saving' && tx.goalId) {
          const oldGoal = state.goals.find((g) => g.id === tx.goalId);
          if (oldGoal) oldGoal.saved = Math.max(0, (oldGoal.saved || 0) - Number(tx.amount));
        }
        tx.type = activeType;
        tx.amount = amount;
        tx.categoryId = activeType === 'saving' ? 'saving' : selectedCatId;
        tx.goalId = goalId;
        tx.date = date;
        tx.note = note;
        if (tx.type === 'saving' && tx.goalId) {
          const newGoal = state.goals.find((g) => g.id === tx.goalId);
          if (newGoal) newGoal.saved = (newGoal.saved || 0) + amount;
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
          if (g) g.saved = (g.saved || 0) + amount;
        }
        state.isDemo = false;
        showToast(activeType === 'saving' ? 'Отложено в копилку' : 'Операция добавлена');
      }

      closeSheet();
      persistAndRender();
    });

    const delBtn = document.getElementById('btn-delete-tx');
    if (delBtn && isEdit) {
      delBtn.addEventListener('click', () => {
        if (tx.type === 'saving' && tx.goalId) {
          const g = state.goals.find((x) => x.id === tx.goalId);
          if (g) g.saved = Math.max(0, (g.saved || 0) - Number(tx.amount));
        }
        state.transactions = state.transactions.filter((x) => x.id !== tx.id);
        closeSheet();
        showToast('Удалено');
        persistAndRender();
      });
    }
  }

  renderForm();
}

function openMonthCoreSheet() {
  const plan = ensureMonthPlan(state, currentMonthKey);
  const cur = state.settings.currency;

  openSheet(formatMonthTitle(currentMonthKey), `
    <form id="core-plan-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Плановый доход (${cur})</label>
        <input class="input amount-input num" id="plan-income" type="number" inputmode="decimal" min="0" value="${plan.plannedIncome || ''}" placeholder="100000" required />
      </div>
      <div class="field">
        <label class="field-label">Цель в копилку (${cur})</label>
        <input class="input num" id="plan-savings" type="number" inputmode="decimal" min="0" value="${plan.savingsTarget || ''}" placeholder="20000" />
        <div class="chip-row" style="margin-top:6px;">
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
      document.getElementById('plan-savings').value = Math.round((inc * pct / 100) / 500) * 500;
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
        <input class="input" id="bill-name" type="text" placeholder="Аренда, ЖКХ, подписка" value="${esc(bill?.name || '')}" required />
      </div>
      <div class="btn-row">
        <div class="field">
          <label class="field-label">Сумма (${state.settings.currency})</label>
          <input class="input num" id="bill-amount" type="number" inputmode="decimal" min="1" value="${bill?.amount || ''}" required />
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

  openSheet(`Лимит · ${cat.name}`, `
    <form id="cat-limit-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Месячный лимит (${state.settings.currency})</label>
        <input class="input amount-input num" id="cat-limit-val" type="number" inputmode="decimal" min="0" value="${currentLimit}" placeholder="0" autofocus />
        <span style="font-size:12px; color:var(--text-muted);">Оставьте 0, чтобы убрать лимит.</span>
      </div>
      <button class="btn btn-primary" type="submit">Сохранить</button>
    </form>
  `);

  document.getElementById('cat-limit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = Math.max(0, Number(document.getElementById('cat-limit-val').value) || 0);
    plan.categoryLimits[catId] = val;
    closeSheet();
    showToast(`Лимит «${cat.name}» сохранён`);
    persistAndRender();
  });
}

function openGoalSheet(goal = null) {
  const isEdit = Boolean(goal);

  openSheet(isEdit ? 'Цель накоплений' : 'Новая цель', `
    <form id="goal-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Название цели</label>
        <input class="input" id="goal-name" type="text" placeholder="Подушка безопасности, отпуск" value="${esc(goal?.name || '')}" required />
      </div>
      <div class="btn-row">
        <div class="field">
          <label class="field-label">Цель (${state.settings.currency})</label>
          <input class="input num" id="goal-target" type="number" inputmode="decimal" min="1" value="${goal?.target || ''}" required />
        </div>
        <div class="field">
          <label class="field-label">Отложено</label>
          <input class="input num" id="goal-saved" type="number" inputmode="decimal" min="0" value="${goal?.saved ?? 0}" />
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
      showToast('Цель обновлена');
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
      showToast('Цель удалена');
      persistAndRender();
    });
  }
}

function openSettingsSheet() {
  const currencies = ['₽', '$', '€', '₸', 'Br', '₴'];
  const isDark = state.settings.theme !== 'light';

  openSheet('Настройки', `
    <div class="field">
      <label class="field-label">Оформление</label>
      <div class="segmented" style="grid-template-columns:1fr 1fr;">
        <button type="button" class="seg-btn ${isDark ? 'active' : ''}" data-set-theme="dark">Тёмная</button>
        <button type="button" class="seg-btn ${!isDark ? 'active' : ''}" data-set-theme="light">Светлая</button>
      </div>
    </div>

    <div class="field">
      <label class="field-label">Валюта</label>
      <div class="chip-row">
        ${currencies.map((c) => `
          <button type="button" class="chip ${state.settings.currency === c ? 'active' : ''}" data-set-cur="${c}" style="min-width:44px; justify-content:center;">
            ${c}
          </button>
        `).join('')}
      </div>
    </div>

    <div class="field">
      <label class="field-label">Резервная копия (хранится локально)</label>
      <div class="btn-row">
        <button type="button" class="btn btn-secondary" id="btn-export-json">Экспорт JSON</button>
        <button type="button" class="btn btn-secondary" id="btn-import-json">Импорт JSON</button>
      </div>
    </div>

    <div class="field">
      <label class="field-label">Данные</label>
      <div class="btn-row">
        <button type="button" class="btn btn-secondary" id="btn-load-demo">Демо-данные</button>
        <button type="button" class="btn btn-danger" id="btn-wipe-all">Очистить всё</button>
      </div>
    </div>
  `);

  sheetBody.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.theme = btn.dataset.setTheme;
      persistAndRender();
      openSettingsSheet();
    });
  });

  sheetBody.querySelectorAll('[data-set-cur]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.currency = btn.dataset.setCur;
      persistAndRender();
      openSettingsSheet();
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
    showToast('Загружены демо-данные');
    persistAndRender();
  });

  document.getElementById('btn-wipe-all').addEventListener('click', () => {
    if (confirm('Удалить все записи и начать с чистого листа?')) {
      state = createEmptyState();
      currentMonthKey = getMonthKey(new Date());
      closeSheet();
      showToast('Данные очищены');
      persistAndRender();
    }
  });
}

// =========================================================================
// EVENTS
// =========================================================================
document.getElementById('btn-prev-month').addEventListener('click', () => {
  currentMonthKey = shiftMonthKey(currentMonthKey, -1);
  render();
});

document.getElementById('btn-next-month').addEventListener('click', () => {
  currentMonthKey = shiftMonthKey(currentMonthKey, 1);
  render();
});

document.getElementById('btn-month-label').addEventListener('click', () => {
  currentMonthKey = getMonthKey(new Date());
  render();
});

document.getElementById('btn-open-settings').addEventListener('click', openSettingsSheet);
document.getElementById('btn-quick-add').addEventListener('click', () => openTxSheet({ type: 'expense' }));

document.querySelectorAll('.dock-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
});

document.getElementById('btn-sheet-close').addEventListener('click', closeSheet);
sheetBackdrop.addEventListener('click', (e) => {
  if (e.target === sheetBackdrop) closeSheet();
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
      alert(err.message || 'Не удалось прочитать файл');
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

  if (action === 'quick-tx') {
    openTxSheet({ type: target.dataset.type || 'expense' });
  } else if (action === 'goto-tab') {
    activeTab = target.dataset.tab;
    render();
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
      showToast('Сначала укажите плановый доход');
      openMonthCoreSheet();
      return;
    }
    const fixedTotal = plan.fixedBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
    if (target.dataset.mode === 'saver') {
      const saveTarget = Math.round((plan.plannedIncome * 0.30) / 500) * 500;
      const auto = build503020Limits(plan.plannedIncome - (saveTarget - Math.round(plan.plannedIncome * 0.20)), fixedTotal);
      plan.savingsTarget = saveTarget;
      plan.categoryLimits = auto.categoryLimits;
      showToast('Применён план экономии 30%');
    } else {
      const auto = build503020Limits(plan.plannedIncome, fixedTotal);
      plan.savingsTarget = auto.savingsTarget;
      plan.categoryLimits = auto.categoryLimits;
      showToast('Применён автоплан 50/30/20');
    }
    persistAndRender();
  } else if (action === 'add-goal') {
    openGoalSheet();
  } else if (action === 'edit-goal') {
    const g = state.goals.find((x) => x.id === target.dataset.id);
    if (g) openGoalSheet(g);
  } else if (action === 'tx-filter-type') {
    txFilterType = target.dataset.val;
    txFilterCategory = 'all';
    render();
  } else if (action === 'tx-filter-cat') {
    txFilterCategory = target.dataset.val;
    render();
  } else if (action === 'analytics-mode') {
    analyticsMode = target.dataset.val;
    render();
  }
});

mainEl.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'tx-search-input') {
    txSearchQuery = e.target.value;
    const cursorPos = e.target.selectionStart;
    render();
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

render();

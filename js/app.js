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
  shiftMonthKey,
  formatMoney,
  formatShortDate,
  build503020Limits
} from './finance.js';
import { renderDonutChart, renderDailyBarChart } from './charts.js';

// App Runtime State
let state = loadState();
let activeTab = 'overview';
let currentMonthKey = getMonthKey(new Date());

// Transaction tab filters
let txFilterType = 'all'; // 'all' | 'expense' | 'income'
let txFilterCategory = 'all';
let txSearchQuery = '';

// DOM Refs
const mainEl = document.getElementById('app-main');
const monthTextEl = document.getElementById('current-month-text');
const sheetBackdrop = document.getElementById('sheet-backdrop');
const sheetTitle = document.getElementById('sheet-title');
const sheetBody = document.getElementById('sheet-body');
const toastContainer = document.getElementById('toast-container');
const importFileInput = document.getElementById('import-file-input');

// Helpers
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
  }, 2400);
}

function applyTheme() {
  const theme = state.settings.theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.getElementById('meta-theme-color');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#F4F6FA' : '#0B0F17');
}

function persistAndRender() {
  saveState(state);
  render();
}

function getCategoryById(id) {
  if (id === 'saving') {
    return { id: 'saving', name: 'В копилку', emoji: '🎯', color: '#8B5CF6', type: 'saving' };
  }
  return state.categories.find((c) => c.id === id) || {
    id: 'other', name: 'Прочее', emoji: '📦', color: '#64748B', type: 'expense'
  };
}

// Sheet Controller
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
// MAIN RENDERER
// =========================================================================
function render() {
  applyTheme();
  ensureMonthPlan(state, currentMonthKey);
  monthTextEl.textContent = formatMonthTitle(currentMonthKey);

  // Sync bottom nav active state
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === activeTab);
  });

  const metrics = computeMonthMetrics(state, currentMonthKey);

  if (activeTab === 'overview') {
    mainEl.innerHTML = renderOverviewTab(metrics);
  } else if (activeTab === 'plan') {
    mainEl.innerHTML = renderPlanTab(metrics);
  } else if (activeTab === 'transactions') {
    mainEl.innerHTML = renderTransactionsTab(metrics);
  } else if (activeTab === 'analytics') {
    mainEl.innerHTML = renderAnalyticsTab(metrics);
  }
}

// =========================================================================
// TAB 1: OVERVIEW
// =========================================================================
function renderOverviewTab(m) {
  const cur = state.settings.currency;

  let heroStateClass = '';
  let heroLabel = 'Можно потратить сегодня';
  let heroVal = m.safeTodayLeft;
  let heroBadge = `Осталось ${m.daysRemaining} дн.`;
  let heroSub = `Дневная норма: ${formatMoney(Math.max(0, m.dailyAllowance), cur)} · сегодня потрачено ${formatMoney(m.spentToday, cur)}`;

  if (m.mode === 'past') {
    heroLabel = 'Итог гибкого бюджета';
    heroVal = m.flexibleRemaining;
    heroBadge = 'Месяц завершён';
    heroSub = m.flexibleRemaining >= 0
      ? `Вы уложились в бюджет и сэкономили сверху!`
      : `Перерасход за месяц составил ${formatMoney(Math.abs(m.flexibleRemaining), cur)}`;
    if (m.flexibleRemaining < 0) heroStateClass = 'state-danger';
  } else if (m.mode === 'future') {
    heroLabel = 'Плановый лимит в день';
    heroVal = m.dailyAllowance;
    heroBadge = 'Будущий месяц';
    heroSub = `Свободный бюджет: ${formatMoney(m.flexibleBudget, cur)} на ${m.totalDays} дн.`;
  } else {
    if (m.safeTodayLeft < 0) {
      heroStateClass = 'state-danger';
      heroLabel = 'Превышение дневного лимита';
      heroSub = `Сегодня уже потрачено ${formatMoney(m.spentToday, cur)} при норме ${formatMoney(Math.max(0, m.dailyAllowance), cur)}`;
    } else if (m.dailyAllowance > 0 && m.safeTodayLeft < m.dailyAllowance * 0.25) {
      heroStateClass = 'state-warn';
    }
  }

  const demoBanner = state.isDemo ? `
    <div class="card" style="padding:12px 14px; display:flex; align-items:center; justify-content:space-between; gap:10px; border-color: rgba(59,130,246,0.35);">
      <div style="font-size:12.5px; color:var(--text-secondary);">
        <strong style="color:var(--text-primary);">Демо-пример</strong> — посмотрите, как всё работает, а затем начните свой бюджет.
      </div>
      <button class="btn btn-secondary btn-sm" data-action="start-clean" style="flex-shrink:0;">С нуля</button>
    </div>
  ` : '';

  // Savings progress card
  const savePct = m.actualSavingsProgress;
  const saveCard = `
    <div class="card">
      <div class="section-head" style="margin-bottom:8px;">
        <h3 class="section-title">🎯 Копилка за месяц</h3>
        <button class="link-btn" data-action="quick-tx" data-type="saving">+ Отложить</button>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:13px; margin-bottom:8px;">
        <span class="num"><strong>${formatMoney(m.actualSaved, cur)}</strong> из ${formatMoney(m.savingsTarget, cur)}</span>
        <span class="num" style="color:var(--purple); font-weight:700;">${savePct}%</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill purple" style="width:${Math.min(100, savePct)}%"></div>
      </div>
    </div>
  `;

  // Upcoming bills preview
  const billsHtml = m.upcomingBills.length > 0 ? `
    <div class="card">
      <div class="section-head">
        <h3 class="section-title">📅 Ожидают оплаты</h3>
        <button class="link-btn" data-action="goto-tab" data-tab="plan">Все платежи</button>
      </div>
      <div class="list-stack">
        ${m.upcomingBills.slice(0, 3).map((b) => `
          <div class="row-item">
            <div class="row-left">
              <button class="bill-check ${b.paid ? 'paid' : ''}" data-action="toggle-bill" data-id="${b.id}" aria-label="Отметить оплату">
                ${b.paid ? '✓' : ''}
              </button>
              <div class="row-info">
                <div class="row-title">${esc(b.name)}</div>
                <div class="row-sub">До ${b.day || 1}-го числа</div>
              </div>
            </div>
            <div class="row-right">
              <div class="row-amount num">${formatMoney(b.amount, cur)}</div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  ` : '';

  // Top watched categories
  const activeCats = m.categoryStats
    .filter((c) => c.limit > 0 || c.spent > 0)
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 4);

  const catsHtml = activeCats.length > 0 ? `
    <div class="card">
      <div class="section-head">
        <h3 class="section-title">📊 Контроль лимитов</h3>
        <button class="link-btn" data-action="goto-tab" data-tab="plan">Настроить</button>
      </div>
      <div class="list-stack">
        ${activeCats.map((c) => renderCategoryLimitRow(c, cur)).join('')}
      </div>
    </div>
  ` : '';

  // Recent 4 transactions
  const recentTxs = m.monthTxs.slice(0, 4);
  const recentHtml = `
    <div class="card">
      <div class="section-head">
        <h3 class="section-title">🧾 Последние операции</h3>
        <button class="link-btn" data-action="goto-tab" data-tab="transactions">Все (${m.monthTxs.length})</button>
      </div>
      ${recentTxs.length === 0 ? `
        <div class="empty-state" style="padding:14px;">
          <div class="empty-desc">Операций в этом месяце пока нет. Нажмите «+» внизу, чтобы записать первую!</div>
        </div>
      ` : `
        <div class="list-stack">
          ${recentTxs.map((tx) => renderTxRow(tx, cur)).join('')}
        </div>
      `}
    </div>
  `;

  return `
    ${demoBanner}
    <section class="hero-card ${heroStateClass}">
      <div class="hero-top">
        <span class="hero-label">${heroLabel}</span>
        <span class="badge">${heroBadge}</span>
      </div>
      <div class="hero-amount num">${formatMoney(heroVal, cur)}</div>
      <div class="hero-sub">${heroSub}</div>
      <div class="hero-metrics">
        <div>
          <div class="hero-metric-label">Доход (база)</div>
          <div class="hero-metric-val num">${formatMoney(m.incomeBase, cur)}</div>
        </div>
        <div>
          <div class="hero-metric-label">Гибкие траты</div>
          <div class="hero-metric-val num">${formatMoney(m.actualExpense, cur)}</div>
        </div>
        <div>
          <div class="hero-metric-label">Остаток мес.</div>
          <div class="hero-metric-val num">${formatMoney(m.flexibleRemaining, cur)}</div>
        </div>
      </div>
    </section>

    <div class="quick-actions">
      <button class="quick-btn" data-action="quick-tx" data-type="expense">
        <div class="quick-icon expense">−</div>
        <span>Расход</span>
      </button>
      <button class="quick-btn" data-action="quick-tx" data-type="income">
        <div class="quick-icon income">+</div>
        <span>Доход</span>
      </button>
      <button class="quick-btn" data-action="quick-tx" data-type="saving">
        <div class="quick-icon save">🎯</div>
        <span>В копилку</span>
      </button>
    </div>

    <div class="advisor-card ${m.advisor.tone}">
      <div class="advisor-icon">${m.advisor.icon}</div>
      <div>
        <div class="advisor-title">${esc(m.advisor.title)}</div>
        <div class="advisor-text">${esc(m.advisor.text)}</div>
      </div>
    </div>

    ${saveCard}
    ${billsHtml}
    ${catsHtml}
    ${recentHtml}
  `;
}

// =========================================================================
// TAB 2: MONTHLY PLAN & SAVINGS GOALS
// =========================================================================
function renderPlanTab(m) {
  const cur = state.settings.currency;
  const unallocated = m.flexibleBudget - m.totalCategoryLimits;

  return `
    <div class="card">
      <div class="section-head">
        <h3 class="section-title">📝 План на ${formatMonthTitle(m.monthKey).toLowerCase()}</h3>
        <button class="link-btn" data-action="edit-month-core">Изменить</button>
      </div>

      <div class="kpi-grid" style="margin-bottom:12px;">
        <div class="kpi-box" data-action="edit-month-core" style="cursor:pointer;">
          <div class="kpi-label">Плановый доход</div>
          <div class="kpi-val num" style="color:var(--accent-strong);">${formatMoney(m.plannedIncome, cur)}</div>
          <div class="kpi-sub">Факт: ${formatMoney(m.actualIncome, cur)}</div>
        </div>
        <div class="kpi-box" data-action="edit-month-core" style="cursor:pointer;">
          <div class="kpi-label">Цель в копилку (${m.plannedSavingsRate}%)</div>
          <div class="kpi-val num" style="color:var(--purple);">${formatMoney(m.savingsTarget, cur)}</div>
          <div class="kpi-sub">Сначала платим себе</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Обязательные платежи</div>
          <div class="kpi-val num">${formatMoney(m.totalFixedBills, cur)}</div>
          <div class="kpi-sub">Оплачено: ${formatMoney(m.paidFixedBills, cur)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Свободно на жизнь</div>
          <div class="kpi-val num">${formatMoney(m.flexibleBudget, cur)}</div>
          <div class="kpi-sub">≈ ${formatMoney(m.flexibleBudget / m.totalDays, cur)}/день</div>
        </div>
      </div>

      <div class="preset-row">
        <button class="preset-btn" data-action="apply-preset" data-mode="503020">
          ⚡ Автоплан 50/30/20
          <small>20% в копилку + лимиты</small>
        </button>
        <button class="preset-btn" data-action="apply-preset" data-mode="saver">
          🛡️ Жёсткая экономия
          <small>30% в копилку + лимиты</small>
        </button>
      </div>
    </div>

    <div class="card">
      <div class="section-head">
        <h3 class="section-title">🏠 Обязательные платежи</h3>
        <button class="link-btn" data-action="add-bill">+ Добавить</button>
      </div>
      ${m.fixedBills.length === 0 ? `
        <div class="empty-state" style="padding:14px;">
          <div class="empty-desc">Добавьте аренду, ЖКХ, кредиты или подписки — приложение сразу зарезервирует их из дохода.</div>
        </div>
      ` : `
        <div class="list-stack">
          ${m.fixedBills.sort((a, b) => (a.day || 31) - (b.day || 31)).map((b) => `
            <div class="row-item ${b.paid ? 'is-paid' : ''}">
              <div class="row-left" style="flex:1;">
                <button class="bill-check ${b.paid ? 'paid' : ''}" data-action="toggle-bill" data-id="${b.id}" aria-label="Оплачено">
                  ${b.paid ? '✓' : ''}
                </button>
                <div class="row-info" data-action="edit-bill" data-id="${b.id}" style="cursor:pointer; flex:1;">
                  <div class="row-title">${esc(b.name)}</div>
                  <div class="row-sub">Каждое ${b.day || 1}-е число · ${b.paid ? 'оплачено' : 'ожидает'}</div>
                </div>
              </div>
              <div class="row-right" data-action="edit-bill" data-id="${b.id}" style="cursor:pointer;">
                <div class="row-amount num">${formatMoney(b.amount, cur)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      `}
    </div>

    <div class="card">
      <div class="section-head" style="margin-bottom:6px;">
        <h3 class="section-title">🏷️ Лимиты по категориям</h3>
        <span class="badge ${unallocated < 0 ? 'red' : 'green'} num">
          ${unallocated >= 0 ? `Запас: ${formatMoney(unallocated, cur)}` : `Перебор: ${formatMoney(Math.abs(unallocated), cur)}`}
        </span>
      </div>
      <div style="font-size:12px; color:var(--text-muted); margin-bottom:12px;">
        Нажмите на любую категорию, чтобы задать месячный лимит.
      </div>
      <div class="list-stack">
        ${m.categoryStats.map((c) => renderCategoryLimitRow(c, cur)).join('')}
      </div>
    </div>

    <div class="card">
      <div class="section-head">
        <h3 class="section-title">🏦 Цели накоплений</h3>
        <button class="link-btn" data-action="add-goal">+ Новая цель</button>
      </div>
      ${state.goals.length === 0 ? `
        <div class="empty-state" style="padding:14px;">
          <div class="empty-desc">Создайте цель (подушка безопасности, отпуск, покупка), чтобы видеть прогресс накоплений.</div>
        </div>
      ` : `
        <div class="list-stack">
          ${state.goals.map((g) => {
            const pct = g.target > 0 ? Math.min(100, Math.round((g.saved / g.target) * 100)) : 0;
            return `
              <div class="budget-item" data-action="edit-goal" data-id="${g.id}">
                <div class="budget-item-top">
                  <div class="budget-cat-name"><span>${g.emoji || '🎯'}</span><span>${esc(g.name)}</span></div>
                  <span class="badge blue num">${pct}%</span>
                </div>
                <div style="display:flex; justify-content:space-between; font-size:12.5px; color:var(--text-secondary);">
                  <span class="num"><strong style="color:var(--text-primary);">${formatMoney(g.saved, cur)}</strong> / ${formatMoney(g.target, cur)}</span>
                  <span class="num">Осталось ${formatMoney(Math.max(0, g.target - g.saved), cur)}</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill purple" style="width:${pct}%"></div>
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
// TAB 3: TRANSACTIONS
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

  // Group by date
  const groups = new Map();
  for (const tx of filtered) {
    if (!groups.has(tx.date)) groups.set(tx.date, []);
    groups.get(tx.date).push(tx);
  }

  let listHtml = '';
  if (filtered.length === 0) {
    listHtml = `
      <div class="card empty-state">
        <div class="empty-icon">🔍</div>
        <div class="empty-title">Операций не найдено</div>
        <div class="empty-desc">Измените фильтр или добавьте новую операцию кнопкой «+».</div>
      </div>
    `;
  } else {
    for (const [date, items] of groups.entries()) {
      const dayExpense = items.filter((i) => i.type === 'expense').reduce((s, i) => s + Number(i.amount), 0);
      listHtml += `
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <div class="date-group-label">${formatShortDate(date)}</div>
          ${dayExpense > 0 ? `<div class="date-group-label num">−${formatMoney(dayExpense, cur)}</div>` : ''}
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
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <input class="search-input" id="tx-search-input" type="search" placeholder="Поиск по заметке или категории..." value="${esc(txSearchQuery)}" />
    </div>

    <div class="chip-row">
      <button class="chip ${txFilterCategory === 'all' ? 'active' : ''}" data-action="tx-filter-cat" data-val="all">Все категории</button>
      ${filterCats.map((c) => `
        <button class="chip ${txFilterCategory === c.id ? 'active' : ''}" data-action="tx-filter-cat" data-val="${c.id}">
          ${c.emoji} ${esc(c.name)}
        </button>
      `).join('')}
    </div>

    ${listHtml}
  `;
}

// =========================================================================
// TAB 4: ANALYTICS
// =========================================================================
function renderAnalyticsTab(m) {
  const cur = state.settings.currency;
  const forecastPositive = m.projectedEndBalance >= 0;

  // Identify top saving opportunities (categories with highest spend or over-limit)
  const leaks = m.categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 3);

  return `
    <div class="card">
      <div class="section-head">
        <h3 class="section-title">🔮 Прогноз до конца месяца</h3>
        <span class="badge ${forecastPositive ? 'green' : 'red'}">
          ${forecastPositive ? 'В плюсе' : 'Риск минуса'}
        </span>
      </div>
      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-label">Средняя трата в день</div>
          <div class="kpi-val num">${formatMoney(m.avgDailySpend, cur)}</div>
          <div class="kpi-sub">Норма: ${formatMoney(Math.max(0, m.flexibleBudget / m.totalDays), cur)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Прогноз остатка</div>
          <div class="kpi-val num" style="color:${forecastPositive ? 'var(--accent-strong)' : 'var(--danger)'};">
            ${formatMoney(m.projectedEndBalance, cur, true)}
          </div>
          <div class="kpi-sub">Сверх цели копилки</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Всего накопите</div>
          <div class="kpi-val num" style="color:var(--purple);">${formatMoney(Math.max(0, m.projectedTotalSavings), cur)}</div>
          <div class="kpi-sub">Цель: ${formatMoney(m.savingsTarget, cur)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Норма сбережений</div>
          <div class="kpi-val num">${m.incomeBase > 0 ? Math.max(0, Math.round((m.projectedTotalSavings / m.incomeBase) * 100)) : 0}%</div>
          <div class="kpi-sub">Ориентир: 20%+</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="section-head">
        <h3 class="section-title">🍩 Структура расходов</h3>
      </div>
      ${renderDonutChart(m.categoryStats, m.actualExpense, cur)}
    </div>

    <div class="card">
      <div class="section-head">
        <h3 class="section-title">📈 Темп трат по дням</h3>
        <span style="font-size:12px; color:var(--text-muted);">Красный = выше нормы</span>
      </div>
      ${renderDailyBarChart(m.spentByDay, m.flexibleBudget / m.totalDays, cur)}
    </div>

    <div class="card">
      <div class="section-head">
        <h3 class="section-title">💡 Где потенциал экономии</h3>
      </div>
      ${leaks.length === 0 ? `
        <div class="empty-state" style="padding:12px;">
          <div class="empty-desc">Недостаточно данных за этот месяц.</div>
        </div>
      ` : `
        <div class="list-stack">
          ${leaks.map((c) => {
            const cut15 = Math.round((c.spent * 0.15) / 100) * 100;
            const share = m.actualExpense > 0 ? Math.round((c.spent / m.actualExpense) * 100) : 0;
            return `
              <div class="row-item">
                <div class="row-left">
                  <div class="avatar-emoji">${c.emoji}</div>
                  <div class="row-info">
                    <div class="row-title">${esc(c.name)} (${share}%)</div>
                    <div class="row-sub">Снизив на 15%, сэкономите ≈ ${formatMoney(cut15, cur)}</div>
                  </div>
                </div>
                <div class="row-right">
                  <div class="row-amount num">${formatMoney(c.spent, cur)}</div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>
  `;
}

// Shared Row Renderers
function renderCategoryLimitRow(c, cur) {
  const fillClass = c.status === 'danger' ? 'danger' : c.status === 'warn' ? 'warn' : '';
  const widthPct = c.limit > 0 ? Math.min(100, c.pct) : (c.spent > 0 ? 100 : 0);
  const subLabel = c.limit > 0
    ? (c.remaining >= 0 ? `Осталось ${formatMoney(c.remaining, cur)}` : `Перерасход ${formatMoney(Math.abs(c.remaining), cur)}`)
    : 'Лимит не задан';

  return `
    <div class="budget-item" data-action="edit-cat-limit" data-id="${c.id}">
      <div class="budget-item-top">
        <div class="budget-cat-name">
          <span>${c.emoji}</span>
          <span>${esc(c.name)}</span>
        </div>
        <div class="budget-nums num">
          <strong>${formatMoney(c.spent, cur)}</strong>${c.limit > 0 ? ` / ${formatMoney(c.limit, cur)}` : ''}
        </div>
      </div>
      <div class="progress-track">
        <div class="progress-fill ${fillClass}" style="width:${widthPct}%"></div>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:11.5px; color:${c.status === 'danger' ? 'var(--danger)' : 'var(--text-muted)'};">
        <span>${subLabel}</span>
        ${c.limit > 0 ? `<span class="num">${c.pct}%</span>` : ''}
      </div>
    </div>
  `;
}

function renderTxRow(tx, cur) {
  const cat = getCategoryById(tx.categoryId);
  const goal = tx.goalId ? state.goals.find((g) => g.id === tx.goalId) : null;
  const title = tx.note?.trim() || (goal ? `В цель: ${goal.name}` : cat.name);
  const subtitle = `${cat.name} · ${formatShortDate(tx.date)}`;
  const prefix = tx.type === 'income' ? '+' : tx.type === 'saving' ? '→ ' : '−';

  return `
    <div class="row-item clickable" data-action="edit-tx" data-id="${tx.id}">
      <div class="row-left">
        <div class="avatar-emoji">${cat.emoji}</div>
        <div class="row-info">
          <div class="row-title">${esc(title)}</div>
          <div class="row-sub">${esc(subtitle)}</div>
        </div>
      </div>
      <div class="row-right">
        <div class="row-amount ${tx.type} num">${prefix}${formatMoney(tx.amount, cur)}</div>
      </div>
    </div>
  `;
}

// =========================================================================
// BOTTOM SHEETS (MODALS)
// =========================================================================

// 1. Add / Edit Transaction Sheet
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
          <label class="field-label">Куда отложить</label>
          <select class="select" id="tx-goal">
            ${state.goals.length === 0
              ? '<option value="">Общая копилка</option>'
              : state.goals.map((g) => `<option value="${g.id}" ${g.id === selectedGoalId ? 'selected' : ''}>${g.emoji || '🎯'} ${esc(g.name)} (${formatMoney(g.saved, state.settings.currency)})</option>`).join('')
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
                <span class="emoji">${c.emoji}</span>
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
            <label class="field-label">Комментарий</label>
            <input class="input" id="tx-note" type="text" placeholder="Например: кофе" value="${esc(tx?.note || '')}" />
          </div>
        </div>

        <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить изменения' : 'Добавить операцию'}</button>
        ${isEdit ? `<button class="btn btn-danger" type="button" id="btn-delete-tx">Удалить операцию</button>` : ''}
      </form>
    `);

    // Bind type switches
    sheetBody.querySelectorAll('[data-pick-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeType = btn.dataset.pickType;
        renderForm();
      });
    });

    // Bind category picker
    sheetBody.querySelectorAll('[data-pick-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCatId = btn.dataset.pickCat;
        sheetBody.querySelectorAll('[data-pick-cat]').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    // Submit handler
    const form = document.getElementById('tx-form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = Number(document.getElementById('tx-amount').value);
      const date = document.getElementById('tx-date').value;
      const note = document.getElementById('tx-note').value.trim();
      const goalEl = document.getElementById('tx-goal');
      const goalId = activeType === 'saving' && goalEl ? goalEl.value : undefined;

      if (!amount || amount <= 0) return;

      if (isEdit) {
        // Revert old goal delta if needed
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
        showToast('Операция обновлена');
      } else {
        const newTx = {
          id: uid('tx'),
          type: activeType,
          amount,
          categoryId: activeType === 'saving' ? 'saving' : selectedCatId,
          goalId,
          date,
          note
        };
        state.transactions.push(newTx);
        if (activeType === 'saving' && goalId) {
          const g = state.goals.find((x) => x.id === goalId);
          if (g) g.saved = (g.saved || 0) + amount;
        }
        state.isDemo = false;
        showToast(activeType === 'saving' ? 'Отложено в копилку!' : 'Операция добавлена');
      }

      closeSheet();
      persistAndRender();
    });

    // Delete handler
    const delBtn = document.getElementById('btn-delete-tx');
    if (delBtn && isEdit) {
      delBtn.addEventListener('click', () => {
        if (tx.type === 'saving' && tx.goalId) {
          const g = state.goals.find((x) => x.id === tx.goalId);
          if (g) g.saved = Math.max(0, (g.saved || 0) - Number(tx.amount));
        }
        state.transactions = state.transactions.filter((x) => x.id !== tx.id);
        closeSheet();
        showToast('Операция удалена');
        persistAndRender();
      });
    }
  }

  renderForm();
}

// 2. Edit Monthly Income & Savings Target
function openMonthCoreSheet() {
  const plan = ensureMonthPlan(state, currentMonthKey);
  const cur = state.settings.currency;

  openSheet(`План: ${formatMonthTitle(currentMonthKey)}`, `
    <form id="core-plan-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Ожидаемый доход за месяц (${cur})</label>
        <input class="input amount-input num" id="plan-income" type="number" inputmode="decimal" min="0" value="${plan.plannedIncome || ''}" placeholder="100000" required />
      </div>
      <div class="field">
        <label class="field-label">Сколько хочу отложить в копилку (${cur})</label>
        <input class="input num" id="plan-savings" type="number" inputmode="decimal" min="0" value="${plan.savingsTarget || ''}" placeholder="20000" />
        <div class="preset-row" style="margin-top:6px;">
          <button type="button" class="preset-btn" data-save-pct="10">10%</button>
          <button type="button" class="preset-btn" data-save-pct="20">20%</button>
          <button type="button" class="preset-btn" data-save-pct="30">30%</button>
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
    showToast('План на месяц обновлён');
    persistAndRender();
  });
}

// 3. Add / Edit Fixed Bill
function openBillSheet(bill = null) {
  const plan = ensureMonthPlan(state, currentMonthKey);
  const isEdit = Boolean(bill);

  openSheet(isEdit ? 'Изменить платёж' : 'Обязательный платёж', `
    <form id="bill-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Название</label>
        <input class="input" id="bill-name" type="text" placeholder="Аренда, ЖКХ, подписка..." value="${esc(bill?.name || '')}" required />
      </div>
      <div class="btn-row">
        <div class="field">
          <label class="field-label">Сумма (${state.settings.currency})</label>
          <input class="input num" id="bill-amount" type="number" inputmode="decimal" min="1" value="${bill?.amount || ''}" required />
        </div>
        <div class="field">
          <label class="field-label">День оплаты (1–31)</label>
          <input class="input num" id="bill-day" type="number" inputmode="numeric" min="1" max="31" value="${bill?.day || 10}" required />
        </div>
      </div>
      <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить' : 'Добавить платёж'}</button>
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
      showToast('Платёж обновлён');
    } else {
      plan.fixedBills.push({ id: uid('bill'), name, amount, day, paid: false });
      showToast('Обязательный платёж добавлен');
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
      showToast('Платёж удалён');
      persistAndRender();
    });
  }
}

// 4. Edit Category Limit
function openCategoryLimitSheet(catId) {
  const cat = getCategoryById(catId);
  const plan = ensureMonthPlan(state, currentMonthKey);
  const currentLimit = plan.categoryLimits[catId] || '';

  openSheet(`${cat.emoji} Лимит: ${cat.name}`, `
    <form id="cat-limit-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Месячный лимит (${state.settings.currency})</label>
        <input class="input amount-input num" id="cat-limit-val" type="number" inputmode="decimal" min="0" value="${currentLimit}" placeholder="0" autofocus />
        <span style="font-size:12px; color:var(--text-muted);">Укажите 0, если лимит для этой категории не нужен.</span>
      </div>
      <button class="btn btn-primary" type="submit">Сохранить лимит</button>
    </form>
  `);

  document.getElementById('cat-limit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = Math.max(0, Number(document.getElementById('cat-limit-val').value) || 0);
    plan.categoryLimits[catId] = val;
    closeSheet();
    showToast(`Лимит «${cat.name}» обновлён`);
    persistAndRender();
  });
}

// 5. Add / Edit Savings Goal
function openGoalSheet(goal = null) {
  const isEdit = Boolean(goal);
  const emojis = ['🛡️', '✈️', '📱', '🚗', '🏠', '🎓', '💎', '🎯'];
  let pickedEmoji = goal?.emoji || '🎯';

  openSheet(isEdit ? 'Цель накоплений' : 'Новая цель', `
    <form id="goal-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Иконка</label>
        <div class="cat-grid">
          ${emojis.map((em) => `
            <button type="button" class="cat-tile ${em === pickedEmoji ? 'active' : ''}" data-pick-emoji="${em}">
              <span class="emoji">${em}</span>
            </button>
          `).join('')}
        </div>
      </div>
      <div class="field">
        <label class="field-label">Название цели</label>
        <input class="input" id="goal-name" type="text" placeholder="Подушка безопасности, отпуск..." value="${esc(goal?.name || '')}" required />
      </div>
      <div class="btn-row">
        <div class="field">
          <label class="field-label">Нужно накопить</label>
          <input class="input num" id="goal-target" type="number" inputmode="decimal" min="1" value="${goal?.target || ''}" required />
        </div>
        <div class="field">
          <label class="field-label">Уже отложено</label>
          <input class="input num" id="goal-saved" type="number" inputmode="decimal" min="0" value="${goal?.saved ?? 0}" />
        </div>
      </div>
      <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить цель' : 'Создать цель'}</button>
      ${isEdit ? `<button class="btn btn-danger" type="button" id="btn-del-goal">Удалить цель</button>` : ''}
    </form>
  `);

  sheetBody.querySelectorAll('[data-pick-emoji]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pickedEmoji = btn.dataset.pickEmoji;
      sheetBody.querySelectorAll('[data-pick-emoji]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  document.getElementById('goal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('goal-name').value.trim();
    const target = Number(document.getElementById('goal-target').value);
    const saved = Math.max(0, Number(document.getElementById('goal-saved').value) || 0);
    if (!name || !target) return;

    if (isEdit) {
      goal.name = name;
      goal.emoji = pickedEmoji;
      goal.target = target;
      goal.saved = saved;
      showToast('Цель обновлена');
    } else {
      state.goals.push({ id: uid('goal'), name, emoji: pickedEmoji, target, saved });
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

// 6. Settings & Backup Sheet
function openSettingsSheet() {
  const currencies = ['₽', '$', '€', '₸', 'Br', '₴'];

  openSheet('Настройки и данные', `
    <div class="field">
      <label class="field-label">Валюта</label>
      <div class="chip-row">
        ${currencies.map((c) => `
          <button type="button" class="chip ${state.settings.currency === c ? 'active' : ''}" data-set-cur="${c}" style="min-width:48px; text-align:center;">
            ${c}
          </button>
        `).join('')}
      </div>
    </div>

    <div class="field">
      <label class="field-label">Резервная копия (данные хранятся локально на телефоне)</label>
      <div class="btn-row">
        <button type="button" class="btn btn-secondary" id="btn-export-json">⬇️ Скачать JSON</button>
        <button type="button" class="btn btn-secondary" id="btn-import-json">⬆️ Загрузить JSON</button>
      </div>
    </div>

    <div class="field">
      <label class="field-label">Управление данными</label>
      <div class="btn-row">
        <button type="button" class="btn btn-secondary" id="btn-load-demo">✨ Демо-пример</button>
        <button type="button" class="btn btn-danger" id="btn-wipe-all">🗑️ Очистить всё</button>
      </div>
    </div>

    <div style="font-size:12px; color:var(--text-muted); text-align:center; padding-top:4px;">
      FinFlow v1 · Работает офлайн · Ваши данные не отправляются на сервер
    </div>
  `);

  sheetBody.querySelectorAll('[data-set-cur]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.currency = btn.dataset.setCur;
      persistAndRender();
      openSettingsSheet();
      showToast(`Валюта: ${state.settings.currency}`);
    });
  });

  document.getElementById('btn-export-json').addEventListener('click', () => {
    exportStateJSON(state);
    showToast('Резервная копия сохранена');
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
    if (confirm('Удалить все операции и планы и начать с чистого листа?')) {
      state = createEmptyState();
      currentMonthKey = getMonthKey(new Date());
      closeSheet();
      showToast('Данные очищены — можно начинать!');
      persistAndRender();
    }
  });
}

// =========================================================================
// GLOBAL EVENT LISTENERS
// =========================================================================

// Header navigation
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
  showToast('Текущий месяц');
});

document.getElementById('btn-theme-toggle').addEventListener('click', () => {
  state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
  persistAndRender();
});

document.getElementById('btn-open-settings').addEventListener('click', openSettingsSheet);

// FAB
document.getElementById('btn-fab-add').addEventListener('click', () => openTxSheet({ type: 'expense' }));

// Bottom Nav
document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
});

// Close sheet
document.getElementById('btn-sheet-close').addEventListener('click', closeSheet);
sheetBackdrop.addEventListener('click', (e) => {
  if (e.target === sheetBackdrop) closeSheet();
});

// File import handler
importFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = parseImportedJSON(String(reader.result));
      state = imported;
      closeSheet();
      showToast('Данные успешно восстановлены!');
      persistAndRender();
    } catch (err) {
      alert(err.message || 'Не удалось прочитать файл');
    } finally {
      importFileInput.value = '';
    }
  };
  reader.readAsText(file);
});

// Delegated clicks inside main content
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
    showToast('Чистый старт! Укажите ваш доход на месяц.');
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
      showToast('Применён режим жёсткой экономии (30% в копилку)');
    } else {
      const auto = build503020Limits(plan.plannedIncome, fixedTotal);
      plan.savingsTarget = auto.savingsTarget;
      plan.categoryLimits = auto.categoryLimits;
      showToast('Автоплан 50/30/20 применён!');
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
  }
});

// Delegated search input listener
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

// Register Service Worker for PWA offline capability
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Initial render
render();

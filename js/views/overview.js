import { CURRENCY } from '../storage.js';
import { formatMoney, formatMonthPrep, formatNumber } from '../finance.js';
import { esc, SVG_CHECK } from '../utils.js';
import { renderTxRow } from './shared.js';

export function renderOverviewTab(state, m) {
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
    : `Свободно на жизнь: ${formatMoney(m.freeToSpendNow)}`;

  // Transparent 1-line breakdown so the user always sees how daily limit is derived
  const reserveParts = [];
  if (m.remainingToSave > 0) reserveParts.push(`в копилку ${formatMoney(m.remainingToSave)}`);
  if (m.unpaidFixedBills > 0) reserveParts.push(`платежи ${formatMoney(m.unpaidFixedBills)}`);
  const formulaHint = reserveParts.length > 0 && m.mode === 'current'
    ? `<div class="hero-formula-hint">Свободно до ЗП: <span class="num">${formatMoney(m.freeToSpendNow)}</span> (резерв: ${reserveParts.join(', ')})</div>`
    : '';

  const demoBar = state.isDemo ? `
    <div class="demo-bar">
      <span>Демо-данные в ${CURRENCY}</span>
      <button class="btn btn-primary btn-inline" data-action="start-clean">Начать с нуля</button>
    </div>
  ` : '';

  const needsOnboarding = !state.isDemo && m.currentBalance === 0 && m.monthTxs.length === 0 && m.plannedIncome === 0;
  const onboardingCard = needsOnboarding ? `
    <section class="surface surface-tight">
      <div class="section-header" style="margin-bottom:6px;">
        <h2 class="section-title">Быстрый старт</h2>
      </div>
      <div style="font-size:13px; color:var(--text-secondary); margin-bottom:14px; line-height:1.45;">
        Укажите текущий баланс, день зарплаты и сколько хотите отложить — приложение само посчитает дневной лимит.
      </div>
      <button class="btn btn-primary" data-action="open-quick-setup">Настроить за 15 секунд</button>
    </section>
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
              <button class="bill-box ${b.paid ? 'paid' : ''}" data-action="toggle-bill" data-id="${esc(b.id)}" aria-label="Отметить оплату">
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
    ${onboardingCard}

    <section class="surface">
      <div class="hero-top">
        <span>${heroLabel}</span>
        <button class="sync-link" data-action="sync-balance">Обновить баланс</button>
      </div>
      <div class="hero-number num" style="color:${isOverToday ? 'var(--coral)' : 'var(--text-primary)'}">
        ${formatNumber(heroVal)}<span class="unit">${CURRENCY}</span>
      </div>
      <div class="hero-sub">${heroSub}</div>
      ${formulaHint}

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
          ${recentTxs.map((tx) => renderTxRow(state, tx)).join('')}
        </div>
      `}
    </section>
  `;
}

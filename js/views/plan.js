import { CURRENCY } from '../storage.js';
import { formatMoney } from '../finance.js';
import { esc, SVG_CHECK } from '../utils.js';
import { renderCategoryLimitRow } from './shared.js';

export function renderPlanTab(state, m) {
  const paydaySub = m.payday > 1
    ? `Следующая ЗП ${m.bounds.nextPaydayLabel}${m.bounds.nextShiftedFromWeekend ? ' · перенос на пт' : ''}`
    : 'Календарный месяц (с 1-го числа)';

  const perDayText = m.mode === 'current'
    ? `${formatMoney(Math.max(0, m.freeToSpendNow / Math.max(1, m.daysRemaining)))}/день · ${m.daysRemaining} дн.`
    : `${formatMoney(Math.max(0, m.freeToSpendNow / m.totalDays))}/день · ${m.totalDays} дн.`;

  const paidBillsCount = m.fixedBills.filter((b) => b.paid).length;
  const billsSub = m.fixedBills.length > 0
    ? `${formatMoney(m.totalFixedBills)} · оплачено ${paidBillsCount} из ${m.fixedBills.length}`
    : '';

  const goalsSub = m.totalSavingsStash > 0
    ? `В копилке ${formatMoney(m.totalSavingsStash)}`
    : '';

  return `
    <!-- Transparent Budget Equation Card (Exact to the kopeck) -->
    <section class="surface surface-tight">
      <div class="section-header" style="margin-bottom:14px;">
        <h2 class="section-title">Расчёт до зарплаты</h2>
        <button class="sync-link" data-action="edit-payday">ЗП: ${m.payday}-е</button>
      </div>

      <div class="formula-list">
        <div class="formula-row clickable" role="button" tabindex="0" data-action="sync-balance">
          <div class="formula-label">
            <span>Текущий баланс</span>
          </div>
          <strong class="formula-val num">${formatMoney(m.currentBalance)}</strong>
        </div>
        <div class="formula-row clickable" role="button" tabindex="0" data-action="open-savings-plan">
          <div class="formula-label">
            <span>Осталось отложить</span>
            ${m.savingsTarget > 0 ? `<span class="formula-sub num">План ${formatMoney(m.savingsTarget)}</span>` : ''}
          </div>
          <strong class="formula-val num" style="color:var(--amber);">${m.remainingToSave > 0 ? `−${formatMoney(m.remainingToSave)}` : `0 ${CURRENCY}`}</strong>
        </div>
        <div class="formula-row">
          <div class="formula-label">
            <span>Неоплаченные платежи</span>
          </div>
          <strong class="formula-val num">${m.unpaidFixedBills > 0 ? `−${formatMoney(m.unpaidFixedBills)}` : `0 ${CURRENCY}`}</strong>
        </div>
        <div class="formula-row is-total">
          <div class="formula-label">
            <span class="formula-total-title">Свободно на жизнь</span>
            <span class="formula-sub num">${perDayText}</span>
          </div>
          <span class="formula-val formula-total-val num" style="color:${m.freeToSpendNow < 0 ? 'var(--coral)' : 'var(--text-primary)'};">
            ${formatMoney(m.freeToSpendNow)}
          </span>
        </div>
      </div>

      <div class="formula-foot">
        ${esc(paydaySub)}
      </div>
    </section>

    <!-- Fixed Bills -->
    <section class="surface surface-tight">
      <div class="section-header">
        <div class="section-heading">
          <h2 class="section-title">Обязательные платежи</h2>
          ${billsSub ? `<span class="section-sub num">${billsSub}</span>` : ''}
        </div>
        <button class="text-action" data-action="add-bill">+ Добавить</button>
      </div>
      ${m.fixedBills.length === 0 ? `
        <div class="empty-state">Аренда, коммуналка, подписки — вычитаются из свободных денег автоматически.</div>
      ` : `
        <div class="clean-list">
          ${m.fixedBills.map((b) => `
            <div class="clean-row ${b.paid ? 'is-paid' : ''}">
              <div class="row-main">
                <button class="bill-box ${b.paid ? 'paid' : ''}" data-action="toggle-bill" data-id="${esc(b.id)}" aria-label="Оплачено">
                  ${b.paid ? SVG_CHECK : ''}
                </button>
                <div class="row-text" role="button" tabindex="0" data-action="edit-bill" data-id="${esc(b.id)}" style="cursor:pointer; flex:1;">
                  <div class="row-title">${esc(b.name)}</div>
                  <div class="row-sub">${b.day || 1}-е число</div>
                </div>
              </div>
              <div class="row-amount num" data-action="edit-bill" data-id="${esc(b.id)}" style="cursor:pointer;">${formatMoney(b.amount)}</div>
            </div>
          `).join('')}
        </div>
      `}
    </section>

    <!-- Optional Category Limits -->
    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Лимиты по категориям</h2>
        <button class="text-action" data-action="apply-preset" data-mode="503020">Авто 50/30/20</button>
      </div>
      <div class="clean-list">
        ${m.categoryStats.map((c) => renderCategoryLimitRow(c)).join('')}
      </div>
    </section>

    <!-- Savings Goals -->
    <section class="surface surface-tight">
      <div class="section-header">
        <div class="section-heading">
          <h2 class="section-title">Цели накоплений</h2>
          ${goalsSub ? `<span class="section-sub num">${goalsSub}</span>` : ''}
        </div>
        <button class="text-action" data-action="add-goal">+ Цель</button>
      </div>
      ${state.goals.length === 0 ? `
        <div class="empty-state">Необязательно: можно копить в общую копилку или создать цель.</div>
      ` : `
        <div class="clean-list">
          ${state.goals.map((g) => {
            const pct = g.target > 0 ? Math.min(100, Math.round((g.saved / g.target) * 100)) : 0;
            return `
              <div class="limit-item" role="button" tabindex="0" data-action="edit-goal" data-id="${esc(g.id)}">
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
          ${m.unallocatedStash > 0 ? `
            <div class="limit-item" role="button" tabindex="0" data-action="edit-stash">
              <div class="limit-top">
                <span class="limit-name" style="color:var(--text-secondary);">Без цели (общая копилка)</span>
                <span class="limit-nums num"><strong>${formatMoney(m.unallocatedStash)}</strong></span>
              </div>
            </div>
          ` : ''}
        </div>
      `}
    </section>
  `;
}

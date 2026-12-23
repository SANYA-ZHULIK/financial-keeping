import { CURRENCY } from '../storage.js';
import { formatMoney, formatNumber } from '../finance.js';
import { esc, SVG_CHECK } from '../utils.js';
import { renderCategoryLimitRow } from './shared.js';

export function renderPlanTab(state, m) {
  const unallocated = m.flexibleBudget - m.totalCategoryLimits;
  const paydaySub = m.payday > 1
    ? `Цикл с ${m.payday}-го числа (${m.bounds.shortLabel}, ${m.totalDays} дн.)`
    : 'Календарный месяц (с 1-го числа)';

  return `
    <section class="surface surface-tight clickable" role="button" tabindex="0" data-action="edit-payday" style="cursor:pointer;">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:12px;">
        <div>
          <div class="section-title" style="margin-bottom:2px;">День зарплаты</div>
          <div style="font-size:12.5px; color:var(--text-secondary);">${esc(paydaySub)}</div>
        </div>
        <span class="sync-link">${m.payday}-е число</span>
      </div>
    </section>

    <div class="metric-grid-2">
      <div class="metric-card" role="button" tabindex="0" data-action="edit-month-core">
        <div class="metric-label">Доход (план)</div>
        <div class="metric-value num">${formatNumber(m.plannedIncome)}<span class="unit">${CURRENCY}</span></div>
        <div class="metric-sub">Факт: ${formatMoney(m.actualIncome)}</div>
      </div>
      <div class="metric-card" role="button" tabindex="0" data-action="open-savings-plan">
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
        <h2 class="section-title">Цели накоплений (${formatMoney(m.totalSavingsStash)})</h2>
        <button class="text-action" data-action="add-goal">+ Цель</button>
      </div>
      ${state.goals.length === 0 ? `
        <div class="empty-state">Создайте цель, чтобы видеть прогресс накоплений.</div>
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

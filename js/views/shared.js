import { formatMoney, formatShortDate } from '../finance.js';
import { esc, getCategoryById } from '../utils.js';

export function renderCategoryLimitRow(c) {
  const fillClass = c.status === 'danger' ? 'danger' : c.status === 'warn' ? 'warn' : '';
  const widthPct = c.limit > 0 ? Math.min(100, c.pct) : (c.spent > 0 ? 100 : 0);

  return `
    <div class="limit-item" role="button" tabindex="0" data-action="edit-cat-limit" data-id="${esc(c.id)}">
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

export function renderTxRow(state, tx) {
  const cat = getCategoryById(state, tx.categoryId);
  const goal = tx.goalId ? state.goals.find((g) => g.id === tx.goalId) : null;
  const title = tx.note?.trim() || (goal ? goal.name : cat.name);
  const subtitle = `${cat.name}, ${formatShortDate(tx.date)}`;
  const prefix = tx.type === 'income' ? '+' : tx.type === 'saving' ? '' : '−';

  return `
    <div class="clean-row clickable" role="button" tabindex="0" data-action="edit-tx" data-id="${esc(tx.id)}">
      <div class="row-main">
        <span class="row-bar" style="background:${cat.color}"></span>
        <div class="row-text">
          <div class="row-title">${esc(title)}</div>
          <div class="row-sub">${esc(subtitle)}</div>
        </div>
      </div>
      <div class="row-amount ${esc(tx.type)} num">${prefix}${formatMoney(tx.amount)}</div>
    </div>
  `;
}

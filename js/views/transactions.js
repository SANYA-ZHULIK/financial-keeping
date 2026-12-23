import { formatMoney, formatShortDate } from '../finance.js';
import { esc, getCategoryById, SVG_SEARCH } from '../utils.js';
import { renderTxRow } from './shared.js';

export function renderTransactionsList(state, m, { filterType, filterCategory, searchQuery }) {
  const q = searchQuery.trim().toLowerCase();

  const filtered = m.monthTxs.filter((tx) => {
    if (filterType !== 'all' && tx.type !== filterType) return false;
    if (filterCategory !== 'all' && tx.categoryId !== filterCategory) return false;
    if (q) {
      const cat = getCategoryById(state, tx.categoryId);
      const goal = tx.goalId ? state.goals.find((g) => g.id === tx.goalId) : null;
      const hay = `${tx.note || ''} ${cat.name} ${goal?.name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    return `<div class="surface empty-state">Операций не найдено.</div>`;
  }

  const groups = new Map();
  for (const tx of filtered) {
    if (!groups.has(tx.date)) groups.set(tx.date, []);
    groups.get(tx.date).push(tx);
  }

  let listHtml = '';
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
            ${items.map((tx) => renderTxRow(state, tx)).join('')}
          </div>
        </section>
      </div>
    `;
  }
  return listHtml;
}

export function renderTransactionsTab(state, m, filters) {
  const { filterType, filterCategory, searchQuery } = filters;

  const filterCats = filterType === 'saving'
    ? []
    : filterType === 'income'
      ? state.categories.filter((c) => c.type === 'income')
      : filterType === 'expense'
        ? state.categories.filter((c) => c.type === 'expense')
        : state.categories;

  const listHtml = renderTransactionsList(state, m, filters);

  return `
    <div class="segmented segmented-4">
      <button class="seg-btn ${filterType === 'all' ? 'active' : ''}" data-action="tx-filter-type" data-val="all">Все</button>
      <button class="seg-btn ${filterType === 'expense' ? 'active' : ''}" data-action="tx-filter-type" data-val="expense">Расходы</button>
      <button class="seg-btn ${filterType === 'income' ? 'active' : ''}" data-action="tx-filter-type" data-val="income">Доходы</button>
      <button class="seg-btn ${filterType === 'saving' ? 'active' : ''}" data-action="tx-filter-type" data-val="saving">Копилка</button>
    </div>

    <div class="search-box">
      ${SVG_SEARCH}
      <input class="search-input" id="tx-search-input" type="search" placeholder="Поиск по заметке, категории или цели" value="${esc(searchQuery)}" />
    </div>

    ${filterCats.length > 0 ? `
      <div class="chip-row">
        <button class="chip ${filterCategory === 'all' ? 'active' : ''}" data-action="tx-filter-cat" data-val="all">Все</button>
        ${filterCats.map((c) => `
          <button class="chip ${filterCategory === c.id ? 'active' : ''}" data-action="tx-filter-cat" data-val="${esc(c.id)}">
            ${esc(c.name)}
          </button>
        `).join('')}
      </div>
    ` : ''}

    <div id="tx-list-container" class="tx-list-container">
      ${listHtml}
    </div>
  `;
}

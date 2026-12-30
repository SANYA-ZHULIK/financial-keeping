import {
  CURRENCY,
  createDemoState,
  createEmptyState,
  exportStateJSON,
  formatDateISO,
  uid
} from '../storage.js';
import {
  computeMonthMetrics,
  ensurePeriodPlan,
  formatMoney,
  formatNumber,
  getCurrentPeriodKey,
  getPeriodBounds,
  normalizePayday
} from '../finance.js';
import { esc, getCategoryById, parseAmountValue } from '../utils.js';
import { renderAmountField } from '../ui/inputs.js';
import { closeSheet, getSheetBody, openSheet, showToast, updateSheetContent } from '../ui/sheet.js';
import { openPaydaySheet } from './plan-sheets.js';
import { openSupabaseSheet } from './sync-sheet.js';
import { isSyncConfigured } from '../sync.js';

function adjustSavingTarget(state, goalId, delta) {
  if (goalId) {
    const goal = state.goals.find((g) => g.id === goalId);
    if (goal) {
      goal.saved = Math.max(0, Math.round(((Number(goal.saved) || 0) + delta) * 100) / 100);
      return;
    }
  }
  state.stashSaved = Math.max(0, Math.round(((Number(state.stashSaved) || 0) + delta) * 100) / 100);
}

// 1. Instant Balance Sync Sheet ("Обновить баланс" — silent balance offset, zero fake transactions)
export function openSyncBalanceSheet(ctx) {
  const initState = ctx.getState();
  const initPeriodKey = ctx.getCurrentMonthKey();
  const initMetrics = computeMonthMetrics(initState, initPeriodKey);
  const currentBal = initMetrics.currentBalance;

  openSheet('Обновить баланс', `
    <form id="sync-balance-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="balance-diff-box">
        <span>Баланс в Onyx сейчас</span>
        <strong class="num">${formatMoney(currentBal)}</strong>
      </div>

      <div class="field">
        <label class="field-label">Реальная сумма на счёте сейчас</label>
        ${renderAmountField({ id: 'sync-new-balance', value: '', placeholder: '0', required: true })}
        <span style="font-size:12px; color:var(--text-muted); line-height:1.4;">
          Не создаёт лишних записей в доходах и расходах — просто задаёт актуальный баланс и пересчитывает лимит до ЗП.
        </span>
      </div>

      <div class="balance-diff-box" id="sync-preview-box">
        <span>Изменение</span>
        <strong class="num">Введите текущую сумму</strong>
      </div>

      <button class="btn btn-primary" type="submit">Обновить баланс</button>
    </form>
  `);

  const inputEl = document.getElementById('sync-new-balance');
  const previewBox = document.getElementById('sync-preview-box');

  function refreshPreview() {
    const raw = inputEl.value.trim();
    if (raw === '') {
      previewBox.className = 'balance-diff-box';
      previewBox.innerHTML = `<span>Изменение</span><strong class="num">Введите текущую сумму</strong>`;
      return;
    }
    const target = parseAmountValue(raw);
    if (Number.isNaN(target)) return;
    const latestBal = computeMonthMetrics(ctx.getState(), ctx.getCurrentMonthKey()).currentBalance;
    const diff = Math.round((target - latestBal) * 100) / 100;

    if (Math.abs(diff) < 0.01) {
      previewBox.className = 'balance-diff-box';
      previewBox.innerHTML = `<span>Статус</span><strong>Баланс уже совпадает</strong>`;
    } else if (diff < 0) {
      previewBox.className = 'balance-diff-box is-expense';
      previewBox.innerHTML = `<span>Корректировка баланса</span><strong class="num">−${formatMoney(Math.abs(diff))}</strong>`;
    } else {
      previewBox.className = 'balance-diff-box is-income';
      previewBox.innerHTML = `<span>Корректировка баланса</span><strong class="num">+${formatMoney(diff)}</strong>`;
    }
  }

  inputEl.addEventListener('input', refreshPreview);

  document.getElementById('sync-balance-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const target = parseAmountValue(inputEl.value);
    if (Number.isNaN(target)) return;

    const freshState = ctx.getState();
    const periodKey = ctx.getCurrentMonthKey();
    const plan = ensurePeriodPlan(freshState, periodKey);
    const freshMetrics = computeMonthMetrics(freshState, periodKey);
    const diff = Math.round((target - freshMetrics.currentBalance) * 100) / 100;

    if (Math.abs(diff) < 0.01 && plan.liveBalance) {
      closeSheet();
      showToast('Баланс уже актуален');
      return;
    }

    const netCashflow = freshMetrics.actualIncome - freshMetrics.actualSaved - freshMetrics.actualExpense;
    plan.liveBalance = true;
    plan.balanceOffset = Math.round((target - netCashflow) * 100) / 100;
    plan.lastManualSyncAt = new Date().toISOString();

    freshState.isDemo = false;
    closeSheet();
    showToast(`Баланс обновлён: ${formatMoney(target)}`);
    ctx.persistAndRender();
  });
}

// 2. Read-only Minimalist Transaction Details Sheet ("Операция")
const FULL_MONTHS_GEN = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
];

function formatFullDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  return `${d} ${FULL_MONTHS_GEN[m - 1]} ${y}`;
}

function formatSourceLabel(tx) {
  const cardSuffix = tx.cardLast4 ? ` · #${tx.cardLast4}` : '';
  if (tx.source === 'apple_pay') return `Apple Pay (авто)${cardSuffix}`;
  if (tx.source === 'belagroprombank_sms') return `Белагропромбанк${cardSuffix}`;
  if (tx.source === 'belarusbank_sms') return `Беларусбанк${cardSuffix}`;
  if (tx.isAdjustment) return 'Сверка баланса';
  return 'Вручную';
}

export function openTxDetailsSheet(ctx, tx) {
  const initState = ctx.getState();
  const cat = getCategoryById(initState, tx.categoryId);
  const goal = tx.goalId ? initState.goals.find((g) => g.id === tx.goalId) : null;

  const typeLabel = tx.type === 'income' ? 'Доход' : tx.type === 'saving' ? 'В копилку' : 'Расход';
  const prefix = tx.type === 'income' ? '+' : tx.type === 'saving' ? '' : '−';
  const noteText = tx.note?.trim() || '';
  let armedDelete = false;

  function buildHtml() {
    return `
      <div class="tx-detail-hero">
        <span class="tx-detail-badge">${typeLabel}</span>
        <div class="tx-detail-amount ${tx.type} num">
          ${prefix}${formatNumber(tx.amount)}<span class="unit">${CURRENCY}</span>
        </div>
      </div>

      <div class="tx-detail-list">
        ${noteText ? `
          <div class="tx-detail-row">
            <span class="tx-detail-key">Описание</span>
            <span class="tx-detail-val">${esc(noteText)}</span>
          </div>
        ` : ''}
        <div class="tx-detail-row">
          <span class="tx-detail-key">Категория</span>
          <span class="tx-detail-val">
            <span class="tx-detail-cat-bar" style="background:${esc(cat.color)}"></span>
            ${esc(cat.name)}
          </span>
        </div>
        ${goal ? `
          <div class="tx-detail-row">
            <span class="tx-detail-key">Цель</span>
            <span class="tx-detail-val">${esc(goal.name)}</span>
          </div>
        ` : ''}
        <div class="tx-detail-row">
          <span class="tx-detail-key">Дата</span>
          <span class="tx-detail-val num">${esc(formatFullDate(tx.date))}</span>
        </div>
        <div class="tx-detail-row">
          <span class="tx-detail-key">Источник</span>
          <span class="tx-detail-val">${esc(formatSourceLabel(tx))}</span>
        </div>
      </div>

      <button class="btn btn-danger" type="button" id="btn-detail-delete" style="margin-top:4px;">
        ${armedDelete ? 'Точно удалить операцию?' : 'Удалить операцию'}
      </button>
    `;
  }

  function bindEvents() {
    const delBtn = document.getElementById('btn-detail-delete');
    if (!delBtn) return;
    delBtn.addEventListener('click', () => {
      if (!armedDelete) {
        armedDelete = true;
        updateSheetContent('Операция', buildHtml());
        bindEvents();
        return;
      }
      const freshState = ctx.getState();
      const liveTx = freshState.transactions.find((x) => x.id === tx.id) || tx;
      if (liveTx.type === 'saving') {
        adjustSavingTarget(freshState, liveTx.goalId, -Number(liveTx.amount));
      }
      freshState.transactions = freshState.transactions.filter((x) => x.id !== tx.id);
      closeSheet();
      showToast('Операция удалена');
      ctx.persistAndRender();
    });
  }

  openSheet('Операция', buildHtml());
  bindEvents();
}

// 3. Add Transaction Sheet
export function openTxSheet(ctx, { type = 'expense', tx = null } = {}) {
  const state = ctx.getState();
  const sheetBody = getSheetBody();
  const isEdit = Boolean(tx);
  let activeType = tx ? tx.type : type;
  let selectedCatId = tx ? tx.categoryId : null;
  let selectedGoalId = tx ? (tx.goalId || '') : (state.goals[0]?.id || '');
  let draftAmount = tx ? tx.amount : '';
  let draftNote = tx?.note || '';
  const bounds = getPeriodBounds(ctx.getCurrentMonthKey(), state.settings.payday);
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
            ${state.goals.map((g) => `<option value="${esc(g.id)}" ${g.id === selectedGoalId ? 'selected' : ''}>${esc(g.name)} (${formatMoney(g.saved)})</option>`).join('')}
            <option value="" ${!selectedGoalId ? 'selected' : ''}>Общая копилка (без цели)</option>
          </select>
        </div>
      `
      : `
        <div class="field">
          <label class="field-label">Категория</label>
          <div class="cat-grid">
            ${cats.map((c) => `
              <button type="button" class="cat-tile ${c.id === selectedCatId ? 'active' : ''}" data-pick-cat="${esc(c.id)}">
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

        <div class="field">
          <label class="field-label">Заметка</label>
          <input class="input" id="tx-note" type="text" placeholder="Комментарий (необязательно)" value="${esc(draftNote)}" />
        </div>

        <div class="field">
          <label class="field-label">Дата</label>
          <input class="input" id="tx-date" type="date" value="${esc(draftDate)}" required />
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
        const goalEl = document.getElementById('tx-goal');
        if (goalEl) selectedGoalId = goalEl.value;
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
      const goalId = activeType === 'saving' && goalEl && goalEl.value ? goalEl.value : undefined;
      if (Number.isNaN(amount) || amount <= 0) return;

      const freshState = ctx.getState();
      if (isEdit) {
        const liveTx = freshState.transactions.find((x) => x.id === tx.id);
        if (liveTx) {
          if (liveTx.type === 'saving') {
            adjustSavingTarget(freshState, liveTx.goalId, -Number(liveTx.amount));
          }
          liveTx.type = activeType;
          liveTx.amount = amount;
          liveTx.categoryId = activeType === 'saving' ? 'saving' : selectedCatId;
          liveTx.goalId = goalId;
          liveTx.date = date;
          liveTx.note = note;
          if (liveTx.type === 'saving') {
            adjustSavingTarget(freshState, liveTx.goalId, amount);
          }
        }
        showToast('Сохранено');
      } else {
        freshState.transactions.push({
          id: uid('tx'),
          type: activeType,
          amount,
          categoryId: activeType === 'saving' ? 'saving' : selectedCatId,
          goalId,
          date,
          note,
          createdAt: new Date().toISOString()
        });
        if (activeType === 'saving') {
          adjustSavingTarget(freshState, goalId, amount);
        }
        freshState.isDemo = false;
        showToast(activeType === 'saving' ? 'Отложено в копилку' : 'Добавлено');
      }

      closeSheet();
      ctx.persistAndRender();
    });

    const delBtn = document.getElementById('btn-delete-tx');
    if (delBtn && isEdit) {
      delBtn.addEventListener('click', () => {
        const freshState = ctx.getState();
        const liveTx = freshState.transactions.find((x) => x.id === tx.id) || tx;
        if (liveTx.type === 'saving') {
          adjustSavingTarget(freshState, liveTx.goalId, -Number(liveTx.amount));
        }
        freshState.transactions = freshState.transactions.filter((x) => x.id !== tx.id);
        closeSheet();
        showToast('Удалено');
        ctx.persistAndRender();
      });
    }
  }

  openSheet(isEdit ? 'Изменить операцию' : 'Новая операция', buildFormHtml());
  bindFormEvents();
}

// 3. Settings Sheet
export function openSettingsSheet(ctx) {
  const sheetBody = getSheetBody();
  let armedWipe = false;

  function buildSettingsHtml() {
    const state = ctx.getState();
    const isDark = state.settings.theme !== 'light';
    const pd = normalizePayday(state.settings.payday);
    const synced = isSyncConfigured();
    return `
      <div class="field">
        <label class="field-label">Автоподтягивание (Беларусбанк SMS)</label>
        <button type="button" class="btn btn-secondary" id="btn-open-supabase" style="justify-content:space-between; padding:0 16px;">
          <span>Supabase и SMS</span>
          <span style="color:${synced ? 'var(--lime)' : 'var(--text-secondary)'}; font-size:13px;">${synced ? 'Подключено' : 'Настроить'}</span>
        </button>
      </div>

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
    document.getElementById('btn-open-supabase').addEventListener('click', () => {
      openSupabaseSheet(ctx);
    });

    document.getElementById('btn-open-payday').addEventListener('click', () => {
      openPaydaySheet(ctx);
    });

    sheetBody.querySelectorAll('[data-set-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ctx.getState().settings.theme = btn.dataset.setTheme;
        ctx.persistAndRender();
        updateSheetContent('Настройки', buildSettingsHtml());
        bindSettingsEvents();
      });
    });

    document.getElementById('btn-export-json').addEventListener('click', () => {
      exportStateJSON(ctx.getState());
      showToast('Резервная копия скачана');
    });

    document.getElementById('btn-import-json').addEventListener('click', () => {
      ctx.openImportDialog();
    });

    document.getElementById('btn-load-demo').addEventListener('click', () => {
      const demo = createDemoState();
      ctx.setState(demo);
      ctx.setCurrentMonthKey(getCurrentPeriodKey(new Date(), demo.settings.payday));
      closeSheet();
      showToast(`Загружен пример в ${CURRENCY}`);
      ctx.persistAndRender();
    });

    document.getElementById('btn-wipe-all').addEventListener('click', () => {
      if (!armedWipe) {
        armedWipe = true;
        updateSheetContent('Настройки', buildSettingsHtml());
        bindSettingsEvents();
        return;
      }
      const clean = createEmptyState();
      ctx.setState(clean);
      ctx.setCurrentMonthKey(getCurrentPeriodKey(new Date(), clean.settings.payday));
      closeSheet();
      showToast('Данные очищены');
      ctx.persistAndRender();
    });
  }

  openSheet('Настройки', buildSettingsHtml());
  bindSettingsEvents();
}

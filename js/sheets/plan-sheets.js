import { uid } from '../storage.js';
import {
  computeMonthMetrics,
  ensurePeriodPlan,
  formatMoney,
  formatMonthTitle,
  getCurrentPeriodKey,
  getPeriodBounds,
  normalizePayday
} from '../finance.js';
import { esc, getCategoryById, parseAmountValue } from '../utils.js';
import { renderAmountField } from '../ui/inputs.js';
import { closeSheet, getSheetBody, openSheet, showToast, updateSheetContent } from '../ui/sheet.js';

// 1. Dedicated UX-Canonical Savings Plan Sheet ("План копилки на месяц")
export function openSavingsPlanSheet(ctx) {
  const state = ctx.getState();
  const currentMonthKey = ctx.getCurrentMonthKey();
  const plan = ensurePeriodPlan(state, currentMonthKey);
  const metrics = computeMonthMetrics(state, currentMonthKey);
  const salaryBase = plan.plannedIncome > 0 ? plan.plannedIncome : metrics.incomeBase;
  const maxSlider = Math.max(2000, Math.round((salaryBase > 0 ? salaryBase * 0.6 : 2000) / 10) * 10);
  const initialSave = plan.savingsTarget || 0;
  const sheetBody = getSheetBody();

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
          <div class="impact-val num" id="sp-daily">${formatMoney(Math.max(0, (salaryBase - initialSave - metrics.totalFixedBills) / metrics.totalDays))}/день</div>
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

    // Exact live daily allowance preview from currentBalance (or planned income if balance is 0)
    const liveMetrics = computeMonthMetrics(ctx.getState(), ctx.getCurrentMonthKey());
    const remSave = Math.max(0, save - liveMetrics.actualSaved);
    const baseBal = liveMetrics.currentBalance > 0 ? liveMetrics.currentBalance : inc;
    const freeNow = Math.max(0, baseBal - remSave - liveMetrics.unpaidFixedBills);
    const denom = liveMetrics.mode === 'current' ? Math.max(1, liveMetrics.daysRemaining) : liveMetrics.totalDays;
    dailyEl.textContent = `${formatMoney(freeNow / denom)}/день`;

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
    const freshState = ctx.getState();
    const freshPlan = ensurePeriodPlan(freshState, ctx.getCurrentMonthKey());
    if (inc > 0) freshPlan.plannedIncome = inc;
    freshPlan.savingsTarget = save;
    freshState.isDemo = false;
    closeSheet();
    showToast(`План копилки: ${formatMoney(save)}/мес`);
    ctx.persistAndRender();
  });
}

// 2. Stable Already-Saved Stash Sheet ("Уже отложено в копилку")
export function openStashSheet(ctx) {
  const sheetBody = getSheetBody();
  let mode = 'add'; // 'add' | 'set'

  function buildHtml() {
    const metrics = computeMonthMetrics(ctx.getState(), ctx.getCurrentMonthKey());
    const breakdownHtml = metrics.goalsSavedTotal > 0
      ? `<span style="font-size:12px; color:var(--text-secondary);">В целях: <strong class="num">${formatMoney(metrics.goalsSavedTotal)}</strong> · Без цели: <strong class="num">${formatMoney(metrics.unallocatedStash)}</strong></span>`
      : '';

    return `
      <div class="segmented" style="grid-template-columns:1fr 1fr;">
        <button type="button" class="seg-btn ${mode === 'add' ? 'active' : ''}" data-stash-mode="add">Добавить сумму</button>
        <button type="button" class="seg-btn ${mode === 'set' ? 'active' : ''}" data-stash-mode="set">Указать всего</button>
      </div>

      <form id="stash-form" style="display:flex; flex-direction:column; gap:14px;">
        <div class="balance-diff-box" style="flex-direction:column; align-items:stretch; gap:4px;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span>Сейчас всего в копилке</span>
            <strong class="num">${formatMoney(metrics.totalSavingsStash)}</strong>
          </div>
          ${breakdownHtml}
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
            Не списывается из бюджета текущего периода — учитывает деньги, которые уже лежат в копилке сверх целей.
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

      const freshState = ctx.getState();
      const freshMetrics = computeMonthMetrics(freshState, ctx.getCurrentMonthKey());
      if (mode === 'add') {
        if (val <= 0) return;
        freshState.stashSaved = Math.round(((Number(freshState.stashSaved) || 0) + val) * 100) / 100;
        showToast(`В копилку добавлено ${formatMoney(val)}`);
      } else {
        if (val < freshMetrics.goalsSavedTotal) {
          showToast(`В целях уже ${formatMoney(freshMetrics.goalsSavedTotal)} — измените суммы целей в «Плане»`);
          return;
        }
        freshState.stashSaved = Math.round((val - freshMetrics.goalsSavedTotal) * 100) / 100;
        showToast(`Копилка обновлена: ${formatMoney(val)}`);
      }
      freshState.isDemo = false;
      closeSheet();
      ctx.persistAndRender();
    });
  }

  openSheet('Уже отложено', buildHtml());
  bindEvents();
}

// 3. Monthly Income & Savings Target
export function openMonthCoreSheet(ctx) {
  const state = ctx.getState();
  const currentMonthKey = ctx.getCurrentMonthKey();
  const plan = ensurePeriodPlan(state, currentMonthKey);
  const sheetBody = getSheetBody();

  openSheet(formatMonthTitle(currentMonthKey, state.settings.payday), `
    <form id="core-plan-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Плановый доход за период</label>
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
    const freshState = ctx.getState();
    const freshPlan = ensurePeriodPlan(freshState, ctx.getCurrentMonthKey());
    freshPlan.plannedIncome = Math.max(0, parseAmountValue(document.getElementById('plan-income').value) || 0);
    freshPlan.savingsTarget = Math.max(0, parseAmountValue(document.getElementById('plan-savings').value) || 0);
    freshState.isDemo = false;
    closeSheet();
    showToast('План обновлён');
    ctx.persistAndRender();
  });
}

// 4. Fixed Bill Sheet
export function openBillSheet(ctx, bill = null) {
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

    const freshState = ctx.getState();
    const freshPlan = ensurePeriodPlan(freshState, ctx.getCurrentMonthKey());
    if (isEdit) {
      const liveBill = freshPlan.fixedBills.find((b) => b.id === bill.id);
      if (liveBill) {
        liveBill.name = name;
        liveBill.amount = amount;
        liveBill.day = day;
      }
      showToast('Обновлено');
    } else {
      freshPlan.fixedBills.push({ id: uid('bill'), name, amount, day, paid: false });
      showToast('Платёж добавлен');
    }
    freshState.isDemo = false;
    closeSheet();
    ctx.persistAndRender();
  });

  const delBtn = document.getElementById('btn-del-bill');
  if (delBtn && isEdit) {
    delBtn.addEventListener('click', () => {
      const freshState = ctx.getState();
      const freshPlan = ensurePeriodPlan(freshState, ctx.getCurrentMonthKey());
      freshPlan.fixedBills = freshPlan.fixedBills.filter((b) => b.id !== bill.id);
      closeSheet();
      showToast('Удалено');
      ctx.persistAndRender();
    });
  }
}

// 5. Category Limit Sheet
export function openCategoryLimitSheet(ctx, catId) {
  const initState = ctx.getState();
  const cat = getCategoryById(initState, catId);
  const initPlan = ensurePeriodPlan(initState, ctx.getCurrentMonthKey());
  const currentLimit = initPlan.categoryLimits[catId] || '';

  openSheet(`Лимит — ${cat.name}`, `
    <form id="cat-limit-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">Лимит на период</label>
        ${renderAmountField({ id: 'cat-limit-val', value: currentLimit, placeholder: '0' })}
        <span style="font-size:12px; color:var(--text-muted);">Оставьте пустым, чтобы убрать лимит.</span>
      </div>
      <button class="btn btn-primary" type="submit">Сохранить</button>
    </form>
  `);

  document.getElementById('cat-limit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = Math.max(0, parseAmountValue(document.getElementById('cat-limit-val').value) || 0);
    const freshState = ctx.getState();
    const freshPlan = ensurePeriodPlan(freshState, ctx.getCurrentMonthKey());
    freshPlan.categoryLimits[catId] = val;
    closeSheet();
    showToast('Лимит сохранён');
    ctx.persistAndRender();
  });
}

// 6. Savings Goal Sheet
export function openGoalSheet(ctx, goal = null) {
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

    const freshState = ctx.getState();
    if (isEdit) {
      const liveGoal = freshState.goals.find((g) => g.id === goal.id);
      if (liveGoal) {
        liveGoal.name = name;
        liveGoal.target = target;
        liveGoal.saved = saved;
      }
      showToast('Обновлено');
    } else {
      freshState.goals.push({ id: uid('goal'), name, target, saved });
      showToast('Цель создана');
    }
    freshState.isDemo = false;
    closeSheet();
    ctx.persistAndRender();
  });

  const delBtn = document.getElementById('btn-del-goal');
  if (delBtn && isEdit) {
    delBtn.addEventListener('click', () => {
      const freshState = ctx.getState();
      const liveGoal = freshState.goals.find((g) => g.id === goal.id) || goal;
      const preserved = Math.max(0, Number(liveGoal.saved) || 0);
      if (preserved > 0) {
        freshState.stashSaved = Math.round(((Number(freshState.stashSaved) || 0) + preserved) * 100) / 100;
      }
      freshState.goals = freshState.goals.filter((g) => g.id !== goal.id);
      closeSheet();
      showToast(preserved > 0 ? 'Цель удалена, накопления перенесены в копилку' : 'Удалено');
      ctx.persistAndRender();
    });
  }
}

// 7. Payday Selector Sheet ("День зарплаты")
export function openPaydaySheet(ctx) {
  const initState = ctx.getState();
  const sheetBody = getSheetBody();
  const currentPd = normalizePayday(initState.settings.payday);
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
        <span style="font-size:12px; color:var(--text-muted); line-height:1.4;">Если ЗП выпадает на субботу или воскресенье, дата автоматически переносится на пятницу.</span>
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
    const shiftNote = b.nextShiftedFromWeekend ? ' · след. ЗП в пт' : '';
    preview.innerHTML = `<span>Период (${b.totalDays} дн.)</span><strong class="num">${esc(b.label)}${shiftNote}</strong>`;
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
    const freshState = ctx.getState();
    const now = new Date();
    const prevKey = getCurrentPeriodKey(now, freshState.settings.payday);
    const prevPlan = freshState.months[prevKey];
    const wasLive = Boolean(prevPlan?.liveBalance);
    const prevBalance = computeMonthMetrics(freshState, prevKey, now).currentBalance;

    freshState.settings.payday = pd;
    const newPeriodKey = getCurrentPeriodKey(now, pd);
    ctx.setCurrentMonthKey(newPeriodKey);

    if (wasLive) {
      const newPlan = ensurePeriodPlan(freshState, newPeriodKey, now);
      const newMetrics = computeMonthMetrics(freshState, newPeriodKey, now);
      const newNetCashflow = newMetrics.actualIncome - newMetrics.actualSaved - newMetrics.actualExpense;
      newPlan.liveBalance = true;
      newPlan.balanceOffset = Math.round((prevBalance - newNetCashflow) * 100) / 100;
    }

    closeSheet();
    showToast(pd === 1 ? 'Расчёт по календарному месяцу' : `Цикл от ЗП: с ${pd}-го числа`);
    ctx.persistAndRender();
  });
}

// 8. Quick 15-Second Setup Sheet (when starting from scratch)
export function openQuickSetupSheet(ctx) {
  const initState = ctx.getState();
  const sheetBody = getSheetBody();
  const pdCurrent = normalizePayday(initState.settings.payday);

  openSheet('Быстрая настройка', `
    <form id="quick-setup-form" style="display:flex; flex-direction:column; gap:14px;">
      <div class="field">
        <label class="field-label">1. Сколько денег сейчас на карте / на руках</label>
        ${renderAmountField({ id: 'qs-balance', value: '', placeholder: '0', required: true })}
      </div>

      <div class="field">
        <label class="field-label">2. Какого числа приходит зарплата</label>
        <div class="chip-row" style="flex-wrap:wrap; margin-bottom:6px;">
          <button type="button" class="chip ${pdCurrent === 1 ? 'active' : ''}" data-qs-pd="1">1-е</button>
          <button type="button" class="chip ${pdCurrent === 5 ? 'active' : ''}" data-qs-pd="5">5-е</button>
          <button type="button" class="chip ${pdCurrent === 10 ? 'active' : ''}" data-qs-pd="10">10-е</button>
          <button type="button" class="chip ${pdCurrent === 15 ? 'active' : ''}" data-qs-pd="15">15-е</button>
          <button type="button" class="chip ${pdCurrent === 20 ? 'active' : ''}" data-qs-pd="20">20-е</button>
          <button type="button" class="chip ${pdCurrent === 25 ? 'active' : ''}" data-qs-pd="25">25-е</button>
        </div>
        <input class="input num" id="qs-payday" type="text" inputmode="numeric" value="${pdCurrent}" required />
        <span style="font-size:12px; color:var(--text-muted);">Если выпадает на выходной, автоматически переносится на пятницу.</span>
      </div>

      <div class="field">
        <label class="field-label">3. Сколько хотите отложить до следующей ЗП</label>
        ${renderAmountField({ id: 'qs-save', value: '', placeholder: '0', compact: true })}
      </div>

      <button class="btn btn-primary" type="submit">Готово</button>
    </form>
  `);

  const pdInput = document.getElementById('qs-payday');

  sheetBody.querySelectorAll('[data-qs-pd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pdInput.value = btn.dataset.qsPd;
      sheetBody.querySelectorAll('[data-qs-pd]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  pdInput.addEventListener('input', () => {
    pdInput.value = pdInput.value.replace(/[^0-9]/g, '').slice(0, 2);
    const val = normalizePayday(pdInput.value);
    sheetBody.querySelectorAll('[data-qs-pd]').forEach((b) => b.classList.toggle('active', Number(b.dataset.qsPd) === val));
  });

  document.getElementById('quick-setup-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const bal = parseAmountValue(document.getElementById('qs-balance').value);
    const pd = normalizePayday(pdInput.value);
    const save = Math.max(0, parseAmountValue(document.getElementById('qs-save').value) || 0);
    if (Number.isNaN(bal) || bal < 0) return;

    const freshState = ctx.getState();
    freshState.settings.payday = pd;
    const newPeriodKey = getCurrentPeriodKey(new Date(), pd);
    ctx.setCurrentMonthKey(newPeriodKey);
    const plan = ensurePeriodPlan(freshState, newPeriodKey);
    const metrics = computeMonthMetrics(freshState, newPeriodKey);
    const netCashflow = metrics.actualIncome - metrics.actualSaved - metrics.actualExpense;
    plan.liveBalance = true;
    plan.balanceOffset = Math.round((bal - netCashflow) * 100) / 100;
    plan.lastManualSyncAt = new Date().toISOString();
    plan.savingsTarget = save;
    freshState.isDemo = false;

    closeSheet();
    showToast('Готово! Дневной лимит рассчитан');
    ctx.persistAndRender();
  });
}

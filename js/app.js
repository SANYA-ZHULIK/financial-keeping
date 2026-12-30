import {
  createEmptyState,
  loadState,
  parseImportedJSON,
  saveState
} from './storage.js';
import {
  build503020Limits,
  computeMonthMetrics,
  ensurePeriodPlan,
  formatMonthTitle,
  getCurrentPeriodKey,
  shiftMonthKey
} from './finance.js';
import { initNoZoomGuards, initPortraitLock, initSwipeRefresh } from './ui/gestures.js';
import { closeSheet, initSheetController, showToast } from './ui/sheet.js';
import { dismissAppSplash } from './ui/splash.js';
import { renderOverviewTab } from './views/overview.js';
import { renderPlanTab } from './views/plan.js';
import { renderAnalyticsTab } from './views/analytics.js';
import { renderTransactionsList, renderTransactionsTab } from './views/transactions.js';
import {
  openBillSheet,
  openCategoryLimitSheet,
  openGoalSheet,
  openMonthCoreSheet,
  openPaydaySheet,
  openQuickSetupSheet,
  openSavingsPlanSheet,
  openStashSheet
} from './sheets/plan-sheets.js';
import {
  openSettingsSheet,
  openSyncBalanceSheet,
  openTxDetailsSheet,
  openTxSheet
} from './sheets/transaction-sheets.js';
import {
  applyPendingSmsToState,
  isSyncConfigured,
  loadSyncConfig,
  pushStateToSupabase,
  syncWithSupabase
} from './sync.js';

let state = loadState();
let activeTab = 'overview';
let currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);

let txFilterType = 'all';
let txFilterCategory = 'all';
let txSearchQuery = '';
let analyticsMode = 'month';
let analyticsTrendScope = 'days';

const mainEl = document.getElementById('app-main');
const pageTitleEl = document.getElementById('page-title');
const monthNavEl = document.getElementById('month-nav');
const monthLabelEl = document.getElementById('btn-month-label');
const importFileInput = document.getElementById('import-file-input');

const TAB_TITLES = {
  overview: '',
  plan: 'План',
  analytics: 'Анализ',
  transactions: 'История'
};

function applyTheme() {
  const theme = state.settings.theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.getElementById('meta-theme-color');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#F5F5F7' : '#0A0A0C');
}

let pushDebounceTimer = null;
let isSyncRunning = false;
let pendingPushAfterSync = false;
let stateRevision = 0;
let lastAutoSyncMs = 0;

function pluralizeOps(n) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} операция`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} операции`;
  return `${n} операций`;
}

function flushPendingPush() {
  if (!pushDebounceTimer && !pendingPushAfterSync) return;
  if (pushDebounceTimer) {
    clearTimeout(pushDebounceTimer);
    pushDebounceTimer = null;
  }
  pendingPushAfterSync = false;
  if (!isSyncConfigured() || state.isDemo) return;
  pushStateToSupabase(state, loadSyncConfig(), globalThis.fetch, { keepalive: true }).catch(() => {});
}

function scheduleCloudPush() {
  if (!isSyncConfigured() || state.isDemo) return;
  clearTimeout(pushDebounceTimer);
  pushDebounceTimer = setTimeout(() => {
    pushDebounceTimer = null;
    if (isSyncRunning) {
      pendingPushAfterSync = true;
      return;
    }
    pushStateToSupabase(state).catch(() => {});
  }, 500);
}

async function runSync({ silent = true, forceToast = false, suppressToast = false } = {}) {
  if (isSyncRunning || !isSyncConfigured()) return;
  if (pushDebounceTimer) {
    clearTimeout(pushDebounceTimer);
    pushDebounceTimer = null;
  }
  isSyncRunning = true;
  lastAutoSyncMs = Date.now();

  let revAtMerge = stateRevision;
  const paydayBefore = state.settings.payday;
  try {
    const res = await syncWithSupabase(state, loadSyncConfig(), globalThis.fetch, {
      getLatestLocalState: () => {
        revAtMerge = stateRevision;
        return state;
      }
    });
    if (!res.skipped) {
      if (stateRevision !== revAtMerge) {
        // User edited local state while finflow_push was in flight — preserve local edits and re-apply only pulled SMS
        if (Array.isArray(res.pendingSms) && res.pendingSms.length > 0) {
          applyPendingSmsToState(state, res.pendingSms);
          saveState(state);
          render(false);
        }
        pendingPushAfterSync = true;
      } else if (res.pulledFromCloud || res.importedCount > 0 || res.enrichedCount > 0 || res.balanceSynced) {
        state = res.state;
        if (state.settings.payday !== paydayBefore) {
          currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);
        }
        saveState(state);
        render(false);
      }
      if (!suppressToast) {
        if (res.importedCount > 0) {
          showToast(`Банк: +${pluralizeOps(res.importedCount)}`);
        } else if (forceToast) {
          showToast('Синхронизировано');
        }
      }
    }
  } catch (err) {
    if (!silent && !suppressToast) showToast(err.message || 'Ошибка синхронизации');
  } finally {
    isSyncRunning = false;
    if (pendingPushAfterSync) {
      pendingPushAfterSync = false;
      scheduleCloudPush();
    }
  }
}

function persistAndRender() {
  stateRevision += 1;
  state.updatedAt = new Date().toISOString();
  saveState(state);
  render(false);
  scheduleCloudPush();
}

const appCtx = {
  getState: () => state,
  setState: (next) => { state = next; },
  getCurrentMonthKey: () => currentMonthKey,
  setCurrentMonthKey: (key) => { currentMonthKey = key; },
  persistAndRender,
  runSync,
  openImportDialog: () => importFileInput.click()
};

function render(animate = false) {
  applyTheme();
  ensurePeriodPlan(state, currentMonthKey);

  const tabTitle = TAB_TITLES[activeTab] || '';
  if (tabTitle) {
    pageTitleEl.hidden = false;
    pageTitleEl.textContent = tabTitle;
    monthNavEl.classList.remove('is-primary');
  } else {
    pageTitleEl.hidden = true;
    pageTitleEl.textContent = '';
    monthNavEl.classList.add('is-primary');
  }

  monthLabelEl.textContent = formatMonthTitle(currentMonthKey, state.settings.payday);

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
    mainEl.innerHTML = renderOverviewTab(state, metrics);
  } else if (activeTab === 'plan') {
    mainEl.innerHTML = renderPlanTab(state, metrics);
  } else if (activeTab === 'analytics') {
    mainEl.innerHTML = renderAnalyticsTab(metrics, analyticsMode, analyticsTrendScope);
    const cfScroll = mainEl.querySelector('[data-cf-scroll]');
    const activeAxis = cfScroll?.querySelector('.cf-axis-btn.is-active');
    if (cfScroll && activeAxis) {
      const targetLeft = activeAxis.offsetLeft - cfScroll.clientWidth / 2;
      cfScroll.scrollLeft = Math.max(0, targetLeft);
    }
  } else if (activeTab === 'transactions') {
    mainEl.innerHTML = renderTransactionsTab(state, metrics, {
      filterType: txFilterType,
      filterCategory: txFilterCategory,
      searchQuery: txSearchQuery
    });
  }
}

function updateTransactionsListOnly() {
  const listContainer = document.getElementById('tx-list-container');
  if (!listContainer) return;
  const metrics = computeMonthMetrics(state, currentMonthKey);
  listContainer.innerHTML = renderTransactionsList(state, metrics, {
    filterType: txFilterType,
    filterCategory: txFilterCategory,
    searchQuery: txSearchQuery
  });
}

function handleAction(target) {
  const action = target.dataset.action;

  if (action === 'sync-balance') {
    openSyncBalanceSheet(appCtx);
  } else if (action === 'open-quick-setup') {
    openQuickSetupSheet(appCtx);
  } else if (action === 'edit-payday') {
    openPaydaySheet(appCtx);
  } else if (action === 'open-savings-plan') {
    openSavingsPlanSheet(appCtx);
  } else if (action === 'edit-stash') {
    openStashSheet(appCtx);
  } else if (action === 'quick-tx') {
    openTxSheet(appCtx, { type: target.dataset.type || 'expense' });
  } else if (action === 'goto-tab') {
    activeTab = target.dataset.tab;
    render(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
  } else if (action === 'goto-category-history') {
    const catId = target.dataset.catId || 'all';
    activeTab = 'transactions';
    txFilterType = 'expense';
    txFilterCategory = (catId && catId !== '_rest') ? catId : 'all';
    txSearchQuery = '';
    render(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
    const activeChip = mainEl.querySelector('.chip-row .chip.active');
    if (activeChip && typeof activeChip.scrollIntoView === 'function') {
      activeChip.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'center' });
    }
  } else if (action === 'start-clean') {
    state = createEmptyState();
    currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);
    activeTab = 'overview';
    persistAndRender();
    openQuickSetupSheet(appCtx);
  } else if (action === 'edit-tx') {
    const tx = state.transactions.find((t) => t.id === target.dataset.id);
    if (tx) openTxDetailsSheet(appCtx, tx);
  } else if (action === 'toggle-bill') {
    const plan = ensurePeriodPlan(state, currentMonthKey);
    const bill = plan.fixedBills.find((b) => b.id === target.dataset.id);
    if (bill) {
      bill.paid = !bill.paid;
      showToast(bill.paid ? `Оплачено: ${bill.name}` : `Снята отметка: ${bill.name}`);
      persistAndRender();
    }
  } else if (action === 'add-bill') {
    openBillSheet(appCtx);
  } else if (action === 'edit-bill') {
    const plan = ensurePeriodPlan(state, currentMonthKey);
    const bill = plan.fixedBills.find((b) => b.id === target.dataset.id);
    if (bill) openBillSheet(appCtx, bill);
  } else if (action === 'edit-month-core') {
    openMonthCoreSheet(appCtx);
  } else if (action === 'edit-cat-limit') {
    openCategoryLimitSheet(appCtx, target.dataset.id);
  } else if (action === 'apply-preset') {
    const plan = ensurePeriodPlan(state, currentMonthKey);
    if (!plan.plannedIncome || plan.plannedIncome <= 0) {
      showToast('Сначала укажите доход');
      openSavingsPlanSheet(appCtx);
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
    openGoalSheet(appCtx);
  } else if (action === 'edit-goal') {
    const g = state.goals.find((x) => x.id === target.dataset.id);
    if (g) openGoalSheet(appCtx, g);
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
  } else if (action === 'analytics-trend-scope') {
    analyticsTrendScope = target.dataset.val;
    render(false);
  } else if (action === 'cf-toggle-expand') {
    const wrap = target.closest('[data-cf-breakdown]');
    if (wrap) {
      const expanded = wrap.classList.toggle('is-expanded');
      target.setAttribute('aria-expanded', String(expanded));
      const labelEl = target.querySelector('.cf-expand-label');
      if (labelEl) {
        labelEl.textContent = expanded
          ? 'Свернуть'
          : `Показать все (${target.dataset.total || ''})`;
      }
    }
  }
}

// =========================================================================
// GLOBAL EVENTS
// =========================================================================
initSheetController();

document.getElementById('btn-prev-month').addEventListener('click', () => {
  currentMonthKey = shiftMonthKey(currentMonthKey, -1);
  render(true);
});

document.getElementById('btn-next-month').addEventListener('click', () => {
  currentMonthKey = shiftMonthKey(currentMonthKey, 1);
  render(true);
});

document.getElementById('btn-month-label').addEventListener('click', () => {
  currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);
  render(true);
});

document.getElementById('btn-open-settings').addEventListener('click', () => openSettingsSheet(appCtx));

document.querySelectorAll('.dock-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.tab === activeTab) return;
    activeTab = btn.dataset.tab;
    render(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
});

importFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      state = parseImportedJSON(String(reader.result));
      currentMonthKey = getCurrentPeriodKey(new Date(), state.settings.payday);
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

function activateChartItem(el) {
  const ringChart = el.closest('[data-ring-chart]');
  if (ringChart && el.dataset.ringIdx !== undefined) {
    const idx = el.dataset.ringIdx;
    ringChart.querySelectorAll('[data-ring-idx]').forEach((item) => {
      item.classList.toggle('is-active', item.dataset.ringIdx === idx);
    });
    const pctEl = ringChart.querySelector('[data-ring-readout="pct"]');
    const nameEl = ringChart.querySelector('[data-ring-readout="name"]');
    const amtEl = ringChart.querySelector('[data-ring-readout="amount"]');
    const linkEl = ringChart.querySelector('[data-ring-link]');
    if (pctEl) pctEl.textContent = el.dataset.ringPct || '';
    if (nameEl) nameEl.textContent = el.dataset.ringName || '';
    if (amtEl) amtEl.textContent = el.dataset.ringAmount || '';
    if (linkEl && el.dataset.ringCatId) {
      linkEl.dataset.catId = el.dataset.ringCatId;
      linkEl.setAttribute('aria-label', `Открыть операции категории ${el.dataset.ringName || ''}`);
    }
    return true;
  }

  const cfChart = el.closest('[data-cf-chart]');
  if (cfChart && el.dataset.cfIdx !== undefined) {
    const idx = el.dataset.cfIdx;
    cfChart.querySelectorAll('[data-cf-idx]').forEach((item) => {
      item.classList.toggle('is-active', item.dataset.cfIdx === idx);
    });
    cfChart.querySelectorAll('[data-cf-pane]').forEach((pane) => {
      pane.classList.toggle('is-active', pane.dataset.cfPane === idx);
    });
    return true;
  }

  const chartWrap = el.closest('[data-interactive-chart]');
  if (chartWrap && el.dataset.chartIdx !== undefined) {
    const idx = el.dataset.chartIdx;
    chartWrap.querySelectorAll('[data-chart-idx]').forEach((item) => {
      item.classList.toggle('is-active', item.dataset.chartIdx === idx);
    });
    chartWrap.querySelectorAll('[data-chart-axis]').forEach((lbl) => {
      lbl.classList.toggle('active', lbl.dataset.chartAxis === idx);
    });
    const labelEl = chartWrap.querySelector('[data-chart-readout="label"]');
    const valEl = chartWrap.querySelector('[data-chart-readout="value"]');
    if (labelEl) labelEl.textContent = el.dataset.chartLabel || '';
    if (valEl) valEl.textContent = el.dataset.chartValue || '';
    return true;
  }

  return false;
}

mainEl.addEventListener('click', (e) => {
  const chartTarget = e.target.closest('[data-ring-idx], [data-cf-idx], [data-chart-idx]');
  if (chartTarget && activateChartItem(chartTarget)) return;

  const target = e.target.closest('[data-action]');
  if (!target) return;
  handleAction(target);
});

mainEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const chartTarget = e.target.closest('[data-ring-idx], [data-cf-idx], [data-chart-idx]');
  if (chartTarget) {
    e.preventDefault();
    activateChartItem(chartTarget);
    return;
  }
  const target = e.target.closest('[role="button"][data-action]');
  if (!target) return;
  e.preventDefault();
  handleAction(target);
});

mainEl.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'tx-search-input') {
    txSearchQuery = e.target.value;
    updateTransactionsListOnly();
  }
});

if ('serviceWorker' in navigator) {
  let reloadedForSw = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadedForSw) return;
    reloadedForSw = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.update().catch(() => {});
    }).catch(() => {});
  });
}

async function refreshApp() {
  // 1) Check Service Worker for a newer deployed build (triggers controllerchange -> reload if found)
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
        if (reg.waiting) {
          window.location.reload();
          return;
        }
      }
    } catch {
      // ignore offline SW update failures
    }
  }

  // 2) Pull fresh Supabase bank SMS / cloud state silently (no toast on refresh)
  if (isSyncConfigured()) {
    await runSync({ silent: true, forceToast: false, suppressToast: true });
    render(false);
    return;
  }

  // 3) Re-render fresh metrics silently (no toast notification)
  render(true);
}

initNoZoomGuards();
initPortraitLock();
initSwipeRefresh({ onRefresh: refreshApp });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushPendingPush();
  } else if (document.visibilityState === 'visible' && isSyncConfigured() && Date.now() - lastAutoSyncMs > 5000) {
    runSync({ silent: true });
  }
});
window.addEventListener('pagehide', flushPendingPush);

render(false);
dismissAppSplash();
if (isSyncConfigured()) {
  runSync({ silent: true });
}

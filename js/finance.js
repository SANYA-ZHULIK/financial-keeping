import { CURRENCY, ensureMonthPlan, formatDateISO, getMonthKey } from './storage.js';
import { sanitizeColor } from './utils.js';

const MONTH_NAMES = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'
];

const MONTH_GEN_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

const MONTH_PREPOSITIONAL = [
  'январе', 'феврале', 'марте', 'апреле', 'мае', 'июне',
  'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'
];

const MS_PER_DAY = 86400000;

function daysInYearMonth(year, month1to12) {
  return new Date(year, month1to12, 0).getDate();
}

function makeLocalDate(year, month1to12, day) {
  return new Date(year, month1to12 - 1, day);
}

function diffDaysInclusive(startDate, endDate) {
  const s = Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const e = Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  return Math.round((e - s) / MS_PER_DAY) + 1;
}

function diffDays(fromDate, toDate) {
  const s = Date.UTC(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const e = Date.UTC(toDate.getFullYear(), toDate.getMonth(), toDate.getDate());
  return Math.round((e - s) / MS_PER_DAY);
}

export function normalizePayday(payday) {
  const n = parseInt(payday, 10);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(31, n));
}

/**
 * Computes chronological sort weight of a fixed bill's day-of-month inside a payday cycle.
 * Example: for payday = 15 (Dec 15 -> Jan 14), day 20 comes before day 5.
 */
export function billCycleOrder(day, payday = 1) {
  const pd = normalizePayday(payday);
  const d = Math.max(1, Math.min(31, parseInt(day, 10) || 1));
  if (pd === 1) return d;
  return d >= pd ? d - pd : 31 + d;
}

/**
 * Resolves the actual payday date for a given (year, month1to12).
 * If payday > 1 and falls on Saturday (6) or Sunday (0), shifts back to Friday.
 */
export function resolvePaydayDate(year, month1to12, payday = 1) {
  const pd = normalizePayday(payday);
  const clampedDay = Math.min(pd, daysInYearMonth(year, month1to12));
  const date = makeLocalDate(year, month1to12, clampedDay);
  let shiftedFromWeekend = false;

  if (pd > 1) {
    const dow = date.getDay();
    if (dow === 6) {
      date.setDate(date.getDate() - 1); // Saturday -> Friday
      shiftedFromWeekend = true;
    } else if (dow === 0) {
      date.setDate(date.getDate() - 2); // Sunday -> Friday
      shiftedFromWeekend = true;
    }
  }

  return { date, shiftedFromWeekend };
}

/**
 * Returns the period start/end dates & labels for a given periodKey ('YYYY-MM') and payday (1..31).
 * When payday === 1, period is the calendar month.
 * When payday > 1, weekend paydays (Sat/Sun) automatically shift back to Friday with zero gaps/overlaps.
 */
export function getPeriodBounds(periodKey, payday = 1) {
  const pd = normalizePayday(payday);
  const [y, m] = periodKey.split('-').map(Number);

  const startInfo = resolvePaydayDate(y, m, pd);
  const startDate = startInfo.date;

  const nextMonthDate = new Date(y, m, 1); // m is 1-based, so (y, m, 1) is 1st of next month
  const nextY = nextMonthDate.getFullYear();
  const nextM = nextMonthDate.getMonth() + 1;
  const nextInfo = resolvePaydayDate(nextY, nextM, pd);
  const nextStartDate = nextInfo.date;

  const endDate = new Date(nextStartDate.getFullYear(), nextStartDate.getMonth(), nextStartDate.getDate() - 1);

  const startISO = formatDateISO(startDate);
  const endISO = formatDateISO(endDate);
  const nextPaydayISO = formatDateISO(nextStartDate);
  const totalDays = diffDaysInclusive(startDate, endDate);

  const label = pd === 1
    ? `${MONTH_NAMES[m - 1]} ${y}`
    : `${startDate.getDate()} ${MONTH_GEN_SHORT[startDate.getMonth()]} — ${endDate.getDate()} ${MONTH_GEN_SHORT[endDate.getMonth()]}`;

  const shortLabel = pd === 1
    ? MONTH_NAMES[m - 1]
    : `${startDate.getDate()} ${MONTH_GEN_SHORT[startDate.getMonth()]} — ${endDate.getDate()} ${MONTH_GEN_SHORT[endDate.getMonth()]}`;

  const nextPaydayLabel = `${nextStartDate.getDate()} ${MONTH_GEN_SHORT[nextStartDate.getMonth()]}`;

  return {
    periodKey,
    payday: pd,
    startDate,
    endDate,
    nextStartDate,
    startISO,
    endISO,
    nextPaydayISO,
    nextPaydayLabel,
    startShiftedFromWeekend: startInfo.shiftedFromWeekend,
    nextShiftedFromWeekend: nextInfo.shiftedFromWeekend,
    totalDays,
    label,
    shortLabel
  };
}

/**
 * Finds the active periodKey containing `date` given `payday` (accounting for Friday weekend shifts).
 */
export function getCurrentPeriodKey(date = new Date(), payday = 1) {
  const pd = normalizePayday(payday);
  if (pd === 1) return getMonthKey(date);

  const targetISO = formatDateISO(date);
  const baseKey = getMonthKey(date);
  const candidates = [
    shiftMonthKey(baseKey, 1),
    baseKey,
    shiftMonthKey(baseKey, -1)
  ];

  for (const key of candidates) {
    const b = getPeriodBounds(key, pd);
    if (targetISO >= b.startISO && targetISO <= b.endISO) {
      return key;
    }
  }
  return baseKey;
}

export function formatMonthTitle(periodKey, payday = 1) {
  return getPeriodBounds(periodKey, payday).label;
}

export function formatMonthNameOnly(periodKey, payday = 1) {
  return getPeriodBounds(periodKey, payday).shortLabel;
}

export function formatMonthPrep(periodKey, payday = 1) {
  if (normalizePayday(payday) > 1) return 'этом периоде';
  const [, m] = periodKey.split('-').map(Number);
  return MONTH_PREPOSITIONAL[m - 1];
}

export function shiftMonthKey(periodKey, delta) {
  const [y, m] = periodKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return getMonthKey(d);
}

export function formatNumber(amount) {
  const num = Number(amount) || 0;
  const rounded = Math.round(num * 100) / 100;
  const hasCents = Math.abs(rounded % 1) > 0.001;
  const absFormatted = Math.abs(rounded).toLocaleString('ru-RU', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0
  });
  return rounded < 0 ? `−${absFormatted}` : absFormatted;
}

export function formatMoney(amount, showSign = false) {
  const num = Math.round((Number(amount) || 0) * 100) / 100;
  const text = formatNumber(Math.abs(num));
  if (num < 0) return `−${text} ${CURRENCY}`;
  if (showSign && num > 0) return `+${text} ${CURRENCY}`;
  return `${text} ${CURRENCY}`;
}

export function formatShortDate(isoDate, nowDate = new Date()) {
  const today = formatDateISO(nowDate);
  const yestDate = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - 1);
  const yesterday = formatDateISO(yestDate);

  if (isoDate === today) return 'Сегодня';
  if (isoDate === yesterday) return 'Вчера';
  const [, m, d] = isoDate.split('-').map(Number);
  return `${d} ${MONTH_GEN_SHORT[m - 1]}`;
}

/**
 * Ensures `state.months[periodKey]` exists and automatically carries over the ending balance
 * from the previous live-balance period when rolling into a new active/past period.
 */
export function ensurePeriodPlan(state, periodKey, nowDate = new Date()) {
  if (state.months[periodKey]) {
    return state.months[periodKey];
  }

  const payday = normalizePayday(state.settings?.payday);
  const currentRealKey = getCurrentPeriodKey(nowDate, payday);
  const existingKeys = Object.keys(state.months).sort();
  const prevKey = existingKeys.filter((k) => k < periodKey).pop();
  const prevPlan = prevKey ? state.months[prevKey] : null;

  let carryBalance = null;
  if (prevPlan?.liveBalance && periodKey <= currentRealKey) {
    const prevBounds = getPeriodBounds(prevKey, payday);
    const prevMetrics = computeMonthMetrics(state, prevKey, prevBounds.endDate);
    carryBalance = prevMetrics.currentBalance;
  }

  const plan = ensureMonthPlan(state, periodKey);
  if (carryBalance !== null && Number.isFinite(carryBalance)) {
    plan.liveBalance = true;
    plan.balanceOffset = Math.round(carryBalance * 100) / 100;
    if (prevPlan?.lastManualSyncAt) {
      plan.lastManualSyncAt = prevPlan.lastManualSyncAt;
    }
  }
  return plan;
}

function getTxSortTimestamp(tx) {
  const raw = tx.opAt || tx.smsCreatedAt || tx.createdAt;
  if (raw) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

export function computeMonthMetrics(state, periodKey, nowDate = new Date()) {
  const payday = normalizePayday(state.settings?.payday);
  const bounds = getPeriodBounds(periodKey, payday);
  const plan = state.months[periodKey] || {
    plannedIncome: 0,
    savingsTarget: 0,
    fixedBills: [],
    categoryLimits: {}
  };

  const today = nowDate;
  const todayISO = formatDateISO(today);
  const totalDays = bounds.totalDays;

  let mode = 'current';
  let daysElapsed = totalDays;
  let daysRemaining = 0;

  if (todayISO >= bounds.startISO && todayISO <= bounds.endISO) {
    mode = 'current';
    daysElapsed = diffDays(bounds.startDate, today) + 1;
    daysRemaining = diffDays(today, bounds.endDate) + 1;
  } else if (todayISO < bounds.startISO) {
    mode = 'future';
    daysElapsed = 0;
    daysRemaining = totalDays;
  } else {
    mode = 'past';
    daysElapsed = totalDays;
    daysRemaining = 0;
  }

  const monthTxs = state.transactions
    .filter((tx) => tx.date && tx.date >= bounds.startISO && tx.date <= bounds.endISO)
    .sort((a, b) => (
      b.date.localeCompare(a.date)
      || (getTxSortTimestamp(b) - getTxSortTimestamp(a))
      || b.id.localeCompare(a.id)
    ));

  let salaryIncome = 0;
  let extraIncome = 0;
  let adjustmentIncome = 0;
  let actualExpense = 0;
  let actualSaved = 0;
  let spentToday = 0;
  let spentBeforeToday = 0;
  let todayOffsetCredits = 0;

  const spentByCategory = {};
  const spentByDay = Array(totalDays).fill(0);
  const incomeByDay = Array(totalDays).fill(0);

  for (const tx of monthTxs) {
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'income') {
      if (tx.isAdjustment) adjustmentIncome += amt;
      else if (tx.categoryId === 'salary') salaryIncome += amt;
      else {
        extraIncome += amt;
        if (mode === 'current' && tx.date === todayISO) {
          todayOffsetCredits += amt;
        }
      }

      const [ty, tm, td] = tx.date.split('-').map(Number);
      const dayIdx = diffDays(bounds.startDate, makeLocalDate(ty, tm, td));
      if (dayIdx >= 0 && dayIdx < totalDays) {
        incomeByDay[dayIdx] += amt;
      }
    } else if (tx.type === 'saving') {
      actualSaved += amt;
    } else if (tx.type === 'expense') {
      actualExpense += amt;
      spentByCategory[tx.categoryId] = (spentByCategory[tx.categoryId] || 0) + amt;

      const [ty, tm, td] = tx.date.split('-').map(Number);
      const dayIdx = diffDays(bounds.startDate, makeLocalDate(ty, tm, td));
      if (dayIdx >= 0 && dayIdx < totalDays) {
        spentByDay[dayIdx] += amt;
      }

      if (mode === 'current') {
        if (tx.date === todayISO) {
          // Balance sync catch-up expenses spread across remaining days instead of crashing today's limit
          if (tx.isAdjustment) spentBeforeToday += amt;
          else spentToday += amt;
        } else if (tx.date < todayISO) {
          spentBeforeToday += amt;
        }
      }
    }
  }

  const regularIncome = Math.round((salaryIncome + extraIncome) * 100) / 100;
  const actualIncome = Math.round((regularIncome + adjustmentIncome) * 100) / 100;

  const fixedBills = plan.fixedBills || [];
  const sortedFixedBills = [...fixedBills].sort(
    (a, b) => billCycleOrder(a.day, payday) - billCycleOrder(b.day, payday)
  );
  const totalFixedBills = fixedBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const paidFixedBills = fixedBills.filter((b) => b.paid).reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const unpaidFixedBills = totalFixedBills - paidFixedBills;

  const plannedIncome = Number(plan.plannedIncome) || 0;
  const balanceOffset = Math.round((Number(plan.balanceOffset) || 0) * 100) / 100;
  const liveBalance = Boolean(plan.liveBalance);
  const savingsTarget = Number(plan.savingsTarget) || 0;

  // In liveBalance mode (Quick Setup / Sync Balance / Bank SMS), real balance is anchored directly to
  // balanceOffset + actualIncome so EVERY incoming card credit increases balance 1:1 and marking a
  // fixed bill as paid only releases its budget reservation instead of double-deducting the card expense.
  // In pure planning mode, planned salary is deduplicated against salary transactions while paid bills
  // deduct from the planned cash pool.
  const plannedPool = Math.round((Math.max(plannedIncome, salaryIncome) + extraIncome + adjustmentIncome) * 100) / 100;
  const cashPool = liveBalance
    ? Math.round((balanceOffset + actualIncome) * 100) / 100
    : Math.round((plannedPool + balanceOffset) * 100) / 100;
  const incomeBase = liveBalance
    ? ((plannedIncome > 0 || actualIncome > 0)
      ? Math.round(Math.max(plannedIncome, actualIncome) * 100) / 100
      : Math.round(Math.max(0, cashPool) * 100) / 100)
    : plannedPool;

  const reservedSavings = Math.max(savingsTarget, actualSaved);
  const remainingToSave = Math.round(Math.max(0, savingsTarget - actualSaved) * 100) / 100;

  const paidBillsDeduction = liveBalance ? 0 : paidFixedBills;
  const billsOutflow = liveBalance ? unpaidFixedBills : totalFixedBills;

  const currentBalance = Math.round((cashPool - paidBillsDeduction - actualSaved - actualExpense) * 100) / 100;
  const flexibleBudget = Math.round(Math.max(0, cashPool - reservedSavings - billsOutflow) * 100) / 100;
  // Exact live money free to spend until payday: currentBalance - remainingToSave - unpaidFixedBills
  const freeToSpendNow = Math.round((currentBalance - remainingToSave - unpaidFixedBills) * 100) / 100;
  const flexibleRemaining = freeToSpendNow;

  let dailyAllowance = 0;
  let safeTodayLeft = 0;

  if (mode === 'current') {
    // Same-day refunds, cancelled payments, and card reimbursements offset today's spending 1:1
    // so cancelling a 30 BYN charge immediately clears the −30 BYN daily overspend, while any
    // surplus above today's spending is still spread evenly across remaining days until payday.
    const effectiveSpentToday = Math.max(0, Math.round((spentToday - todayOffsetCredits) * 100) / 100);
    const enteringToday = freeToSpendNow + effectiveSpentToday;
    dailyAllowance = enteringToday / Math.max(1, daysRemaining);
    safeTodayLeft = dailyAllowance - effectiveSpentToday;
  } else if (mode === 'future') {
    dailyAllowance = freeToSpendNow / totalDays;
    safeTodayLeft = dailyAllowance;
  } else {
    dailyAllowance = flexibleBudget / totalDays;
    safeTodayLeft = freeToSpendNow;
  }

  const avgDailySpend = daysElapsed > 0 ? actualExpense / daysElapsed : 0;
  const projectedMonthExpense = mode === 'past'
    ? actualExpense
    : mode === 'future'
      ? Object.values(plan.categoryLimits || {}).reduce((s, v) => s + (Number(v) || 0), 0)
      : actualExpense + avgDailySpend * Math.max(0, daysRemaining - 1);

  const projectedEndBalance = Math.round((cashPool - billsOutflow - reservedSavings - projectedMonthExpense) * 100) / 100;
  const projectedTotalSavings = Math.round((reservedSavings + projectedEndBalance) * 100) / 100;
  const totalCategoryLimits = Object.values(plan.categoryLimits || {}).reduce((s, v) => s + (Number(v) || 0), 0);

  const expenseCategories = state.categories.filter((c) => c.type === 'expense');
  const categoryStats = expenseCategories.map((cat) => {
    const spent = spentByCategory[cat.id] || 0;
    const limit = Number((plan.categoryLimits || {})[cat.id]) || 0;
    const pct = limit > 0 ? Math.round((spent / limit) * 100) : (spent > 0 ? 100 : 0);
    let status = 'ok';
    if (limit > 0 && spent > limit) status = 'danger';
    else if (limit > 0 && pct >= 80) status = 'warn';
    return {
      ...cat,
      color: sanitizeColor(cat.color),
      spent,
      limit,
      remaining: limit - spent,
      pct,
      status
    };
  });

  const plannedSavingsRate = incomeBase > 0 ? Math.round((savingsTarget / incomeBase) * 100) : 0;
  const actualSavingsProgress = savingsTarget > 0 ? Math.min(100, Math.round((actualSaved / savingsTarget) * 100)) : 0;

  const upcomingBills = sortedFixedBills.filter((b) => !b.paid);

  // Helper: summarize transactions into detailed KPI + breakdown list
  const catMap = new Map((state.categories || []).map((c) => [c.id, { ...c, color: sanitizeColor(c.color) }]));
  const getCat = (id, type) => catMap.get(id) || {
    id: id || 'other',
    name: type === 'income' ? 'Доход' : 'Прочее',
    color: type === 'income' ? '#4ADE80' : '#71717A',
    type
  };

  function buildPeriodStats(txs, { groupByCategory = true, daysCount = 1 } = {}) {
    let expense = 0;
    let income = 0;
    let expenseCount = 0;
    let incomeCount = 0;
    const catTotals = new Map();
    const rawItems = [];

    for (const tx of txs) {
      if (tx.type !== 'expense' && tx.type !== 'income') continue;
      const amt = Number(tx.amount) || 0;
      if (amt <= 0) continue;
      const cat = getCat(tx.categoryId, tx.type);

      if (tx.type === 'expense') {
        expense += amt;
        expenseCount += 1;
      } else {
        income += amt;
        incomeCount += 1;
      }

      if (groupByCategory) {
        const key = `${tx.type}:${cat.id}`;
        const prev = catTotals.get(key) || { title: cat.name, color: cat.color, amount: 0, count: 0, type: tx.type };
        prev.amount += amt;
        prev.count += 1;
        catTotals.set(key, prev);
      } else {
        rawItems.push({
          id: tx.id,
          title: (tx.note && tx.note.trim()) || cat.name,
          subtitle: cat.name,
          color: cat.color,
          amount: Math.round(amt * 100) / 100,
          type: tx.type
        });
      }
    }

    expense = Math.round(expense * 100) / 100;
    income = Math.round(income * 100) / 100;
    const net = Math.round((income - expense) * 100) / 100;
    const avgExpensePerDay = daysCount > 0 ? Math.round((expense / daysCount) * 100) / 100 : 0;

    let breakdown;
    if (groupByCategory) {
      breakdown = [...catTotals.values()]
        .sort((a, b) => b.amount - a.amount)
        .map((item) => {
          const base = item.type === 'expense' ? expense : income;
          const pct = base > 0 ? Math.round((item.amount / base) * 100) : 0;
          return {
            title: item.title,
            subtitle: `${pct}% · ${item.count} оп.`,
            color: item.color,
            amount: Math.round(item.amount * 100) / 100,
            type: item.type
          };
        });
    } else {
      breakdown = rawItems.sort((a, b) => b.amount - a.amount);
    }

    return {
      expense,
      income,
      net,
      expenseCount,
      incomeCount,
      avgExpensePerDay,
      breakdown
    };
  }

  // Group period transactions by dayIdx for O(N) series assembly
  const txsByDayIdx = Array.from({ length: totalDays }, () => []);
  for (const tx of monthTxs) {
    if (tx.type !== 'expense' && tx.type !== 'income') continue;
    const [ty, tm, td] = tx.date.split('-').map(Number);
    const dayIdx = diffDays(bounds.startDate, makeLocalDate(ty, tm, td));
    if (dayIdx >= 0 && dayIdx < totalDays) {
      txsByDayIdx[dayIdx].push(tx);
    }
  }

  // 1) Daily series (days elapsed in current period, or all days for past; min 5 points so curve renders cleanly)
  const dailyLimit = mode === 'current'
    ? Math.min(totalDays, Math.max(5, daysElapsed))
    : mode === 'past'
      ? totalDays
      : Math.min(totalDays, 7);
  const dailySeries = [];
  for (let d = 0; d < dailyLimit; d++) {
    const dt = new Date(bounds.startDate.getFullYear(), bounds.startDate.getMonth(), bounds.startDate.getDate() + d);
    const iso = formatDateISO(dt);
    const shortLbl = `${dt.getDate()} ${MONTH_GEN_SHORT[dt.getMonth()]}`;
    const stats = buildPeriodStats(txsByDayIdx[d], { groupByCategory: false, daysCount: 1 });
    dailySeries.push({
      iso,
      label: shortLbl.toUpperCase(),
      fullLabel: formatShortDate(iso, today),
      ...stats
    });
  }

  // 2) 6 intervals across the exact payday period (weekly/interval series + projected cumulative savings)
  const buckets = [];
  const incomeBuckets = [];
  const weeklySeries = [];
  const projectedSavingsBuckets = [];
  const bucketLabels = [];
  const projectedSavingsLabels = [];
  const bucketCount = 6;
  const step = totalDays / bucketCount;
  const netAfterFixed = cashPool - billsOutflow;
  const dailyProjectedExpense = mode === 'future'
    ? projectedMonthExpense / Math.max(1, totalDays)
    : avgDailySpend;

  let cumProjectedExpense = 0;
  for (let i = 0; i < bucketCount; i++) {
    const startIdx = Math.floor(i * step);
    const endIdx = i === bucketCount - 1 ? totalDays : Math.min(totalDays, Math.floor((i + 1) * step));
    let expSum = 0;
    let incSum = 0;
    const intervalTxs = [];
    for (let d = startIdx; d < endIdx; d++) {
      const dayActual = spentByDay[d] || 0;
      expSum += dayActual;
      incSum += incomeByDay[d] || 0;
      if (txsByDayIdx[d].length) intervalTxs.push(...txsByDayIdx[d]);
      if (mode === 'past' || (mode === 'current' && d < daysElapsed)) {
        cumProjectedExpense += dayActual;
      } else {
        cumProjectedExpense += dailyProjectedExpense;
      }
    }
    buckets.push(Math.round(expSum * 100) / 100);
    incomeBuckets.push(Math.round(incSum * 100) / 100);

    const frac = endIdx / Math.max(1, totalDays);
    const projectedAtPoint = Math.round((netAfterFixed * frac - cumProjectedExpense) * 100) / 100;
    projectedSavingsBuckets.push(Math.max(0, projectedAtPoint));

    const labelDate = new Date(bounds.startDate.getFullYear(), bounds.startDate.getMonth(), bounds.startDate.getDate() + startIdx);
    const endLabelDate = new Date(bounds.startDate.getFullYear(), bounds.startDate.getMonth(), bounds.startDate.getDate() + Math.max(startIdx, endIdx - 1));
    const startStr = `${labelDate.getDate()} ${MONTH_GEN_SHORT[labelDate.getMonth()]}`;
    const endStr = `${endLabelDate.getDate()} ${MONTH_GEN_SHORT[endLabelDate.getMonth()]}`;
    const rangeLabel = labelDate.getMonth() === endLabelDate.getMonth()
      ? `${labelDate.getDate()}–${endLabelDate.getDate()} ${MONTH_GEN_SHORT[endLabelDate.getMonth()]}`
      : `${startStr} – ${endStr}`;

    bucketLabels.push(startStr);
    projectedSavingsLabels.push(endStr);

    const intervalDays = Math.max(1, endIdx - startIdx);
    const stats = buildPeriodStats(intervalTxs, { groupByCategory: true, daysCount: intervalDays });
    weeklySeries.push({
      label: rangeLabel.toUpperCase(),
      fullLabel: rangeLabel,
      daysCount: intervalDays,
      ...stats
    });
  }

  // 3) Last 6 periods ending at periodKey for multi-month Expenses vs Income comparison
  const periodHistory = [];
  for (let offset = -5; offset <= 0; offset++) {
    const pk = shiftMonthKey(periodKey, offset);
    const pb = getPeriodBounds(pk, payday);
    const [, pm] = pk.split('-').map(Number);
    const pTxs = state.transactions.filter((tx) => tx.date && tx.date >= pb.startISO && tx.date <= pb.endISO);
    const stats = buildPeriodStats(pTxs, { groupByCategory: true, daysCount: pb.totalDays });
    periodHistory.push({
      key: pk,
      label: MONTH_NAMES[pm - 1].toUpperCase(),
      fullLabel: pb.label,
      shortLabel: MONTH_NAMES[pm - 1],
      daysCount: pb.totalDays,
      ...stats
    });
  }

  // Unified piggy bank: allocated goal balances + unallocated stashSaved
  const goalsSavedTotal = Math.round(
    (state.goals || []).reduce((s, g) => s + Math.max(0, Number(g.saved) || 0), 0) * 100
  ) / 100;
  const unallocatedStash = Math.round(Math.max(0, Number(state.stashSaved) || 0) * 100) / 100;
  const totalSavingsStash = Math.round((goalsSavedTotal + unallocatedStash) * 100) / 100;

  return {
    monthKey: periodKey,
    payday,
    bounds,
    mode,
    totalDays,
    daysElapsed,
    daysRemaining,
    plan,
    monthTxs,
    plannedIncome,
    balanceOffset,
    regularIncome,
    adjustmentIncome,
    actualIncome,
    incomeBase,
    currentBalance,
    savingsTarget,
    actualSaved,
    remainingToSave,
    goalsSavedTotal,
    unallocatedStash,
    totalSavingsStash,
    reservedSavings,
    plannedSavingsRate,
    actualSavingsProgress,
    fixedBills: sortedFixedBills,
    totalFixedBills,
    paidFixedBills,
    unpaidFixedBills,
    upcomingBills,
    flexibleBudget,
    freeToSpendNow,
    actualExpense,
    flexibleRemaining,
    spentToday,
    dailyAllowance,
    safeTodayLeft,
    avgDailySpend,
    projectedMonthExpense,
    projectedEndBalance,
    projectedTotalSavings,
    totalCategoryLimits,
    categoryStats,
    spentByDay,
    incomeByDay,
    splineBuckets: buckets,
    incomeBuckets,
    projectedSavingsBuckets,
    splineLabels: bucketLabels,
    projectedSavingsLabels,
    dailySeries,
    weeklySeries,
    periodHistory
  };
}

export function build503020Limits(plannedIncome, totalFixedBills, savingsRatio = 0.20) {
  const savingsTarget = Math.round((plannedIncome * savingsRatio) / 10) * 10;
  const flexible = Math.max(0, plannedIncome - savingsTarget - totalFixedBills);

  const weights = {
    groceries: 0.42,
    cafes: 0.12,
    transport: 0.09,
    shopping: 0.14,
    health: 0.07,
    leisure: 0.08,
    home: 0.04,
    other: 0.04
  };

  const categoryLimits = {};
  for (const [catId, w] of Object.entries(weights)) {
    categoryLimits[catId] = Math.max(0, Math.round((flexible * w) / 10) * 10);
  }

  return { savingsTarget, categoryLimits };
}

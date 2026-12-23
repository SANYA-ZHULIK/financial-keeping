import { CURRENCY, formatDateISO, getMonthKey } from './storage.js';

const MONTH_NAMES = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'
];

const MONTH_PREPOSITIONAL = [
  'январе', 'феврале', 'марте', 'апреле', 'мае', 'июне',
  'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'
];

const MONTH_SHORT = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];

export function formatMonthTitle(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

export function formatMonthNameOnly(monthKey) {
  const [, m] = monthKey.split('-').map(Number);
  return MONTH_NAMES[m - 1];
}

export function formatMonthPrep(monthKey) {
  const [, m] = monthKey.split('-').map(Number);
  return MONTH_PREPOSITIONAL[m - 1];
}

export function formatMonthShort(monthKey) {
  const [, m] = monthKey.split('-').map(Number);
  return MONTH_SHORT[m - 1];
}

export function shiftMonthKey(monthKey, delta) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return getMonthKey(d);
}

export function getDaysInMonth(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m, 0).getDate();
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

export function formatShortDate(isoDate) {
  const today = formatDateISO(new Date());
  const yestDate = new Date();
  yestDate.setDate(yestDate.getDate() - 1);
  const yesterday = formatDateISO(yestDate);

  if (isoDate === today) return 'Сегодня';
  if (isoDate === yesterday) return 'Вчера';
  const [, m, d] = isoDate.split('-').map(Number);
  const monthsGen = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  return `${d} ${monthsGen[m - 1]}`;
}

export function computeMonthMetrics(state, monthKey) {
  const plan = state.months[monthKey] || {
    plannedIncome: 0,
    savingsTarget: 0,
    fixedBills: [],
    categoryLimits: {}
  };

  const today = new Date();
  const currentMonthKey = getMonthKey(today);
  const todayISO = formatDateISO(today);
  const totalDays = getDaysInMonth(monthKey);

  let mode = 'current';
  let daysElapsed = totalDays;
  let daysRemaining = 0;

  if (monthKey === currentMonthKey) {
    mode = 'current';
    daysElapsed = today.getDate();
    daysRemaining = totalDays - today.getDate() + 1;
  } else if (monthKey > currentMonthKey) {
    mode = 'future';
    daysElapsed = 0;
    daysRemaining = totalDays;
  } else {
    mode = 'past';
    daysElapsed = totalDays;
    daysRemaining = 0;
  }

  const monthTxs = state.transactions
    .filter((tx) => tx.date && tx.date.startsWith(monthKey))
    .sort((a, b) => (b.date.localeCompare(a.date) || b.id.localeCompare(a.id)));

  let regularIncome = 0;
  let adjustmentIncome = 0;
  let actualExpense = 0;
  let actualSaved = 0;
  let spentToday = 0;
  let spentBeforeToday = 0;

  const spentByCategory = {};
  const spentByDay = Array(totalDays).fill(0);

  for (const tx of monthTxs) {
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'income') {
      if (tx.isAdjustment) adjustmentIncome += amt;
      else regularIncome += amt;
    } else if (tx.type === 'saving') {
      actualSaved += amt;
    } else if (tx.type === 'expense') {
      actualExpense += amt;
      spentByCategory[tx.categoryId] = (spentByCategory[tx.categoryId] || 0) + amt;

      const dayNum = Number(tx.date.slice(8, 10));
      if (dayNum >= 1 && dayNum <= totalDays) {
        spentByDay[dayNum - 1] += amt;
      }

      if (mode === 'current') {
        if (tx.date === todayISO) spentToday += amt;
        else if (tx.date < todayISO) spentBeforeToday += amt;
      }
    }
  }

  const actualIncome = regularIncome + adjustmentIncome;

  const fixedBills = plan.fixedBills || [];
  const totalFixedBills = fixedBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const paidFixedBills = fixedBills.filter((b) => b.paid).reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const unpaidFixedBills = totalFixedBills - paidFixedBills;

  const plannedIncome = Number(plan.plannedIncome) || 0;
  const savingsTarget = Number(plan.savingsTarget) || 0;

  // Keeps balance reconciliation exact even when actualIncome < plannedIncome
  const incomeBase = Math.max(plannedIncome, regularIncome) + adjustmentIncome;
  const reservedSavings = Math.max(savingsTarget, actualSaved);

  // Actual money currently available (on card/cash) before unpaid future bills
  const currentBalance = Math.round((incomeBase - paidFixedBills - actualSaved - actualExpense) * 100) / 100;

  // Spendable flexible pool for the month after reserving all fixed bills and savings target
  const flexibleBudget = Math.max(0, incomeBase - reservedSavings - totalFixedBills);
  const flexibleRemaining = Math.round((flexibleBudget - actualExpense) * 100) / 100;

  let dailyAllowance = 0;
  let safeTodayLeft = 0;

  if (mode === 'current') {
    const enteringToday = flexibleBudget - spentBeforeToday;
    dailyAllowance = enteringToday / Math.max(1, daysRemaining);
    safeTodayLeft = dailyAllowance - spentToday;
  } else if (mode === 'future') {
    dailyAllowance = flexibleBudget / totalDays;
    safeTodayLeft = dailyAllowance;
  } else {
    dailyAllowance = flexibleBudget / totalDays;
    safeTodayLeft = flexibleRemaining;
  }

  const avgDailySpend = daysElapsed > 0 ? actualExpense / daysElapsed : 0;
  const projectedMonthExpense = mode === 'past'
    ? actualExpense
    : mode === 'future'
      ? Object.values(plan.categoryLimits || {}).reduce((s, v) => s + (Number(v) || 0), 0)
      : actualExpense + avgDailySpend * Math.max(0, daysRemaining - 1);

  const projectedEndBalance = incomeBase - totalFixedBills - reservedSavings - projectedMonthExpense;
  const projectedTotalSavings = reservedSavings + projectedEndBalance;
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
      spent,
      limit,
      remaining: limit - spent,
      pct,
      status
    };
  });

  const plannedSavingsRate = incomeBase > 0 ? Math.round((savingsTarget / incomeBase) * 100) : 0;
  const actualSavingsProgress = savingsTarget > 0 ? Math.min(100, Math.round((actualSaved / savingsTarget) * 100)) : 0;

  const upcomingBills = fixedBills
    .filter((b) => !b.paid)
    .sort((a, b) => (a.day || 31) - (b.day || 31));

  const buckets = [];
  const bucketLabels = [];
  const bucketCount = 6;
  const step = totalDays / bucketCount;
  for (let i = 0; i < bucketCount; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(totalDays, Math.floor((i + 1) * step));
    let sum = 0;
    for (let d = start; d < end; d++) sum += spentByDay[d] || 0;
    buckets.push(sum);
    bucketLabels.push(`${start + 1} ${formatMonthShort(monthKey).toLowerCase()}`);
  }

  // Total stable savings across all time = user's stable stash + all saving transactions recorded
  const allTimeSavedTxs = state.transactions
    .filter((tx) => tx.type === 'saving')
    .reduce((s, tx) => s + (Number(tx.amount) || 0), 0);
  const totalSavingsStash = Math.round(((Number(state.stashSaved) || 0) + allTimeSavedTxs) * 100) / 100;

  return {
    monthKey,
    mode,
    totalDays,
    daysElapsed,
    daysRemaining,
    plan,
    monthTxs,
    plannedIncome,
    actualIncome,
    incomeBase,
    currentBalance,
    savingsTarget,
    actualSaved,
    totalSavingsStash,
    reservedSavings,
    plannedSavingsRate,
    actualSavingsProgress,
    fixedBills,
    totalFixedBills,
    paidFixedBills,
    unpaidFixedBills,
    upcomingBills,
    flexibleBudget,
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
    splineBuckets: buckets,
    splineLabels: bucketLabels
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

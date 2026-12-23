import { formatDateISO, getMonthKey } from './storage.js';

const MONTH_NAMES = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'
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
  const rounded = Math.round(amount || 0);
  const abs = Math.abs(rounded).toLocaleString('ru-RU');
  return rounded < 0 ? `−${abs}` : abs;
}

export function formatMoney(amount, currency = '₽', showSign = false) {
  const rounded = Math.round(amount || 0);
  const abs = Math.abs(rounded).toLocaleString('ru-RU');
  if (rounded < 0) return `−${abs} ${currency}`;
  if (showSign && rounded > 0) return `+${abs} ${currency}`;
  return `${abs} ${currency}`;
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

  let actualIncome = 0;
  let actualExpense = 0;
  let actualSaved = 0;
  let spentToday = 0;
  let spentBeforeToday = 0;

  const spentByCategory = {};
  const spentByDay = Array(totalDays).fill(0);

  for (const tx of monthTxs) {
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'income') {
      actualIncome += amt;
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

  const fixedBills = plan.fixedBills || [];
  const totalFixedBills = fixedBills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const paidFixedBills = fixedBills.filter((b) => b.paid).reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const unpaidFixedBills = totalFixedBills - paidFixedBills;

  const plannedIncome = Number(plan.plannedIncome) || 0;
  const savingsTarget = Number(plan.savingsTarget) || 0;

  const incomeBase = Math.max(plannedIncome, actualIncome);
  const reservedSavings = Math.max(savingsTarget, actualSaved);

  const flexibleBudget = Math.max(0, incomeBase - reservedSavings - totalFixedBills);
  const flexibleRemaining = flexibleBudget - actualExpense;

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

  // Discipline days count (elapsed days where spend <= daily norm)
  const normPerDay = flexibleBudget / totalDays;
  let disciplinedDays = 0;
  for (let i = 0; i < daysElapsed; i++) {
    if (spentByDay[i] <= normPerDay) disciplinedDays++;
  }

  const todayDay = today.getDate();
  const upcomingBills = fixedBills
    .filter((b) => !b.paid)
    .sort((a, b) => (a.day || 31) - (b.day || 31));
  const urgentBills = mode === 'current'
    ? upcomingBills.filter((b) => (b.day || 31) <= todayDay + 5)
    : [];

  // Weekly buckets for smooth spline chart (6 intervals across the month)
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

  const advisor = buildAdvisorInsight({
    mode,
    incomeBase,
    dailyAllowance,
    safeTodayLeft,
    projectedEndBalance,
    categoryStats,
    urgentBills,
    savingsTarget,
    currency: state.settings.currency
  });

  return {
    monthKey,
    mode,
    totalDays,
    daysElapsed,
    daysRemaining,
    disciplinedDays,
    plan,
    monthTxs,
    plannedIncome,
    actualIncome,
    incomeBase,
    savingsTarget,
    actualSaved,
    reservedSavings,
    plannedSavingsRate,
    actualSavingsProgress,
    fixedBills,
    totalFixedBills,
    paidFixedBills,
    unpaidFixedBills,
    upcomingBills,
    urgentBills,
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
    splineLabels: bucketLabels,
    advisor
  };
}

function buildAdvisorInsight(m) {
  const cur = m.currency;

  if (m.incomeBase <= 0) {
    return {
      tone: 'warn',
      title: 'Задайте план на месяц',
      text: 'Укажите доход и обязательные платежи, чтобы рассчитать лимит на день.'
    };
  }

  const overspentCats = m.categoryStats.filter((c) => c.limit > 0 && c.spent > c.limit);
  if (overspentCats.length > 0) {
    const worst = overspentCats.sort((a, b) => (b.spent - b.limit) - (a.spent - a.limit))[0];
    return {
      tone: 'danger',
      title: `Превышен лимит — ${worst.name}`,
      text: `Перерасход ${formatMoney(worst.spent - worst.limit, cur)}. Снизьте траты в этой категории.`
    };
  }

  if (m.mode === 'current' && m.safeTodayLeft < 0) {
    return {
      tone: 'warn',
      title: 'Дневная норма превышена',
      text: `Сверх лимита на ${formatMoney(Math.abs(m.safeTodayLeft), cur)}. Завтра норма пересчитается автоматически.`
    };
  }

  if (m.urgentBills.length > 0) {
    const nextBill = m.urgentBills[0];
    return {
      tone: 'warn',
      title: `Скоро платёж — ${nextBill.name}`,
      text: `${formatMoney(nextBill.amount, cur)} до ${nextBill.day}-го числа. Сумма уже зарезервирована.`
    };
  }

  if (m.projectedEndBalance > 0 && m.mode === 'current') {
    return {
      tone: 'ok',
      title: 'Темп лучше плана',
      text: `К концу месяца останется ещё +${formatMoney(m.projectedEndBalance, cur)} сверх цели копилки.`
    };
  }

  if (m.projectedEndBalance < 0 && m.mode === 'current') {
    return {
      tone: 'warn',
      title: 'Расходы выше темпа',
      text: `Держитесь лимита ${formatMoney(Math.max(0, m.dailyAllowance), cur)}/день, чтобы не уйти в минус.`
    };
  }

  return {
    tone: 'ok',
    title: 'Бюджет в норме',
    text: `В копилку заложено ${formatMoney(m.savingsTarget, cur)} на этот месяц.`
  };
}

export function build503020Limits(plannedIncome, totalFixedBills) {
  const savingsTarget = Math.round((plannedIncome * 0.20) / 500) * 500;
  const flexible = Math.max(0, plannedIncome - savingsTarget - totalFixedBills);

  const weights = {
    groceries: 0.40,
    cafes: 0.12,
    transport: 0.10,
    shopping: 0.14,
    health: 0.06,
    leisure: 0.09,
    home: 0.05,
    other: 0.04
  };

  const categoryLimits = {};
  for (const [catId, w] of Object.entries(weights)) {
    categoryLimits[catId] = Math.max(0, Math.round((flexible * w) / 500) * 500);
  }

  return { savingsTarget, categoryLimits };
}

import { formatDateISO, getMonthKey } from './storage.js';

const MONTH_NAMES = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'
];

export function formatMonthTitle(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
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
  const [y, m, d] = isoDate.split('-').map(Number);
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

  let mode = 'current'; // 'past' | 'current' | 'future'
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

  // Use planned income as the baseline if set, otherwise fall back to actual income received
  const incomeBase = Math.max(plannedIncome, actualIncome);
  const reservedSavings = Math.max(savingsTarget, actualSaved);

  // Money left for flexible day-to-day spending across the whole month
  const flexibleBudget = Math.max(0, incomeBase - reservedSavings - totalFixedBills);
  const flexibleRemaining = flexibleBudget - actualExpense;

  // Daily allowance math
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

  // Average daily flexible spend & projection
  const avgDailySpend = daysElapsed > 0 ? actualExpense / daysElapsed : 0;
  const projectedMonthExpense = mode === 'past'
    ? actualExpense
    : mode === 'future'
      ? Object.values(plan.categoryLimits || {}).reduce((s, v) => s + (Number(v) || 0), 0)
      : actualExpense + avgDailySpend * Math.max(0, daysRemaining - 1);

  const projectedEndBalance = incomeBase - totalFixedBills - reservedSavings - projectedMonthExpense;
  const projectedTotalSavings = reservedSavings + projectedEndBalance;

  // Total category limits sum
  const totalCategoryLimits = Object.values(plan.categoryLimits || {}).reduce((s, v) => s + (Number(v) || 0), 0);

  // Build category breakdown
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

  // Savings rate (% of income going to savings)
  const plannedSavingsRate = incomeBase > 0 ? Math.round((savingsTarget / incomeBase) * 100) : 0;
  const actualSavingsProgress = savingsTarget > 0 ? Math.min(100, Math.round((actualSaved / savingsTarget) * 100)) : 0;

  // Upcoming unpaid bills within 5 days (for current month)
  const todayDay = today.getDate();
  const upcomingBills = fixedBills
    .filter((b) => !b.paid)
    .sort((a, b) => (a.day || 31) - (b.day || 31));
  const urgentBills = mode === 'current'
    ? upcomingBills.filter((b) => (b.day || 31) <= todayDay + 5)
    : [];

  // Smart advisor insight
  const advisor = buildAdvisorInsight({
    mode,
    incomeBase,
    flexibleBudget,
    flexibleRemaining,
    dailyAllowance,
    safeTodayLeft,
    spentToday,
    projectedEndBalance,
    categoryStats,
    urgentBills,
    savingsTarget,
    actualSaved,
    currency: state.settings.currency
  });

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
    advisor
  };
}

function buildAdvisorInsight(m) {
  const cur = m.currency;

  if (m.incomeBase <= 0) {
    return {
      tone: 'warn',
      icon: '🧭',
      title: 'Настройте план на месяц',
      text: 'Укажите ожидаемый доход и обязательные платежи во вкладке «План», чтобы рассчитать безопасный лимит на каждый день.'
    };
  }

  const overspentCats = m.categoryStats.filter((c) => c.limit > 0 && c.spent > c.limit);
  if (overspentCats.length > 0) {
    const worst = overspentCats.sort((a, b) => (b.spent - b.limit) - (a.spent - a.limit))[0];
    return {
      tone: 'danger',
      icon: '⚠️',
      title: `Превышен лимит: ${worst.name}`,
      text: `Перерасход составил ${formatMoney(worst.spent - worst.limit, cur)}. Притормозите траты в этой категории, чтобы сохранить цель накоплений.`
    };
  }

  if (m.mode === 'current' && m.safeTodayLeft < 0) {
    return {
      tone: 'warn',
      icon: '📉',
      title: 'Сегодняшний лимит превышен',
      text: `Вы потратили сегодня на ${formatMoney(Math.abs(m.safeTodayLeft), cur)} больше нормы. Завтра дневной лимит автоматически чуть снизится, чтобы удержать бюджет.`
    };
  }

  if (m.urgentBills.length > 0) {
    const nextBill = m.urgentBills[0];
    return {
      tone: 'warn',
      icon: '📅',
      title: `Скоро платёж: ${nextBill.name}`,
      text: `${formatMoney(nextBill.amount, cur)} к ${nextBill.day}-му числу. Эта сумма уже зарезервирована и не включена в ваш дневной лимит.`
    };
  }

  if (m.projectedEndBalance > 0 && m.mode === 'current') {
    return {
      tone: 'ok',
      icon: '✨',
      title: 'Отличный темп экономии!',
      text: `При текущих тратах к концу месяца останется ещё +${formatMoney(m.projectedEndBalance, cur)} сверх цели в копилку. Так держать!`
    };
  }

  if (m.projectedEndBalance < 0 && m.mode === 'current') {
    return {
      tone: 'warn',
      icon: '💡',
      title: 'Темп трат чуть выше плана',
      text: `Если тратить так же, к концу месяца не хватит ${formatMoney(Math.abs(m.projectedEndBalance), cur)}. Держитесь дневного лимита ${formatMoney(Math.max(0, m.dailyAllowance), cur)}.`
    };
  }

  return {
    tone: 'ok',
    icon: '🎯',
    title: 'Бюджет под контролем',
    text: `В копилку запланировано ${formatMoney(m.savingsTarget, cur)}. Фиксируйте траты сразу после покупки — это экономит до 15% бюджета.`
  };
}

/**
 * Rule 50/30/20 helper: splits plannedIncome into savings (20%), fixed+needs (50%), wants (30%)
 */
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

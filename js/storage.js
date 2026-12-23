const STORAGE_KEY = 'finflow_byn_v1';
const LEGACY_KEY = 'finflow_state_v1';

export const CURRENCY = 'BYN';

export const DEFAULT_CATEGORIES = [
  { id: 'groceries', name: 'Продукты', color: '#8ED1FC', type: 'expense' },
  { id: 'cafes', name: 'Кафе', color: '#FFA94D', type: 'expense' },
  { id: 'transport', name: 'Транспорт', color: '#818CF8', type: 'expense' },
  { id: 'shopping', name: 'Покупки', color: '#FF7B7B', type: 'expense' },
  { id: 'health', name: 'Здоровье', color: '#7BD88F', type: 'expense' },
  { id: 'leisure', name: 'Отдых', color: '#D4FF52', type: 'expense' },
  { id: 'home', name: 'Дом', color: '#A5B4FC', type: 'expense' },
  { id: 'other', name: 'Прочее', color: '#71717A', type: 'expense' },

  { id: 'salary', name: 'Зарплата', color: '#D4FF52', type: 'income' },
  { id: 'freelance', name: 'Подработка', color: '#8ED1FC', type: 'income' },
  { id: 'cashback', name: 'Кэшбэк', color: '#7BD88F', type: 'income' },
  { id: 'other_inc', name: 'Прочее', color: '#A1A1AA', type: 'income' }
];

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getMonthKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatDateISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createEmptyMonthPlan() {
  return {
    plannedIncome: 0,
    savingsTarget: 0,
    fixedBills: [],
    categoryLimits: {}
  };
}

export function createEmptyState() {
  return {
    version: 3,
    isDemo: false,
    stashSaved: 0, // Stable savings already set aside outside this month's cashflow
    settings: {
      currency: CURRENCY,
      theme: 'dark',
      payday: 1
    },
    categories: structuredClone(DEFAULT_CATEGORIES),
    goals: [
      { id: 'goal_cushion', name: 'Подушка безопасности', target: 10000, saved: 0 }
    ],
    months: {},
    transactions: []
  };
}

export function createDemoState() {
  const now = new Date();
  const monthKey = getMonthKey(now);
  const year = now.getFullYear();
  const month = now.getMonth();
  const todayDay = now.getDate();

  const dStr = (dayOffset) => {
    const day = Math.max(1, Math.min(todayDay, todayDay - dayOffset));
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };

  return {
    version: 3,
    isDemo: true,
    stashSaved: 3200,
    settings: {
      currency: CURRENCY,
      theme: 'dark',
      payday: 1
    },
    categories: structuredClone(DEFAULT_CATEGORIES),
    goals: [
      { id: 'goal_cushion', name: 'Подушка безопасности', target: 10000, saved: 3650 },
      { id: 'goal_trip', name: 'Отпуск', target: 4500, saved: 1400 }
    ],
    months: {
      [monthKey]: {
        plannedIncome: 3400,
        savingsTarget: 680,
        fixedBills: [
          { id: 'bill_rent', name: 'Аренда жилья', amount: 1050, day: 5, paid: todayDay >= 5 },
          { id: 'bill_utils', name: 'Коммуналка и интернет', amount: 185, day: 15, paid: todayDay >= 15 },
          { id: 'bill_subs', name: 'Связь и подписки', amount: 55, day: 25, paid: false }
        ],
        categoryLimits: {
          groceries: 650,
          cafes: 180,
          transport: 120,
          shopping: 220,
          health: 90,
          leisure: 110,
          home: 60,
          other: 60
        }
      }
    },
    transactions: [
      { id: uid('tx'), type: 'income', amount: 2800, categoryId: 'salary', date: dStr(14), note: 'Зарплата' },
      { id: uid('tx'), type: 'income', amount: 600, categoryId: 'freelance', date: dStr(6), note: 'Подработка' },
      { id: uid('tx'), type: 'saving', amount: 450, categoryId: 'saving', goalId: 'goal_cushion', date: dStr(13), note: 'Отложил с зарплаты' },
      { id: uid('tx'), type: 'expense', amount: 128.5, categoryId: 'groceries', date: dStr(10), note: 'Закупка продуктов' },
      { id: uid('tx'), type: 'expense', amount: 42, categoryId: 'transport', date: dStr(9), note: 'Проездной и такси' },
      { id: uid('tx'), type: 'expense', amount: 154, categoryId: 'groceries', date: dStr(5), note: 'Гипермаркет' },
      { id: uid('tx'), type: 'expense', amount: 58, categoryId: 'cafes', date: dStr(4), note: 'Ужин' },
      { id: uid('tx'), type: 'expense', amount: 115, categoryId: 'shopping', date: dStr(3), note: 'Одежда' },
      { id: uid('tx'), type: 'expense', amount: 34, categoryId: 'leisure', date: dStr(2), note: 'Кино' },
      { id: uid('tx'), type: 'expense', amount: 86.4, categoryId: 'groceries', date: dStr(1), note: 'Магазин у дома' },
      { id: uid('tx'), type: 'expense', amount: 9.5, categoryId: 'cafes', date: dStr(0), note: 'Кофе' }
    ]
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const legacyRaw = localStorage.getItem(LEGACY_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        if (legacy && !legacy.isDemo && Array.isArray(legacy.transactions) && legacy.transactions.length > 0) {
          legacy.version = 3;
          legacy.stashSaved = Number(legacy.stashSaved) || 0;
          legacy.settings = { theme: legacy.settings?.theme || 'dark', currency: CURRENCY };
          saveState(legacy);
          return legacy;
        }
      }
      const demo = createDemoState();
      saveState(demo);
      return demo;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return createEmptyState();
    }
    parsed.version = 3;
    parsed.stashSaved = Number(parsed.stashSaved) || 0;
    const rawPayday = parseInt(parsed.settings?.payday, 10);
    const payday = Number.isFinite(rawPayday) ? Math.max(1, Math.min(31, rawPayday)) : 1;
    parsed.settings = { theme: 'dark', ...(parsed.settings || {}), currency: CURRENCY, payday };
    parsed.categories = Array.isArray(parsed.categories) && parsed.categories.length
      ? parsed.categories
      : structuredClone(DEFAULT_CATEGORIES);
    parsed.goals = Array.isArray(parsed.goals) ? parsed.goals : [];
    parsed.months = parsed.months && typeof parsed.months === 'object' ? parsed.months : {};
    parsed.transactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
    return parsed;
  } catch (err) {
    console.error('Failed to load state:', err);
    return createEmptyState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('Failed to save state:', err);
  }
}

export function ensureMonthPlan(state, monthKey) {
  if (!state.months[monthKey]) {
    const existingKeys = Object.keys(state.months).sort();
    const prevKey = existingKeys.filter((k) => k < monthKey).pop();
    if (prevKey && state.months[prevKey]) {
      const prev = state.months[prevKey];
      state.months[monthKey] = {
        plannedIncome: prev.plannedIncome || 0,
        savingsTarget: prev.savingsTarget || 0,
        fixedBills: (prev.fixedBills || []).map((b) => ({
          ...b,
          id: uid('bill'),
          paid: false
        })),
        categoryLimits: { ...(prev.categoryLimits || {}) }
      };
    } else {
      state.months[monthKey] = createEmptyMonthPlan();
    }
  }
  return state.months[monthKey];
}

export function exportStateJSON(state) {
  const payload = JSON.stringify(state, null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `finflow-backup-${formatDateISO()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function parseImportedJSON(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || !Array.isArray(data.transactions) || typeof data.months !== 'object') {
    throw new Error('Неверный формат файла резервной копии');
  }
  data.version = 3;
  data.isDemo = false;
  data.stashSaved = Number(data.stashSaved) || 0;
  const impPayday = parseInt(data.settings?.payday, 10);
  data.settings = {
    theme: data.settings?.theme || 'dark',
    currency: CURRENCY,
    payday: Number.isFinite(impPayday) ? Math.max(1, Math.min(31, impPayday)) : 1
  };
  data.categories = Array.isArray(data.categories) && data.categories.length
    ? data.categories
    : structuredClone(DEFAULT_CATEGORIES);
  data.goals = Array.isArray(data.goals) ? data.goals : [];
  return data;
}

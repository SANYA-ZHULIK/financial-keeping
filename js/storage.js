const STORAGE_KEY = 'finflow_state_v1';

export const DEFAULT_CATEGORIES = [
  { id: 'groceries', name: 'Продукты', emoji: '🛒', color: '#10B981', type: 'expense' },
  { id: 'cafes', name: 'Кафе', emoji: '☕', color: '#F59E0B', type: 'expense' },
  { id: 'transport', name: 'Транспорт', emoji: '🚌', color: '#3B82F6', type: 'expense' },
  { id: 'shopping', name: 'Покупки', emoji: '🛍️', color: '#EC4899', type: 'expense' },
  { id: 'health', name: 'Здоровье', emoji: '💊', color: '#EF4444', type: 'expense' },
  { id: 'leisure', name: 'Отдых', emoji: '🎬', color: '#8B5CF6', type: 'expense' },
  { id: 'home', name: 'Дом', emoji: '🏠', color: '#06B6D4', type: 'expense' },
  { id: 'other', name: 'Прочее', emoji: '📦', color: '#64748B', type: 'expense' },

  { id: 'salary', name: 'Зарплата', emoji: '💼', color: '#10B981', type: 'income' },
  { id: 'freelance', name: 'Подработка', emoji: '💻', color: '#3B82F6', type: 'income' },
  { id: 'cashback', name: 'Кэшбэк', emoji: '🎁', color: '#F59E0B', type: 'income' },
  { id: 'other_inc', name: 'Прочее', emoji: '💰', color: '#8B5CF6', type: 'income' }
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
    version: 1,
    isDemo: false,
    settings: {
      currency: '₽',
      theme: 'dark'
    },
    categories: structuredClone(DEFAULT_CATEGORIES),
    goals: [
      { id: 'goal_cushion', name: 'Подушка безопасности', emoji: '🛡️', target: 300000, saved: 0 }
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
    version: 1,
    isDemo: true,
    settings: {
      currency: '₽',
      theme: 'dark'
    },
    categories: structuredClone(DEFAULT_CATEGORIES),
    goals: [
      { id: 'goal_cushion', name: 'Подушка безопасности', emoji: '🛡️', target: 300000, saved: 115000 },
      { id: 'goal_trip', name: 'Отпуск на море', emoji: '✈️', target: 120000, saved: 42000 }
    ],
    months: {
      [monthKey]: {
        plannedIncome: 115000,
        savingsTarget: 23000,
        fixedBills: [
          { id: 'bill_rent', name: 'Аренда жилья', amount: 35000, day: 5, paid: todayDay >= 5 },
          { id: 'bill_utils', name: 'ЖКХ и интернет', amount: 6500, day: 15, paid: todayDay >= 15 },
          { id: 'bill_subs', name: 'Связь и подписки', amount: 1800, day: 25, paid: false }
        ],
        categoryLimits: {
          groceries: 22000,
          cafes: 6000,
          transport: 5000,
          shopping: 7000,
          health: 3000,
          leisure: 4000,
          home: 2500,
          other: 2000
        }
      }
    },
    transactions: [
      { id: uid('tx'), type: 'income', amount: 95000, categoryId: 'salary', date: dStr(14), note: 'Основная зарплата' },
      { id: uid('tx'), type: 'income', amount: 20000, categoryId: 'freelance', date: dStr(6), note: 'Проект на выходных' },
      { id: uid('tx'), type: 'saving', amount: 15000, categoryId: 'saving', goalId: 'goal_cushion', date: dStr(13), note: 'Отложил с зарплаты' },
      { id: uid('tx'), type: 'expense', amount: 4200, categoryId: 'groceries', date: dStr(10), note: 'Закупка на неделю' },
      { id: uid('tx'), type: 'expense', amount: 1450, categoryId: 'transport', date: dStr(9), note: 'Проездной и такси' },
      { id: uid('tx'), type: 'expense', amount: 5200, categoryId: 'groceries', date: dStr(5), note: 'Продукты и бытовая химия' },
      { id: uid('tx'), type: 'expense', amount: 1890, categoryId: 'cafes', date: dStr(4), note: 'Ужин с друзьями' },
      { id: uid('tx'), type: 'expense', amount: 3400, categoryId: 'shopping', date: dStr(3), note: 'Одежда на сезон' },
      { id: uid('tx'), type: 'expense', amount: 950, categoryId: 'leisure', date: dStr(2), note: 'Кино' },
      { id: uid('tx'), type: 'expense', amount: 2650, categoryId: 'groceries', date: dStr(1), note: 'Супермаркет' },
      { id: uid('tx'), type: 'expense', amount: 380, categoryId: 'cafes', date: dStr(0), note: 'Кофе с собой' }
    ]
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const demo = createDemoState();
      saveState(demo);
      return demo;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return createEmptyState();
    }
    // Ensure required fields exist
    parsed.settings = { currency: '₽', theme: 'dark', ...(parsed.settings || {}) };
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
    // Try to copy structure from the most recent previous month so the user doesn't re-enter bills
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
  data.version = 1;
  data.isDemo = false;
  data.settings = { currency: '₽', theme: 'dark', ...(data.settings || {}) };
  data.categories = Array.isArray(data.categories) && data.categories.length
    ? data.categories
    : structuredClone(DEFAULT_CATEGORIES);
  data.goals = Array.isArray(data.goals) ? data.goals : [];
  return data;
}

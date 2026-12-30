import { sanitizeColor } from './utils.js';

const STORAGE_KEY = 'finflow_byn_v1';
const LEGACY_KEY = 'finflow_state_v1';
const CURRENT_VERSION = 4;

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
    balanceOffset: 0,
    liveBalance: false,
    savingsTarget: 0,
    fixedBills: [],
    categoryLimits: {}
  };
}

export function createEmptyState() {
  return {
    version: CURRENT_VERSION,
    isDemo: false,
    stashSaved: 0, // Unallocated piggy-bank savings outside individual goals
    settings: {
      currency: CURRENCY,
      theme: 'dark',
      payday: 1
    },
    categories: structuredClone(DEFAULT_CATEGORIES),
    goals: [
      { id: 'goal_cushion', name: 'Подушка безопасности', target: 10000, saved: 0 }
    ],
    cardBalances: {},
    months: {},
    transactions: []
  };
}

export function createDemoState(now = new Date()) {
  const monthKey = getMonthKey(now);
  const year = now.getFullYear();
  const month = now.getMonth();
  const todayDay = now.getDate();

  const dStr = (dayOffset) => {
    const day = Math.max(1, Math.min(todayDay, todayDay - dayOffset));
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };

  return {
    version: CURRENT_VERSION,
    isDemo: true,
    stashSaved: 350,
    settings: {
      currency: CURRENCY,
      theme: 'dark',
      payday: 1
    },
    categories: structuredClone(DEFAULT_CATEGORIES),
    goals: [
      { id: 'goal_cushion', name: 'Подушка безопасности', target: 10000, saved: 2250 },
      { id: 'goal_trip', name: 'Отпуск', target: 4500, saved: 1400 }
    ],
    cardBalances: {},
    months: {
      [monthKey]: {
        plannedIncome: 3400,
        balanceOffset: 0,
        liveBalance: true,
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

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function sanitizeCategories(cats) {
  if (!Array.isArray(cats) || cats.length === 0) {
    return structuredClone(DEFAULT_CATEGORIES);
  }
  const clean = cats
    .filter((c) => isPlainObject(c) && typeof c.id === 'string' && c.id.trim() && typeof c.name === 'string')
    .map((c) => ({
      id: c.id.trim(),
      name: c.name.trim() || 'Категория',
      color: sanitizeColor(c.color),
      type: c.type === 'income' ? 'income' : 'expense'
    }));
  return clean.length > 0 ? clean : structuredClone(DEFAULT_CATEGORIES);
}

function sanitizeGoals(goals) {
  if (!Array.isArray(goals)) return [];
  return goals
    .filter((g) => isPlainObject(g) && typeof g.name === 'string' && g.name.trim())
    .map((g) => ({
      id: typeof g.id === 'string' && g.id.trim() ? g.id.trim() : uid('goal'),
      name: g.name.trim(),
      target: Math.max(0, Math.round((Number(g.target) || 0) * 100) / 100),
      saved: Math.max(0, Math.round((Number(g.saved) || 0) * 100) / 100)
    }));
}

function sanitizeCardBalances(rawCards) {
  if (!isPlainObject(rawCards)) return {};
  const result = {};
  for (const [key, entry] of Object.entries(rawCards)) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey || !isPlainObject(entry)) continue;
    const bal = Number(entry.balance);
    if (!Number.isFinite(bal)) continue;
    result[cleanKey] = {
      balance: Math.round(bal * 100) / 100,
      ...(typeof entry.opAt === 'string' && entry.opAt.trim() ? { opAt: entry.opAt.trim() } : {}),
      ...(typeof entry.updatedAt === 'string' && entry.updatedAt.trim() ? { updatedAt: entry.updatedAt.trim() } : {})
    };
  }
  return result;
}

function sanitizeTransactions(txs) {
  if (!Array.isArray(txs)) return [];
  const validTypes = new Set(['expense', 'income', 'saving']);
  return txs
    .filter((tx) => isPlainObject(tx) && validTypes.has(tx.type) && Number.isFinite(Number(tx.amount)) && Number(tx.amount) > 0 && typeof tx.date === 'string')
    .map((tx) => ({
      id: typeof tx.id === 'string' && tx.id.trim() ? tx.id.trim() : uid('tx'),
      type: tx.type,
      amount: Math.round(Number(tx.amount) * 100) / 100,
      categoryId: typeof tx.categoryId === 'string' && tx.categoryId.trim() ? tx.categoryId.trim() : (tx.type === 'saving' ? 'saving' : 'other'),
      ...(tx.goalId ? { goalId: String(tx.goalId) } : {}),
      date: tx.date,
      note: typeof tx.note === 'string' ? tx.note : '',
      ...(tx.isAdjustment ? { isAdjustment: true } : {}),
      ...(typeof tx.createdAt === 'string' && tx.createdAt.trim() ? { createdAt: tx.createdAt.trim() } : {}),
      ...(typeof tx.smsId === 'string' && tx.smsId.trim() ? { smsId: tx.smsId.trim() } : {}),
      ...(typeof tx.source === 'string' && tx.source.trim() ? { source: tx.source.trim() } : {}),
      ...(typeof tx.smsCreatedAt === 'string' && tx.smsCreatedAt.trim() ? { smsCreatedAt: tx.smsCreatedAt.trim() } : {}),
      ...(typeof tx.opAt === 'string' && tx.opAt.trim() ? { opAt: tx.opAt.trim() } : {}),
      ...(typeof tx.cardLast4 === 'string' && /^\d{4}$/.test(tx.cardLast4.trim()) ? { cardLast4: tx.cardLast4.trim() } : {}),
      ...(tx.cardBalance !== null && tx.cardBalance !== undefined && tx.cardBalance !== '' && Number.isFinite(Number(tx.cardBalance)) ? { cardBalance: Math.round(Number(tx.cardBalance) * 100) / 100 } : {})
    }));
}

function sanitizeMonths(months) {
  if (!isPlainObject(months)) return {};
  const result = {};
  for (const [key, plan] of Object.entries(months)) {
    if (!/^\d{4}-\d{2}$/.test(key) || !isPlainObject(plan)) continue;
    const rawBills = Array.isArray(plan.fixedBills) ? plan.fixedBills : [];
    const fixedBills = rawBills
      .filter((b) => isPlainObject(b) && typeof b.name === 'string' && b.name.trim())
      .map((b) => ({
        id: typeof b.id === 'string' && b.id.trim() ? b.id.trim() : uid('bill'),
        name: b.name.trim(),
        amount: Math.max(0, Math.round((Number(b.amount) || 0) * 100) / 100),
        day: Math.max(1, Math.min(31, parseInt(b.day, 10) || 1)),
        paid: Boolean(b.paid)
      }));

    const categoryLimits = {};
    if (isPlainObject(plan.categoryLimits)) {
      for (const [catId, limit] of Object.entries(plan.categoryLimits)) {
        const num = Number(limit);
        if (Number.isFinite(num) && num >= 0) {
          categoryLimits[catId] = Math.round(num * 100) / 100;
        }
      }
    }

    const rawOffset = Number(plan.balanceOffset);
    const balanceOffset = Number.isFinite(rawOffset) ? Math.round(rawOffset * 100) / 100 : 0;

    result[key] = {
      plannedIncome: Math.max(0, Math.round((Number(plan.plannedIncome) || 0) * 100) / 100),
      balanceOffset,
      ...(plan.liveBalance ? { liveBalance: true } : {}),
      ...(typeof plan.lastManualSyncAt === 'string' && plan.lastManualSyncAt.trim() ? { lastManualSyncAt: plan.lastManualSyncAt.trim() } : {}),
      savingsTarget: Math.max(0, Math.round((Number(plan.savingsTarget) || 0) * 100) / 100),
      fixedBills,
      categoryLimits
    };
  }
  return result;
}

export function normalizeState(rawData, { forceNonDemo = false } = {}) {
  if (!isPlainObject(rawData)) {
    return createEmptyState();
  }

  const prevVersion = Number(rawData.version) || 1;
  const rawPayday = parseInt(rawData.settings?.payday, 10);
  const payday = Number.isFinite(rawPayday) ? Math.max(1, Math.min(31, rawPayday)) : 1;

  const goals = sanitizeGoals(rawData.goals);
  const transactions = sanitizeTransactions(rawData.transactions);
  let stashSaved = Number(rawData.stashSaved) || 0;

  // Migrate v1-v3 -> v4: unify piggy bank total = sum(goals.saved) + unallocated stashSaved.
  // Preserve any historical saving transactions not linked to an existing goal.
  if (prevVersion < 4) {
    const goalIds = new Set(goals.map((g) => g.id));
    const unlinkedSavedTxs = transactions
      .filter((tx) => tx.type === 'saving' && (!tx.goalId || !goalIds.has(tx.goalId)))
      .reduce((s, tx) => s + tx.amount, 0);
    stashSaved = Math.max(0, Math.round((stashSaved + unlinkedSavedTxs) * 100) / 100);
  } else {
    stashSaved = Math.max(0, Math.round(stashSaved * 100) / 100);
  }

  return {
    version: CURRENT_VERSION,
    isDemo: forceNonDemo ? false : Boolean(rawData.isDemo),
    ...(typeof rawData.updatedAt === 'string' && rawData.updatedAt.trim() ? { updatedAt: rawData.updatedAt.trim() } : {}),
    stashSaved,
    settings: {
      theme: rawData.settings?.theme === 'light' ? 'light' : 'dark',
      currency: CURRENCY,
      payday
    },
    categories: sanitizeCategories(rawData.categories),
    goals,
    cardBalances: sanitizeCardBalances(rawData.cardBalances),
    months: sanitizeMonths(rawData.months),
    transactions
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const legacyRaw = localStorage.getItem(LEGACY_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        if (isPlainObject(legacy) && !legacy.isDemo && Array.isArray(legacy.transactions) && legacy.transactions.length > 0) {
          const migrated = normalizeState(legacy, { forceNonDemo: true });
          saveState(migrated);
          return migrated;
        }
      }
      const demo = createDemoState();
      saveState(demo);
      return demo;
    }
    const parsed = JSON.parse(raw);
    const normalized = normalizeState(parsed);
    if ((Number(parsed?.version) || 0) < CURRENT_VERSION) {
      saveState(normalized);
    }
    return normalized;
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
        balanceOffset: 0,
        liveBalance: false,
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
  a.download = `onyx-backup-${formatDateISO()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function parseImportedJSON(text) {
  const data = JSON.parse(text);
  if (!isPlainObject(data) || !Array.isArray(data.transactions) || !isPlainObject(data.months)) {
    throw new Error('Неверный формат файла резервной копии');
  }
  return normalizeState(data, { forceNonDemo: true });
}

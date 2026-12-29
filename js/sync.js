import { ensureMonthPlan, formatDateISO, normalizeState, uid } from './storage.js';
import { computeMonthMetrics, getCurrentPeriodKey } from './finance.js';

const SYNC_CFG_KEY = 'finflow_sync_cfg_v1';

export function loadSyncConfig() {
  try {
    const raw = localStorage.getItem(SYNC_CFG_KEY);
    if (!raw) return { url: '', anonKey: '', secret: '', lastSyncAt: null };
    const parsed = JSON.parse(raw);
    return {
      url: normalizeSupabaseUrl(parsed?.url || ''),
      anonKey: String(parsed?.anonKey || '').trim(),
      secret: String(parsed?.secret || '').trim(),
      lastSyncAt: parsed?.lastSyncAt || null
    };
  } catch {
    return { url: '', anonKey: '', secret: '', lastSyncAt: null };
  }
}

export function saveSyncConfig(cfg) {
  const clean = {
    url: normalizeSupabaseUrl(cfg?.url || ''),
    anonKey: String(cfg?.anonKey || '').trim(),
    secret: String(cfg?.secret || '').trim(),
    lastSyncAt: cfg?.lastSyncAt || null
  };
  if (typeof localStorage === 'undefined') return clean;
  try {
    localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(clean));
  } catch (err) {
    console.error('Failed to save sync config:', err);
  }
  return clean;
}

export function clearSyncConfig() {
  try {
    localStorage.removeItem(SYNC_CFG_KEY);
  } catch {
    // ignore
  }
}

export function normalizeSupabaseUrl(url) {
  return String(url || '')
    .trim()
    .replace(/\/rest\/v1\/?.*$/i, '')
    .replace(/\/+$/, '');
}

export function isSyncConfigured(cfg = loadSyncConfig()) {
  return Boolean(cfg && cfg.url && cfg.anonKey && cfg.secret);
}

export async function callSupabaseRpc(cfg, fnName, params = {}, fetchImpl = globalThis.fetch) {
  const baseUrl = normalizeSupabaseUrl(cfg.url);
  if (!baseUrl || !cfg.anonKey || !cfg.secret) {
    throw new Error('Заполните URL, ключ и секретный пароль');
  }

  const headers = {
    'Content-Type': 'application/json',
    apikey: cfg.anonKey
  };
  // Legacy anon JWT keys (eyJ...) also use Authorization Bearer; new sb_publishable_ keys use apikey only
  if (cfg.anonKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${cfg.anonKey}`;
  }

  let res;
  try {
    res = await fetchImpl(`${baseUrl}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ p_secret: cfg.secret, ...params })
    });
  } catch {
    throw new Error('Нет связи с Supabase');
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    const code = body?.code || '';
    const msg = body?.message || '';
    if (res.status === 401 || code === '28000' || msg.includes('Unauthorized')) {
      throw new Error('Неверный секретный пароль или anon key');
    }
    if (res.status === 404) {
      throw new Error(msg ? `404: ${msg}` : 'Функция не найдена (404) — проверьте Exposed schemas: public');
    }
    throw new Error(msg || `Ошибка Supabase (${res.status})`);
  }

  return body;
}

export async function pingSupabase(cfg, fetchImpl = globalThis.fetch) {
  return callSupabaseRpc(cfg, 'finflow_ping', {}, fetchImpl);
}

export async function testIngestSms(cfg, text, sender = 'Belarusbank', fetchImpl = globalThis.fetch) {
  return callSupabaseRpc(cfg, 'finflow_ingest_sms', { p_text: text, p_sender: sender }, fetchImpl);
}

const GENERIC_SMS_NOTES = new Set(['Оплата (Беларусбанк)', 'Зачисление (Беларусбанк)']);
const CROSS_SOURCE_DEDUPE_MS = 15 * 60 * 1000;
const SAME_SOURCE_DEDUPE_MS = 25 * 1000;

export function cleanSmsNote(rawNote, txType = 'expense') {
  let note = String(rawNote || '').trim();
  note = note.replace(/>[A-ZА-ЯЁ0-9\s._/-]+>[A-Z]{2}.*$/i, '');
  note = note.replace(/^(?:BYN|BR)\s+/i, '');
  note = note.replace(/["'`«»]/g, '');
  note = note.replace(/\s+/g, ' ').replace(/^[\s.,]+|[\s.,]+$/g, '').slice(0, 60);
  if (!note || /^KARTA\s*#/i.test(note)) {
    return txType === 'income' ? 'Зачисление (Беларусбанк)' : 'Оплата (Беларусбанк)';
  }
  return note;
}

export function normalizeMerchantKey(note) {
  const cleaned = cleanSmsNote(note);
  if (GENERIC_SMS_NOTES.has(cleaned)) return '';
  return cleaned.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '');
}

function detectSmsSource(sms) {
  if (sms.sender === 'ApplePay') return 'apple_pay';
  const raw = `${sms.raw_text || ''} ${sms.note || ''}`;
  const hasBankMarkers = (sms.card_balance !== null && sms.card_balance !== undefined)
    || /(OSTATOK|OST\.?|DOSTUPNO|MCC[:\s#]*\d{4}|DATA\s+\d{2}\.\d{2}\.\d{4}|>[A-ZА-ЯЁ0-9\s._/-]+>[A-Z]{2})/i.test(raw);
  if (!hasBankMarkers && /^(?:BYN|BR)\s+/i.test(String(sms.note || '').trim())) {
    return 'apple_pay';
  }
  return 'belarusbank_sms';
}

function merchantsMatch(keyA, keyB) {
  if (!keyA || !keyB || keyA.length < 4 || keyB.length < 4) return false;
  return keyA === keyB || keyA.includes(keyB) || keyB.includes(keyA);
}

function findDuplicateTransaction(transactions, incoming) {
  const inTs = incoming.smsCreatedAt ? Date.parse(incoming.smsCreatedAt) : NaN;
  const inKey = normalizeMerchantKey(incoming.note);
  const inHasBal = Number.isFinite(incoming.cardBalance);

  for (let i = transactions.length - 1; i >= 0; i--) {
    const tx = transactions[i];
    if (tx.smsId && tx.smsId === incoming.smsId) return tx;

    if (tx.type !== incoming.type) continue;
    if (Math.abs((Number(tx.amount) || 0) - incoming.amount) >= 0.005) continue;

    // Two bank SMS with different post-transaction balances are guaranteed distinct transactions
    const exHasBal = Number.isFinite(tx.cardBalance);
    if (inHasBal && exHasBal && Math.abs(tx.cardBalance - incoming.cardBalance) >= 0.005) {
      continue;
    }

    const exTs = tx.smsCreatedAt ? Date.parse(tx.smsCreatedAt) : NaN;
    const hasBothTs = Number.isFinite(inTs) && Number.isFinite(exTs);
    const diffMs = hasBothTs ? Math.abs(inTs - exTs) : NaN;

    const exKey = normalizeMerchantKey(tx.note);
    const sameMerchant = merchantsMatch(exKey, inKey);
    const differentSource = Boolean(tx.source && incoming.source && tx.source !== incoming.source);
    const oneHasBalance = inHasBal !== exHasBal;

    if (hasBothTs) {
      if (diffMs <= SAME_SOURCE_DEDUPE_MS) return tx;
      if (diffMs <= CROSS_SOURCE_DEDUPE_MS && (differentSource || oneHasBalance)) return tx;
    } else if (tx.date === incoming.date && (differentSource || oneHasBalance) && (sameMerchant || !exKey || !inKey)) {
      return tx;
    }
  }
  return null;
}

function parseIsoDateLocal(isoDate) {
  if (typeof isoDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date();
}

/**
 * Pure merge helper: imports pending bank SMS / Apple Pay items into `state` without duplicates,
 * enriches Apple Pay entries with MCC/merchant from delayed Belarusbank SMS, and automatically
 * reconciles `balanceOffset` to match authoritative bank `card_balance` (OSTATOK / DOSTUPNO).
 */
export function applyPendingSmsToState(state, pendingSms = []) {
  if (!Array.isArray(pendingSms) || pendingSms.length === 0) {
    return { importedCount: 0, enrichedCount: 0, balanceSynced: false, ackIds: [] };
  }

  const validCatIds = new Set((state.categories || []).map((c) => c.id));
  let importedCount = 0;
  let enrichedCount = 0;
  let balanceSynced = false;
  const ackIds = [];

  // Track the freshest authoritative bank card balance across this batch (including dup-enriching SMS)
  let latestBankBalance = null; // { balance, txDate, ts }

  for (const sms of pendingSms) {
    if (!sms || !sms.id) continue;
    ackIds.push(sms.id);

    const txDate = (typeof sms.tx_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sms.tx_date))
      ? sms.tx_date
      : formatDateISO(new Date());
    const smsCreatedAt = typeof sms.created_at === 'string' && sms.created_at.trim()
      ? sms.created_at.trim()
      : undefined;
    const smsTs = smsCreatedAt ? Date.parse(smsCreatedAt) : NaN;

    const rawBal = sms.card_balance;
    const parsedBal = (rawBal !== null && rawBal !== undefined && rawBal !== '') ? Number(rawBal) : NaN;
    const cardBalance = (Number.isFinite(parsedBal) && parsedBal >= 0)
      ? Math.round(parsedBal * 100) / 100
      : undefined;
    if (cardBalance !== undefined) {
      if (!latestBankBalance || !Number.isFinite(latestBankBalance.ts) || !Number.isFinite(smsTs) || smsTs >= latestBankBalance.ts) {
        latestBankBalance = { balance: cardBalance, txDate, ts: smsTs };
      }
    }

    const amt = Math.round((Number(sms.amount) || 0) * 100) / 100;
    if (amt <= 0) continue;

    const txType = sms.tx_type === 'income' ? 'income' : 'expense';
    const defaultCat = txType === 'income' ? 'other_inc' : 'other';
    const catId = validCatIds.has(sms.category_id) ? sms.category_id : defaultCat;
    const source = detectSmsSource(sms);
    const cleanNote = cleanSmsNote(sms.note, txType);

    const incoming = {
      smsId: sms.id,
      source,
      type: txType,
      amount: amt,
      categoryId: catId,
      date: txDate,
      note: cleanNote,
      smsCreatedAt,
      cardBalance
    };

    const dup = findDuplicateTransaction(state.transactions, incoming);
    if (dup) {
      // Enrich an existing Apple Pay entry when the richer Belarusbank SMS arrives second
      if (source === 'belarusbank_sms') {
        let didEnrich = false;
        if ((dup.categoryId === 'other' || dup.categoryId === 'other_inc') && catId !== defaultCat) {
          dup.categoryId = catId;
          didEnrich = true;
        }
        if (GENERIC_SMS_NOTES.has(dup.note) && !GENERIC_SMS_NOTES.has(cleanNote)) {
          dup.note = cleanNote;
          didEnrich = true;
        }
        if (cardBalance !== undefined && dup.cardBalance === undefined) {
          dup.cardBalance = cardBalance;
          didEnrich = true;
        }
        if (didEnrich) enrichedCount += 1;
      }
      continue;
    }

    state.transactions.push({
      id: uid('tx'),
      smsId: sms.id,
      source,
      type: txType,
      amount: amt,
      categoryId: catId,
      date: txDate,
      note: cleanNote,
      ...(smsCreatedAt ? { smsCreatedAt } : {}),
      ...(cardBalance !== undefined ? { cardBalance } : {})
    });

    importedCount += 1;
  }

  // Reconcile Onyx live balance against the bank's authoritative OSTATOK/DOSTUPNO figure
  if (latestBankBalance) {
    const periodKey = getCurrentPeriodKey(parseIsoDateLocal(latestBankBalance.txDate), state.settings?.payday);
    const plan = ensureMonthPlan(state, periodKey);
    const metrics = computeMonthMetrics(state, periodKey, parseIsoDateLocal(latestBankBalance.txDate));

    // If any transactions occurred strictly AFTER this bank SMS (e.g. a newer Apple Pay tap whose
    // bank SMS hasn't arrived yet), adjust the target balance for those newer entries.
    let targetBalance = latestBankBalance.balance;
    if (Number.isFinite(latestBankBalance.ts)) {
      for (const tx of metrics.monthTxs) {
        const txTs = tx.smsCreatedAt ? Date.parse(tx.smsCreatedAt) : NaN;
        if (Number.isFinite(txTs) && txTs > latestBankBalance.ts + 60 * 1000) {
          if (tx.type === 'expense' || tx.type === 'saving') targetBalance -= Number(tx.amount) || 0;
          else if (tx.type === 'income') targetBalance += Number(tx.amount) || 0;
        }
      }
    }
    targetBalance = Math.round(targetBalance * 100) / 100;

    const netCashflow = metrics.actualIncome - metrics.paidFixedBills - metrics.actualSaved - metrics.actualExpense;
    const nextOffset = Math.round((targetBalance - netCashflow) * 100) / 100;
    if (!plan.liveBalance || Math.abs((Number(plan.balanceOffset) || 0) - nextOffset) >= 0.01) {
      plan.liveBalance = true;
      plan.balanceOffset = nextOffset;
      balanceSynced = true;
    }
  }

  if (importedCount > 0 || enrichedCount > 0 || balanceSynced) {
    state.isDemo = false;
    state.updatedAt = new Date().toISOString();
  }

  return { importedCount, enrichedCount, balanceSynced, ackIds };
}

/**
 * Full two-way sync:
 * 1. Pulls cloud state + pending bank SMS from Supabase.
 * 2. Resolves state freshness (cloud vs local) without overwriting newer local edits.
 * 3. Imports pending SMS transactions cleanly without duplicates and reconciles bank card_balance.
 * 4. Pushes merged state and acknowledges processed SMS IDs.
 */
export async function syncWithSupabase(localState, cfg = loadSyncConfig(), fetchImpl = globalThis.fetch) {
  if (!isSyncConfigured(cfg)) {
    return { skipped: true, state: localState, importedCount: 0, enrichedCount: 0, balanceSynced: false, pulledFromCloud: false };
  }

  const pullRes = await callSupabaseRpc(cfg, 'finflow_pull', {}, fetchImpl);
  const cloudState = pullRes?.state && typeof pullRes.state === 'object' && Array.isArray(pullRes.state.transactions)
    ? normalizeState(pullRes.state)
    : null;
  const pendingSms = Array.isArray(pullRes?.pending_sms) ? pullRes.pending_sms : [];

  let workingState = structuredClone(localState);
  let pulledFromCloud = false;
  let needsPush = false;

  if (cloudState) {
    const localTs = Date.parse(localState.updatedAt || '') || 0;
    const cloudTs = Date.parse(cloudState.updatedAt || pullRes.updated_at || '') || 0;

    if (localState.isDemo && !cloudState.isDemo) {
      workingState = cloudState;
      pulledFromCloud = true;
    } else if (!cloudState.isDemo && cloudTs > localTs) {
      workingState = cloudState;
      pulledFromCloud = true;
    } else if (localTs > cloudTs && !localState.isDemo) {
      needsPush = true;
    }
  } else if (!localState.isDemo) {
    needsPush = true;
  }

  const { importedCount, enrichedCount, balanceSynced, ackIds } = applyPendingSmsToState(workingState, pendingSms);
  if (ackIds.length > 0 || importedCount > 0 || enrichedCount > 0 || balanceSynced) {
    needsPush = true;
  }

  if (needsPush) {
    workingState.updatedAt = workingState.updatedAt || new Date().toISOString();
    await callSupabaseRpc(
      cfg,
      'finflow_push',
      { p_state: workingState, p_ack_sms_ids: ackIds },
      fetchImpl
    );
  }

  const syncedAt = new Date().toISOString();
  saveSyncConfig({ ...cfg, lastSyncAt: syncedAt });

  return {
    skipped: false,
    state: workingState,
    importedCount,
    enrichedCount,
    balanceSynced,
    pulledFromCloud,
    syncedAt
  };
}

export async function pushStateToSupabase(localState, cfg = loadSyncConfig(), fetchImpl = globalThis.fetch) {
  if (!isSyncConfigured(cfg) || localState.isDemo) return false;
  localState.updatedAt = new Date().toISOString();
  await callSupabaseRpc(
    cfg,
    'finflow_push',
    { p_state: localState, p_ack_sms_ids: [] },
    fetchImpl
  );
  saveSyncConfig({ ...cfg, lastSyncAt: new Date().toISOString() });
  return true;
}

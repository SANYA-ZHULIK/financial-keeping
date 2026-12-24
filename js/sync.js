import { formatDateISO, uid } from './storage.js';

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

/**
 * Pure merge helper: imports pending bank SMS items into `state` without duplicates.
 * Returns { importedCount, ackIds }.
 */
export function applyPendingSmsToState(state, pendingSms = []) {
  if (!Array.isArray(pendingSms) || pendingSms.length === 0) {
    return { importedCount: 0, ackIds: [] };
  }

  const existingSmsIds = new Set(
    (state.transactions || []).map((tx) => tx.smsId).filter(Boolean)
  );
  const validCatIds = new Set((state.categories || []).map((c) => c.id));

  let importedCount = 0;
  const ackIds = [];

  for (const sms of pendingSms) {
    if (!sms || !sms.id) continue;
    ackIds.push(sms.id);

    if (existingSmsIds.has(sms.id)) continue;

    const amt = Math.round((Number(sms.amount) || 0) * 100) / 100;
    if (amt <= 0) continue;

    const txType = sms.tx_type === 'income' ? 'income' : 'expense';
    const defaultCat = txType === 'income' ? 'other_inc' : 'other';
    const catId = validCatIds.has(sms.category_id) ? sms.category_id : defaultCat;
    const txDate = (typeof sms.tx_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sms.tx_date))
      ? sms.tx_date
      : formatDateISO(new Date());

    state.transactions.push({
      id: uid('tx'),
      smsId: sms.id,
      source: sms.sender === 'ApplePay' ? 'apple_pay' : 'belarusbank_sms',
      type: txType,
      amount: amt,
      categoryId: catId,
      date: txDate,
      note: String(sms.note || '').trim() || (txType === 'income' ? 'Зачисление (Беларусбанк)' : 'Оплата (Беларусбанк)')
    });

    existingSmsIds.add(sms.id);
    importedCount += 1;
  }

  if (importedCount > 0) {
    state.isDemo = false;
    state.updatedAt = new Date().toISOString();
  }

  return { importedCount, ackIds };
}

/**
 * Full two-way sync:
 * 1. Pulls cloud state + pending bank SMS from Supabase.
 * 2. Resolves state freshness (cloud vs local) without overwriting newer local edits.
 * 3. Imports pending SMS transactions cleanly without duplicates.
 * 4. Pushes merged state and acknowledges processed SMS IDs.
 */
export async function syncWithSupabase(localState, cfg = loadSyncConfig(), fetchImpl = globalThis.fetch) {
  if (!isSyncConfigured(cfg)) {
    return { skipped: true, state: localState, importedCount: 0, pulledFromCloud: false };
  }

  const pullRes = await callSupabaseRpc(cfg, 'finflow_pull', {}, fetchImpl);
  const cloudState = pullRes?.state && typeof pullRes.state === 'object' && Array.isArray(pullRes.state.transactions)
    ? pullRes.state
    : null;
  const pendingSms = Array.isArray(pullRes?.pending_sms) ? pullRes.pending_sms : [];

  let workingState = localState;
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

  const { importedCount, ackIds } = applyPendingSmsToState(workingState, pendingSms);
  if (ackIds.length > 0) {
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

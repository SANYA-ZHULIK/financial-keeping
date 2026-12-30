import { formatDateISO, normalizeState, uid } from './storage.js';
import { computeMonthMetrics, ensurePeriodPlan, getCurrentPeriodKey } from './finance.js';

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

export async function callSupabaseRpc(cfg, fnName, params = {}, fetchImpl = globalThis.fetch, options = {}) {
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

  const fetchOpts = {
    method: 'POST',
    headers,
    body: JSON.stringify({ p_secret: cfg.secret, ...params })
  };
  if (options?.keepalive) {
    fetchOpts.keepalive = true;
  }

  let res;
  try {
    res = await fetchImpl(`${baseUrl}/rest/v1/rpc/${fnName}`, fetchOpts);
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

const GENERIC_SMS_NOTES = new Set([
  'Оплата (Беларусбанк)',
  'Зачисление (Беларусбанк)',
  'Оплата (Белагропромбанк)',
  'Зачисление (Белагропромбанк)'
]);
const CROSS_SOURCE_DEDUPE_MS = 15 * 60 * 1000;
const SAME_SOURCE_DEDUPE_MS = 25 * 1000;

const DECLINED_SMS_RE = /(OTKAZ|ОТКАЗ|OTKLON|ОТКЛОН|NEDOSTATOCHNO|НЕДОСТАТОЧНО|NE VYPOLN|НЕ ВЫПОЛН|PREVYSHEN LIMIT|ПРЕВЫШЕН ЛИМИТ|NEVERN[A-Z]*\s+PIN|НЕВЕРН[А-ЯЁ]*\s+(?:PIN|ПИН))/i;
const STRICT_BAL_RE = /(?:^|[^a-zа-яё0-9])(?:OSTATOK|OST\.|DOSTUPNO|BALANS|ОСТАТОК|ОСТ\.|ДОСТУПНО|БАЛАНС)[:\s]*(?:BYN|BR)?[ \t]*(-?(?:\d{1,3}(?:[ \t]\d{3})+|\d+)(?:[.,]\d{1,2})?)(?:[ \t]*(BYN|BR|БР|USD|EUR|RUB|RUR|PLN|GBP|CHF|CNY))?/i;
const BAL_TAIL_RE = /(?:^|[^a-zа-яё0-9])(?:OSTATOK|OST\.|DOSTUPNO|BALANS|ОСТАТОК|ОСТ\.|ДОСТУПНО|БАЛАНС)[\s\S]*$/i;

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function detectBankName(sms) {
  const hay = `${sms?.sender || ''} ${sms?.raw_text || ''} ${sms?.note || ''}`.toUpperCase();
  if (/(BELAPB|BAPB|BELAGRO|БЕЛАГРО)/.test(hay)) {
    return 'Белагропромбанк';
  }
  return 'Беларусбанк';
}

export function cleanSmsNote(rawNote, txType = 'expense', bankName = 'Беларусбанк') {
  let note = String(rawNote || '').trim();
  note = note.replace(/>[A-ZА-ЯЁ0-9\s._/-]+>[A-Z]{2,3}.*$/i, '');
  note = note.replace(/^(?:BYN|BR)\s+/i, '');
  note = note.replace(/["'`«»]/g, '');
  note = note.replace(/\s+/g, ' ').replace(/^[\s.,]+|[\s.,]+$/g, '').slice(0, 60);
  if (!note || /^(?:KARTA\s*#|SUMMA\s+\d|СУММА\s+\d)/i.test(note)) {
    return txType === 'income' ? `Зачисление (${bankName})` : `Оплата (${bankName})`;
  }
  return note;
}

export function normalizeMerchantKey(note) {
  const cleaned = cleanSmsNote(note);
  if (GENERIC_SMS_NOTES.has(cleaned)) return '';
  return cleaned.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '');
}

export function extractCardLast4(sms) {
  if (typeof sms?.card_last4 === 'string' && /^\d{4}$/.test(sms.card_last4.trim())) {
    return sms.card_last4.trim();
  }
  const raw = String(sms?.raw_text || '');
  const m = raw.match(/(?:KARTA|КАРТА|CARD)\s*#?\s*\*?(\d{4})(?:\D|$)/i);
  return m ? m[1] : undefined;
}

export function extractBankOpAt(sms) {
  if (typeof sms?.op_at === 'string' && sms.op_at.trim() && Number.isFinite(Date.parse(sms.op_at))) {
    return new Date(Date.parse(sms.op_at)).toISOString();
  }
  const raw = String(sms?.raw_text || '').replace(/\u00A0/g, ' ');
  let m = raw.match(/(?:DATA|ДАТА)[:\s]+(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/i);
  if (!m) {
    m = raw.match(/(?:^|\D)(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  }
  if (!m) return undefined;
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  const yyyy = Number(m[3]);
  const hh = m[4] !== undefined ? Number(m[4]) : 12;
  const min = m[5] !== undefined ? Number(m[5]) : 0;
  const sec = m[6] !== undefined ? Number(m[6]) : 0;
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || hh > 23 || min > 59 || sec > 59) return undefined;
  const pad = (n) => String(n).padStart(2, '0');
  // Belarusbank & Belagroprombank SMS timestamps are always Europe/Minsk (UTC+3, no DST)
  const isoMinsk = `${yyyy}-${pad(mm)}-${pad(dd)}T${pad(hh)}:${pad(min)}:${pad(sec)}+03:00`;
  const parsed = Date.parse(isoMinsk);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

export function extractSafeCardBalance(sms) {
  const rawText = typeof sms?.raw_text === 'string' ? sms.raw_text.replace(/\u00A0/g, ' ').trim() : '';
  if (rawText) {
    const m = rawText.match(STRICT_BAL_RE);
    if (!m) return undefined;
    const cur = m[2] ? m[2].toUpperCase() : '';
    if (cur && cur !== 'BYN' && cur !== 'BR' && cur !== 'БР') {
      return undefined;
    }
    const parsed = Number(m[1].replace(/[ \t]+/g, '').replace(',', '.'));
    return Number.isFinite(parsed) ? round2(parsed) : undefined;
  }

  const rawBal = sms?.card_balance;
  const parsedBal = (rawBal !== null && rawBal !== undefined && rawBal !== '') ? Number(rawBal) : NaN;
  return Number.isFinite(parsedBal) ? round2(parsedBal) : undefined;
}

function extractSafeAmount(sms, cardBalance) {
  const rawAmt = round2(Number(sms?.amount) || 0);
  if (rawAmt <= 0) return 0;

  const rawText = typeof sms?.raw_text === 'string' ? sms.raw_text.replace(/\u00A0/g, ' ').trim() : '';
  if (!rawText) return rawAmt;

  // Guard against older SQL versions that extracted OSTATOK as transaction amount on foreign-currency
  // ("Oplata 9.99 USD ... Ostatok 1250.40 BYN") or balance-only SMS.
  const beforeBal = rawText.replace(BAL_TAIL_RE, '');
  if (beforeBal.length < rawText.length && cardBalance !== undefined && Math.abs(rawAmt - cardBalance) < 0.005) {
    const hasBynAmountBeforeBal = /(?:SUMMA|СУММА)[:\s]*(?:BYN|BR)?[ \t]*\d|(?:BYN|BR)\b|\b\d+(?:[.,]\d{1,2})?[ \t]*(?:BYN|BR|БР)/i.test(beforeBal);
    if (!hasBynAmountBeforeBal) {
      return 0;
    }
  }
  return rawAmt;
}

function isDeclinedSms(sms) {
  const rawText = String(sms?.raw_text || '');
  return Boolean(rawText && DECLINED_SMS_RE.test(rawText));
}

function detectSmsSource(sms, cardLast4, cardBalance) {
  if (sms.sender === 'ApplePay') return 'apple_pay';
  const raw = `${sms.raw_text || ''} ${sms.note || ''}`;
  const hasBankMarkers = (cardBalance !== undefined)
    || Boolean(cardLast4)
    || /(OSTATOK|OST\.|DOSTUPNO|MCC[:\s#]*\d{4}|DATA\s+\d{2}\.\d{2}\.\d{4}|>[A-ZА-ЯЁ0-9\s._/-]+>[A-Z]{2,3})/i.test(raw);
  if (!hasBankMarkers && /^(?:BYN|BR)\s+/i.test(String(sms.note || '').trim())) {
    return 'apple_pay';
  }
  if (detectBankName(sms) === 'Белагропромбанк') {
    return 'belagroprombank_sms';
  }
  return 'belarusbank_sms';
}

function isBankSource(source) {
  return source === 'belarusbank_sms' || source === 'belagroprombank_sms';
}

function merchantsMatch(keyA, keyB) {
  if (!keyA || !keyB || keyA.length < 4 || keyB.length < 4) return false;
  return keyA === keyB || keyA.includes(keyB) || keyB.includes(keyA);
}

function findDuplicateTransaction(transactions, incoming) {
  const inTs = incoming.effectiveTs;
  const inKey = normalizeMerchantKey(incoming.note);
  const inHasBal = Number.isFinite(incoming.cardBalance);

  for (let i = transactions.length - 1; i >= 0; i--) {
    const tx = transactions[i];
    if (tx.smsId && tx.smsId === incoming.smsId) return { tx, sameSmsId: true };

    if (tx.type !== incoming.type) continue;
    if (Math.abs((Number(tx.amount) || 0) - incoming.amount) >= 0.005) continue;

    // Transactions from two different cards are NEVER duplicates
    if (tx.cardLast4 && incoming.cardLast4 && tx.cardLast4 !== incoming.cardLast4) {
      continue;
    }

    // Two bank SMS with different post-transaction balances on the same card are distinct operations
    const exHasBal = Number.isFinite(tx.cardBalance);
    if (inHasBal && exHasBal && Math.abs(tx.cardBalance - incoming.cardBalance) >= 0.005) {
      continue;
    }

    const exRawTs = tx.opAt || tx.smsCreatedAt;
    const exTs = exRawTs ? Date.parse(exRawTs) : NaN;
    const hasBothTs = Number.isFinite(inTs) && Number.isFinite(exTs);
    const diffMs = hasBothTs ? Math.abs(inTs - exTs) : NaN;

    const exKey = normalizeMerchantKey(tx.note);
    const sameMerchant = merchantsMatch(exKey, inKey);
    const differentSource = Boolean(tx.source && incoming.source && tx.source !== incoming.source);
    const oneHasBalance = inHasBal !== exHasBal;
    const involvesApplePay = tx.source === 'apple_pay' || incoming.source === 'apple_pay' || oneHasBalance;

    if (hasBothTs) {
      if (diffMs <= SAME_SOURCE_DEDUPE_MS) return { tx, sameSmsId: false };
      if (diffMs <= CROSS_SOURCE_DEDUPE_MS && involvesApplePay && (differentSource || oneHasBalance)) {
        return { tx, sameSmsId: false };
      }
    } else if (tx.date === incoming.date && involvesApplePay && (differentSource || oneHasBalance) && (sameMerchant || !exKey || !inKey)) {
      return { tx, sameSmsId: false };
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

function resolveTxDate(sms, opAt) {
  if (opAt) {
    // Convert UTC ISO back to Europe/Minsk (+3h) calendar date
    const minskMs = Date.parse(opAt) + 3 * 60 * 60 * 1000;
    if (Number.isFinite(minskMs)) {
      const d = new Date(minskMs);
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }
  }
  if (typeof sms?.tx_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sms.tx_date)) {
    return sms.tx_date;
  }
  return formatDateISO(new Date());
}

/**
 * Pure merge helper: imports pending bank SMS (Belarusbank, Belagroprombank) & Apple Pay items
 * into `state` without duplicates, enriches Apple Pay entries with MCC/merchant/card info from
 * delayed bank SMS, and reconciles per-card balance drift (`state.cardBalances[cardLast4]`) so
 * multiple cards and cash never overwrite each other.
 */
export function applyPendingSmsToState(state, pendingSms = []) {
  if (!Array.isArray(pendingSms) || pendingSms.length === 0) {
    return { importedCount: 0, enrichedCount: 0, balanceSynced: false, ackIds: [] };
  }

  if (!state.cardBalances || typeof state.cardBalances !== 'object') {
    state.cardBalances = {};
  }

  const validCatIds = new Set((state.categories || []).map((c) => c.id));
  let importedCount = 0;
  let enrichedCount = 0;
  let balanceSynced = false;
  const ackIds = [];

  // Pre-parse and sort chronologically by real bank opAt (falling back to sms.created_at)
  const prepared = [];
  for (let idx = 0; idx < pendingSms.length; idx++) {
    const sms = pendingSms[idx];
    if (!sms || !sms.id) continue;
    ackIds.push(sms.id);

    if (isDeclinedSms(sms)) continue;

    const cardLast4 = extractCardLast4(sms);
    const opAt = extractBankOpAt(sms);
    const smsCreatedAt = typeof sms.created_at === 'string' && sms.created_at.trim()
      ? sms.created_at.trim()
      : undefined;
    const effectiveOpAt = opAt || smsCreatedAt;
    const effectiveTs = effectiveOpAt ? Date.parse(effectiveOpAt) : NaN;
    const cardBalance = extractSafeCardBalance(sms);
    const amt = extractSafeAmount(sms, cardBalance);
    const txDate = resolveTxDate(sms, opAt);

    prepared.push({
      sms,
      idx,
      cardLast4,
      opAt,
      smsCreatedAt,
      effectiveOpAt,
      effectiveTs,
      cardBalance,
      amt,
      txDate
    });
  }

  prepared.sort((a, b) => {
    const aOk = Number.isFinite(a.effectiveTs);
    const bOk = Number.isFinite(b.effectiveTs);
    if (aOk && bOk && a.effectiveTs !== b.effectiveTs) return a.effectiveTs - b.effectiveTs;
    return a.idx - b.idx;
  });

  for (const item of prepared) {
    const { sms, cardLast4, opAt, smsCreatedAt, effectiveOpAt, effectiveTs, cardBalance, amt, txDate } = item;
    const txType = sms.tx_type === 'income' ? 'income' : 'expense';
    const bankName = detectBankName(sms);
    const source = detectSmsSource(sms, cardLast4, cardBalance);
    const defaultCat = txType === 'income' ? 'other_inc' : 'other';
    const catId = validCatIds.has(sms.category_id) ? sms.category_id : defaultCat;
    const cleanNote = cleanSmsNote(sms.note, txType, bankName);

    let wasNewlyImported = false;
    let sameSmsId = false;
    let signedDelta = 0;

    if (amt > 0) {
      signedDelta = txType === 'income' ? amt : -amt;
      const incoming = {
        smsId: sms.id,
        source,
        type: txType,
        amount: amt,
        categoryId: catId,
        date: txDate,
        note: cleanNote,
        smsCreatedAt,
        opAt,
        effectiveTs,
        cardLast4,
        cardBalance
      };

      const dupMatch = findDuplicateTransaction(state.transactions, incoming);
      if (dupMatch) {
        const { tx: dup } = dupMatch;
        sameSmsId = dupMatch.sameSmsId;
        if (!sameSmsId && isBankSource(source)) {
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
          if (cardLast4 && !dup.cardLast4) {
            dup.cardLast4 = cardLast4;
            didEnrich = true;
          }
          if (opAt && !dup.opAt) {
            dup.opAt = opAt;
            didEnrich = true;
          }
          if (didEnrich) enrichedCount += 1;
        }
      } else {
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
          ...(opAt ? { opAt } : {}),
          ...(cardLast4 ? { cardLast4 } : {}),
          ...(cardBalance !== undefined ? { cardBalance } : {})
        });
        importedCount += 1;
        wasNewlyImported = true;
      }
    }

    // Never re-reconcile a re-delivered identical smsId
    if (sameSmsId) continue;

    // Per-card authoritative balance drift reconciliation:
    // Each card (#1234 Belarusbank, #7614 Belagroprombank, etc.) tracks its own anchor balance,
    // so an SMS from card B NEVER overwrites the balance of card A or cash.
    if (cardBalance !== undefined) {
      const cardKey = cardLast4 || 'default';
      const opDateLocal = parseIsoDateLocal(txDate);
      const periodKey = getCurrentPeriodKey(opDateLocal, state.settings?.payday);
      const plan = ensurePeriodPlan(state, periodKey, opDateLocal);
      const prev = state.cardBalances[cardKey];
      const prevOpTs = prev?.opAt ? Date.parse(prev.opAt) : NaN;
      const manualSyncTs = plan.lastManualSyncAt ? Date.parse(plan.lastManualSyncAt) : NaN;
      const anchorOpAt = effectiveOpAt || new Date().toISOString();
      const anchorOpTs = Date.parse(anchorOpAt);
      const nowIso = new Date().toISOString();

      if (prev && Number.isFinite(anchorOpTs) && Number.isFinite(prevOpTs) && anchorOpTs < prevOpTs) {
        // Delayed / out-of-order SMS from BEFORE this card's already-anchored newer balance:
        // keep the newer card anchor and neutralize balanceOffset if this historical tx was just imported.
        if (wasNewlyImported && plan.liveBalance && signedDelta !== 0) {
          plan.balanceOffset = round2((Number(plan.balanceOffset) || 0) - signedDelta);
          balanceSynced = true;
        }
      } else if (prev && Number.isFinite(anchorOpTs) && Number.isFinite(prevOpTs) && anchorOpTs === prevOpTs) {
        // Exact same operation timestamp already anchored — nothing to adjust.
      } else if (!prev) {
        // First time seeing this card
        const hasOtherCards = Object.keys(state.cardBalances).length > 0;
        const hasExistingBalance = Boolean(plan.liveBalance) || Math.abs(Number(plan.balanceOffset) || 0) >= 0.01;

        if (!hasOtherCards && !hasExistingBalance && !Number.isFinite(manualSyncTs)) {
          // Fresh single-card initialization: anchor live balance directly to this card's OSTATOK
          const metrics = computeMonthMetrics(state, periodKey, opDateLocal);
          const netCashflow = metrics.actualIncome - metrics.actualSaved - metrics.actualExpense;
          plan.liveBalance = true;
          plan.balanceOffset = round2(cardBalance - netCashflow);
          balanceSynced = true;
        }

        state.cardBalances[cardKey] = {
          balance: cardBalance,
          opAt: anchorOpAt,
          updatedAt: nowIso
        };
      } else {
        // Known card advancing forward chronologically: reconcile ONLY this card's exact drift
        const manualSyncAfterPrev = Number.isFinite(manualSyncTs) && (!Number.isFinite(prevOpTs) || prevOpTs < manualSyncTs);
        if (!manualSyncAfterPrev) {
          const actualCardDelta = round2(cardBalance - prev.balance);
          const accountedDelta = amt > 0 ? signedDelta : 0;
          const drift = round2(actualCardDelta - accountedDelta);

          if (Math.abs(drift) >= 0.01) {
            if (!plan.liveBalance) {
              // Convert to liveBalance cleanly without jumping by plannedIncome
              const curMetrics = computeMonthMetrics(state, periodKey, opDateLocal);
              const netCashflow = curMetrics.actualIncome - curMetrics.actualSaved - curMetrics.actualExpense;
              plan.liveBalance = true;
              plan.balanceOffset = round2(curMetrics.currentBalance - netCashflow);
            }
            plan.balanceOffset = round2((Number(plan.balanceOffset) || 0) + drift);
            balanceSynced = true;
          }
        }

        state.cardBalances[cardKey] = {
          balance: cardBalance,
          opAt: anchorOpAt,
          updatedAt: nowIso
        };
      }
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
 * 2. Resolves state freshness (cloud vs latest local) without overwriting newer local edits.
 * 3. Imports pending SMS transactions cleanly without duplicates and reconciles per-card drift.
 * 4. Pushes merged state and acknowledges processed SMS IDs.
 */
export async function syncWithSupabase(localState, cfg = loadSyncConfig(), fetchImpl = globalThis.fetch, options = {}) {
  if (!isSyncConfigured(cfg)) {
    return { skipped: true, state: localState, importedCount: 0, enrichedCount: 0, balanceSynced: false, pulledFromCloud: false, pendingSms: [] };
  }

  const pullRes = await callSupabaseRpc(cfg, 'finflow_pull', {}, fetchImpl);
  const cloudState = pullRes?.state && typeof pullRes.state === 'object' && Array.isArray(pullRes.state.transactions)
    ? normalizeState(pullRes.state)
    : null;
  const pendingSms = Array.isArray(pullRes?.pending_sms) ? pullRes.pending_sms : [];

  // Re-read the freshest local state after the network round-trip so concurrent user edits are never lost
  const latestLocal = typeof options?.getLatestLocalState === 'function'
    ? options.getLatestLocalState()
    : localState;

  let workingState = structuredClone(latestLocal);
  let pulledFromCloud = false;
  let needsPush = false;

  if (cloudState) {
    const localTs = Date.parse(latestLocal.updatedAt || '') || 0;
    const cloudTs = Date.parse(cloudState.updatedAt || pullRes.updated_at || '') || 0;

    if (latestLocal.isDemo && !cloudState.isDemo) {
      workingState = cloudState;
      pulledFromCloud = true;
    } else if (!cloudState.isDemo && cloudTs > localTs) {
      workingState = cloudState;
      pulledFromCloud = true;
    } else if (localTs > cloudTs && !latestLocal.isDemo) {
      needsPush = true;
    }
  } else if (!latestLocal.isDemo) {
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
    pendingSms,
    syncedAt
  };
}

export async function pushStateToSupabase(localState, cfg = loadSyncConfig(), fetchImpl = globalThis.fetch, options = {}) {
  if (!isSyncConfigured(cfg) || localState.isDemo) return false;
  localState.updatedAt = localState.updatedAt || new Date().toISOString();
  await callSupabaseRpc(
    cfg,
    'finflow_push',
    { p_state: localState, p_ack_sms_ids: [] },
    fetchImpl,
    options
  );
  saveSyncConfig({ ...cfg, lastSyncAt: new Date().toISOString() });
  return true;
}

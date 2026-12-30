import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createEmptyState, ensureMonthPlan, normalizeState } from '../js/storage.js';
import { computeMonthMetrics } from '../js/finance.js';
import { applyPendingSmsToState, cleanSmsNote, syncWithSupabase } from '../js/sync.js';

describe('Supabase SMS import and two-way sync', () => {
  it('imports pending Belarusbank SMS items once and deduplicates repeat IDs', () => {
    const state = createEmptyState();
    const pending = [
      {
        id: 'sms-1',
        tx_type: 'expense',
        amount: 24.8,
        category_id: 'groceries',
        note: 'EVROOPT MINSK',
        tx_date: '2026-12-24'
      },
      {
        id: 'sms-2',
        tx_type: 'income',
        amount: 2500,
        category_id: 'salary',
        note: 'Зачисление (Беларусбанк)',
        tx_date: '2026-12-24'
      }
    ];

    const first = applyPendingSmsToState(state, pending);
    assert.equal(first.importedCount, 2);
    assert.deepEqual(first.ackIds, ['sms-1', 'sms-2']);
    assert.equal(state.transactions.length, 2);
    assert.equal(state.transactions[0].amount, 24.8);
    assert.equal(state.transactions[0].categoryId, 'groceries');
    assert.equal(state.transactions[1].type, 'income');

    // Repeating the same SMS IDs must not create duplicate transactions
    const second = applyPendingSmsToState(state, pending);
    assert.equal(second.importedCount, 0);
    assert.equal(state.transactions.length, 2);
  });

  it('deduplicates Apple Pay + delayed Belarusbank SMS for the same card payment and enriches MCC category', () => {
    const state = createEmptyState();

    // First: Apple Pay notification (even with messy BYN prefix and default sender)
    const first = applyPendingSmsToState(state, [
      {
        id: 'uuid-apple-1',
        sender: 'ApplePay',
        tx_type: 'expense',
        amount: 14.9,
        category_id: 'other',
        note: 'BYN Shop "poni Skoriny 2a',
        tx_date: '2026-12-27',
        created_at: '2026-12-27T15:10:00.000Z'
      }
    ]);
    assert.equal(first.importedCount, 1);
    assert.equal(state.transactions.length, 1);
    assert.equal(state.transactions[0].note, 'Shop poni Skoriny 2a');
    assert.equal(state.transactions[0].categoryId, 'other');

    // Reload round-trip via normalizeState must preserve smsId, source, and smsCreatedAt
    const reloaded = normalizeState(state);
    assert.equal(reloaded.transactions[0].smsId, 'uuid-apple-1');
    assert.equal(reloaded.transactions[0].source, 'apple_pay');
    assert.equal(reloaded.transactions[0].smsCreatedAt, '2026-12-27T15:10:00.000Z');

    // Second: Belarusbank SMS arrives 6 minutes later for the exact same 14.90 BYN purchase with MCC groceries
    const second = applyPendingSmsToState(reloaded, [
      {
        id: 'uuid-bank-2',
        sender: 'Belarusbank',
        raw_text: "KARTA #1234 OPLATA 14.90 BYN DATA 27.12.2026 18:10:05 SHOP 'PONI SKORINY 2A'>NOVOGRUDOK>BY MCC:5411 OSTATOK 500.00 BYN",
        tx_type: 'expense',
        amount: 14.9,
        category_id: 'groceries',
        note: "SHOP 'PONI SKORINY 2A'>NOVOGRUDOK>BY",
        card_balance: 500,
        tx_date: '2026-12-27',
        created_at: '2026-12-27T15:16:00.000Z'
      }
    ]);

    assert.equal(second.importedCount, 0);
    assert.deepEqual(second.ackIds, ['uuid-bank-2']);
    assert.equal(reloaded.transactions.length, 1);
    // Upgraded category from MCC!
    assert.equal(reloaded.transactions[0].categoryId, 'groceries');
  });

  it('deduplicates concurrent Apple Pay + Belarusbank SMS arriving in the same pending batch and preserves distinct repeat purchases', () => {
    const state = createEmptyState();
    const res = applyPendingSmsToState(state, [
      {
        id: 'batch-1',
        sender: 'Belarusbank',
        tx_type: 'expense',
        amount: 14.9,
        category_id: 'other',
        note: 'BYN Shop "poni Skoriny 2a',
        tx_date: '2026-12-27',
        created_at: '2026-12-27T15:10:00.000Z'
      },
      {
        id: 'batch-2',
        sender: 'Belarusbank',
        raw_text: "SHOP 'PONI SKORINY 2A'>NOVOGRUDOK>BY MCC:5411 OSTATOK 400.00 BYN",
        tx_type: 'expense',
        amount: 14.9,
        category_id: 'groceries',
        note: "SHOP 'PONI SKORINY 2A'>NOVOGRUDOK>BY",
        card_balance: 400,
        tx_date: '2026-12-27',
        created_at: '2026-12-27T15:10:02.000Z'
      },
      // Legitimate separate purchase 30 minutes later at a different place for same amount
      {
        id: 'batch-3',
        sender: 'Belarusbank',
        raw_text: 'COFIX>MINSK>BY OSTATOK 385.10 BYN',
        tx_type: 'expense',
        amount: 14.9,
        category_id: 'cafes',
        note: 'COFIX>MINSK>BY',
        card_balance: 385.1,
        tx_date: '2026-12-27',
        created_at: '2026-12-27T15:40:00.000Z'
      }
    ]);

    assert.equal(res.importedCount, 2);
    assert.deepEqual(res.ackIds, ['batch-1', 'batch-2', 'batch-3']);
    assert.equal(state.transactions.length, 2);
    assert.equal(state.transactions[0].categoryId, 'groceries');
    assert.equal(state.transactions[1].note, 'COFIX');
    assert.equal(cleanSmsNote("SHOP 'PONI SKORINY 2A'>NOVOGRUDOK>BY"), 'SHOP PONI SKORINY 2A');
  });

  it('pulls pending SMS, merges into state, and pushes ack IDs back to Supabase', async () => {
    const local = createEmptyState();
    local.updatedAt = '2026-12-24T10:00:00.000Z';

    const calls = [];
    const mockFetch = async (url, opts) => {
      const payload = JSON.parse(opts.body);
      calls.push({ url, payload });
      if (url.endsWith('/finflow_pull')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            state: null,
            pending_sms: [
              {
                id: 'uuid-sms-99',
                tx_type: 'expense',
                amount: 9.5,
                category_id: 'cafes',
                note: 'COFIX',
                tx_date: '2026-12-24'
              }
            ]
          })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true })
      };
    };

    const res = await syncWithSupabase(
      local,
      { url: 'https://demo.supabase.co', anonKey: 'anon-key', secret: 'my-secret-123' },
      mockFetch
    );

    assert.equal(res.importedCount, 1);
    assert.equal(res.state.transactions.length, 1);
    assert.equal(calls.length, 2);
    assert.ok(calls[0].url.endsWith('/rest/v1/rpc/finflow_pull'));
    assert.ok(calls[1].url.endsWith('/rest/v1/rpc/finflow_push'));
    assert.deepEqual(calls[1].payload.p_ack_sms_ids, ['uuid-sms-99']);
  });

  it('auto-heals per-card drift on an anchored card without overwriting another card or cash balance', () => {
    const state = createEmptyState();
    state.settings.payday = 20;
    const plan = ensureMonthPlan(state, '2026-12');
    plan.liveBalance = true;
    plan.balanceOffset = 900; // e.g. 800 on Belarusbank #1234 + 100 cash
    state.cardBalances = {
      '1234': { balance: 800, opAt: '2026-12-28T08:00:00.000Z', updatedAt: '2026-12-28T08:00:00.000Z' }
    };

    // Uncaptured 32.50 fee happened on #1234, then a 25.00 purchase arrives with OSTATOK 742.50
    const res = applyPendingSmsToState(state, [
      {
        id: 'sms-bal-1',
        sender: 'Belarusbank',
        raw_text: 'KARTA #1234 OPLATA 25.00 BYN DATA 28.12.2026 12:00:00 EVROOPT OSTATOK 742.50 BYN',
        tx_type: 'expense',
        amount: 25,
        category_id: 'groceries',
        note: 'EVROOPT',
        card_balance: 742.5,
        tx_date: '2026-12-28',
        created_at: '2026-12-28T09:00:00.000Z'
      }
    ]);

    assert.equal(res.importedCount, 1);
    assert.equal(res.balanceSynced, true);
    const m = computeMonthMetrics(state, '2026-12', new Date(2026, 11, 28));
    // 800 -> 742.50 on #1234 (-57.50 total) + untouched 100 cash = 842.50!
    assert.equal(m.currentBalance, 842.5);
    assert.equal(state.cardBalances['1234'].balance, 742.5);
  });

  it('tracks Belarusbank (#1234) and Belagroprombank (#7614) cards independently so 0.59 BYN on #7614 never wipes total balance', () => {
    const state = createEmptyState();
    state.settings.payday = 1;
    const plan = ensureMonthPlan(state, '2026-12');
    plan.liveBalance = true;
    // Total across both cards on Dec 27: 500.00 on Belarusbank #1234 + 27.58 on Belagro #7614 = 527.58
    plan.balanceOffset = 527.58;
    state.cardBalances = {
      '1234': { balance: 500, opAt: '2026-12-26T10:00:00.000Z', updatedAt: '2026-12-26T10:00:00.000Z' },
      '7614': { balance: 27.58, opAt: '2026-12-26T09:33:07.000Z', updatedAt: '2026-12-26T09:33:07.000Z' }
    };

    const res = applyPendingSmsToState(state, [
      {
        id: 'bapb-1',
        sender: 'BELAPB.BY',
        raw_text: 'OPLATA 20.46 BYN KARTA #7614 DATA 27.12.2026 23:38:05 AZS N57>NOVOGRUDOK>BY OSTATOK 7.12 BYN',
        tx_type: 'expense',
        amount: 20.46,
        category_id: 'transport',
        note: 'AZS N57>NOVOGRUDOK>BY',
        card_balance: 7.12,
        tx_date: '2026-12-27',
        created_at: '2026-12-27T20:39:00.000Z'
      },
      {
        id: 'bapb-2',
        sender: 'BELAPB.BY',
        raw_text: 'ZACHISLENIE NA SCHET KARTA #7614 DATA 30.12.2026 10:40:44 SUMMA 191.40 BYN OSTATOK 198.52 BYN',
        tx_type: 'income',
        amount: 191.4,
        category_id: 'other_inc',
        note: 'SUMMA 191.40 BYN',
        card_balance: 198.52,
        tx_date: '2026-12-30',
        created_at: '2026-12-30T07:41:00.000Z'
      },
      {
        id: 'bapb-3',
        sender: 'BELAPB.BY',
        raw_text: 'OPLATA 197.93 BYN KARTA #7614 DATA 30.12.2026 10:43:48 BAPB - OPLATA USLUG>MINSK>BLR OSTATOK 0.59 BYN',
        tx_type: 'expense',
        amount: 197.93,
        category_id: 'other',
        note: 'BAPB - OPLATA USLUG>MINSK>BLR',
        card_balance: 0.59,
        tx_date: '2026-12-30',
        created_at: '2026-12-30T07:44:00.000Z'
      }
    ]);

    assert.equal(res.importedCount, 3);
    assert.equal(state.cardBalances['7614'].balance, 0.59);
    assert.equal(state.cardBalances['1234'].balance, 500);
    assert.equal(state.transactions[1].note, 'Зачисление (Белагропромбанк)');
    assert.equal(state.transactions[2].note, 'BAPB - OPLATA USLUG');
    assert.equal(state.transactions[2].cardLast4, '7614');
    assert.equal(state.transactions[2].source, 'belagroprombank_sms');

    const m = computeMonthMetrics(state, '2026-12', new Date(2026, 11, 30));
    // Exact combined balance: 500.00 (#1234) + 0.59 (#7614) = 500.59 BYN!
    assert.equal(m.currentBalance, 500.59);
  });

  it('does not roll balance backward when a delayed earlier SMS arrives after a newer SMS on the same card', () => {
    const state = createEmptyState();
    const plan = ensureMonthPlan(state, '2026-12');
    plan.liveBalance = true;
    plan.balanceOffset = 507.12; // 500 (#1234) + 7.12 (#7614)
    state.cardBalances = {
      '1234': { balance: 500, opAt: '2026-12-27T10:00:00.000Z' },
      '7614': { balance: 7.12, opAt: '2026-12-27T20:38:05.000Z' }
    };

    // Sync 1: 10:43:48 expense arrives BEFORE the 10:40:44 top-up SMS
    applyPendingSmsToState(state, [
      {
        id: 'late-2',
        sender: 'BELAPB.BY',
        raw_text: 'OPLATA 197.93 BYN KARTA #7614 DATA 30.12.2026 10:43:48 BAPB - OPLATA USLUG>MINSK>BLR OSTATOK 0.59 BYN',
        tx_type: 'expense',
        amount: 197.93,
        category_id: 'other',
        note: 'BAPB - OPLATA USLUG',
        card_balance: 0.59,
        tx_date: '2026-12-30',
        created_at: '2026-12-30T07:44:00.000Z'
      }
    ]);
    assert.equal(computeMonthMetrics(state, '2026-12', new Date(2026, 11, 30)).currentBalance, 500.59);
    assert.equal(state.cardBalances['7614'].balance, 0.59);

    // Sync 2: Delayed 10:40:44 top-up arrives later -> imported into history, balance stays 500.59, anchor stays 0.59!
    applyPendingSmsToState(state, [
      {
        id: 'late-1',
        sender: 'BELAPB.BY',
        raw_text: 'ZACHISLENIE NA SCHET KARTA #7614 DATA 30.12.2026 10:40:44 SUMMA 191.40 BYN OSTATOK 198.52 BYN',
        tx_type: 'income',
        amount: 191.4,
        category_id: 'other_inc',
        note: 'SUMMA 191.40 BYN',
        card_balance: 198.52,
        tx_date: '2026-12-30',
        created_at: '2026-12-30T07:50:00.000Z'
      }
    ]);
    assert.equal(state.transactions.length, 2);
    assert.equal(state.cardBalances['7614'].balance, 0.59);
    assert.equal(computeMonthMetrics(state, '2026-12', new Date(2026, 11, 30)).currentBalance, 500.59);
  });

  it('ignores declined operations, foreign-currency OSTATOK leaks, and bogus OST substring matches', () => {
    const state = createEmptyState();
    const plan = ensureMonthPlan(state, '2026-12');
    plan.liveBalance = true;
    plan.balanceOffset = 500;
    state.cardBalances = {
      '1234': { balance: 500, opAt: '2026-12-28T08:00:00.000Z' }
    };

    const res = applyPendingSmsToState(state, [
      // 1. Declined payment
      {
        id: 'bad-declined',
        sender: 'Belarusbank',
        raw_text: 'OTKAZ OPLATA 50.00 BYN KARTA #1234 NEDOSTATOCHNO SREDSTV OSTATOK 12.30 BYN',
        tx_type: 'expense',
        amount: 50,
        category_id: 'other',
        note: 'Оплата',
        card_balance: 12.3,
        tx_date: '2026-12-29',
        created_at: '2026-12-29T10:00:00.000Z'
      },
      // 2. Old SQL grabbed OSTATOK as expense amount on a USD purchase
      {
        id: 'bad-usd-leak',
        sender: 'Belarusbank',
        raw_text: 'KARTA #1234 OPLATA 9.99 USD DATA 29.12.2026 11:00:00 APPLE.COM/BILL OSTATOK 467.00 BYN',
        tx_type: 'expense',
        amount: 467,
        category_id: 'other',
        note: 'APPLE.COM/BILL',
        card_balance: 467,
        tx_date: '2026-12-29',
        created_at: '2026-12-29T08:01:00.000Z'
      },
      // 3. Old SQL matched "OST 220000" inside "BELPOST 220000" as card_balance
      {
        id: 'bad-ost-substr',
        sender: 'Belarusbank',
        raw_text: 'KARTA #1234 OPLATA 10.00 BYN DATA 29.12.2026 12:00:00 BELPOST 220000',
        tx_type: 'expense',
        amount: 10,
        category_id: 'other',
        note: 'BELPOST 220000',
        card_balance: 220000,
        tx_date: '2026-12-29',
        created_at: '2026-12-29T09:00:00.000Z'
      },
      // 4. Non-BYN card balance (USD) must not overwrite BYN balance
      {
        id: 'bad-usd-bal',
        sender: 'Belarusbank',
        raw_text: 'KARTA #9999 OPLATA 5.00 BYN DATA 29.12.2026 13:00:00 SHOP OSTATOK 150.00 USD',
        tx_type: 'expense',
        amount: 5,
        category_id: 'other',
        note: 'SHOP',
        card_balance: 150,
        tx_date: '2026-12-29',
        created_at: '2026-12-29T10:00:00.000Z'
      }
    ]);

    // Declined skipped; USD leak had amount stripped to 0 (but reconciled #1234 500 -> 467 = -33 BYN);
    // BELPOST imported 10 BYN without 220000 bogus balance; USD-bal card imported 5 BYN without 150 USD balance!
    assert.equal(res.importedCount, 2);
    assert.equal(state.cardBalances['1234'].balance, 467);
    assert.equal(state.cardBalances['9999'], undefined);
    // 500 - 33 (USD op drift on #1234) - 10 (BELPOST) - 5 (SHOP) = 452 BYN
    assert.equal(computeMonthMetrics(state, '2026-12', new Date(2026, 11, 29)).currentBalance, 452);
  });

  it('re-anchors card without applying stale pre-manual drift after user updates balance manually', () => {
    const state = createEmptyState();
    const plan = ensureMonthPlan(state, '2026-12');
    plan.liveBalance = true;
    plan.balanceOffset = 500;
    plan.lastManualSyncAt = '2026-12-29T10:00:00.000Z';
    state.cardBalances = {
      // Stale anchor from BEFORE manual sync
      '1234': { balance: 550, opAt: '2026-12-28T08:00:00.000Z' }
    };

    applyPendingSmsToState(state, [
      {
        id: 'post-manual-1',
        sender: 'Belarusbank',
        raw_text: 'KARTA #1234 OPLATA 20.00 BYN DATA 29.12.2026 14:00:00 EVROOPT OSTATOK 480.00 BYN',
        tx_type: 'expense',
        amount: 20,
        category_id: 'groceries',
        note: 'EVROOPT',
        card_balance: 480,
        tx_date: '2026-12-29',
        created_at: '2026-12-29T11:00:00.000Z'
      }
    ]);

    // Balance drops cleanly by 20 (500 -> 480), NOT double-subtracting the old 550->500 diff!
    assert.equal(computeMonthMetrics(state, '2026-12', new Date(2026, 11, 29)).currentBalance, 480);
    assert.equal(state.cardBalances['1234'].balance, 480);
  });

  it('preserves concurrent local edits made while finflow_pull is in flight', async () => {
    const initialLocal = createEmptyState();
    initialLocal.updatedAt = '2026-12-29T10:00:00.000Z';
    let liveLocal = structuredClone(initialLocal);

    const mockFetch = async (url) => {
      if (url.endsWith('/finflow_pull')) {
        // Simulate user updating balance manually while pull request is in flight!
        const p = ensureMonthPlan(liveLocal, '2026-12');
        p.liveBalance = true;
        p.balanceOffset = 777;
        liveLocal.updatedAt = '2026-12-29T10:05:00.000Z';
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            state: { ...initialLocal, updatedAt: '2026-12-29T10:01:00.000Z' },
            pending_sms: []
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    const res = await syncWithSupabase(
      initialLocal,
      { url: 'https://demo.supabase.co', anonKey: 'anon-key', secret: 'my-secret-123' },
      mockFetch,
      { getLatestLocalState: () => liveLocal }
    );

    assert.equal(res.pulledFromCloud, false);
    assert.equal(res.state.months['2026-12'].balanceOffset, 777);
  });

  it('keeps two genuine same-amount purchases 1 minute apart from the same source instead of dropping the second expense', () => {
    const state = createEmptyState();
    const res = applyPendingSmsToState(state, [
      {
        id: 'ticket-1',
        sender: 'Belarusbank',
        raw_text: 'KARTA #1234 OPLATA 1.00 BYN DATA 28.12.2026 11:00:00 MINSKTRANS OSTATOK 100.00 BYN',
        tx_type: 'expense',
        amount: 1,
        category_id: 'transport',
        note: 'MINSKTRANS',
        card_balance: 100,
        tx_date: '2026-12-28',
        created_at: '2026-12-28T08:00:00.000Z'
      },
      {
        id: 'ticket-2',
        sender: 'Belarusbank',
        raw_text: 'KARTA #1234 OPLATA 1.00 BYN DATA 28.12.2026 11:01:00 MINSKTRANS OSTATOK 99.00 BYN',
        tx_type: 'expense',
        amount: 1,
        category_id: 'transport',
        note: 'MINSKTRANS',
        card_balance: 99,
        tx_date: '2026-12-28',
        created_at: '2026-12-28T08:01:00.000Z'
      }
    ]);

    assert.equal(res.importedCount, 2);
    assert.equal(state.transactions.length, 2);
    const m = computeMonthMetrics(state, '2026-12', new Date(2026, 11, 28));
    assert.equal(m.currentBalance, 99);
  });
});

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

  it('auto-reconciles Onyx currentBalance from Belarusbank card_balance even when prior uncaptured charges drifted balance higher', () => {
    const state = createEmptyState();
    state.settings.payday = 20;
    const plan = ensureMonthPlan(state, '2026-12');
    plan.liveBalance = true;
    plan.balanceOffset = 900; // Drifted higher than real bank card

    const res = applyPendingSmsToState(state, [
      {
        id: 'sms-bal-1',
        sender: 'Belarusbank',
        raw_text: 'KARTA #1234 OPLATA 25.00 BYN EVROOPT OSTATOK 742.50 BYN',
        tx_type: 'expense',
        amount: 25,
        category_id: 'groceries',
        note: 'EVROOPT',
        card_balance: 742.5,
        tx_date: '2026-12-28',
        created_at: '2026-12-28T12:00:00.000Z'
      }
    ]);

    assert.equal(res.importedCount, 1);
    assert.equal(res.balanceSynced, true);
    const m = computeMonthMetrics(state, '2026-12', new Date(2026, 11, 28));
    assert.equal(m.currentBalance, 742.5);
  });

  it('keeps two genuine same-amount purchases 1 minute apart from the same source instead of dropping the second expense', () => {
    const state = createEmptyState();
    const res = applyPendingSmsToState(state, [
      {
        id: 'ticket-1',
        sender: 'Belarusbank',
        raw_text: 'OPLATA 1.00 BYN MINSKTRANS OSTATOK 100.00 BYN',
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
        raw_text: 'OPLATA 1.00 BYN MINSKTRANS OSTATOK 99.00 BYN',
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
    assert.equal(res.balanceSynced, true);
    const m = computeMonthMetrics(state, '2026-12', new Date(2026, 11, 28));
    assert.equal(m.currentBalance, 99);
  });
});

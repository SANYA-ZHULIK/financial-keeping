import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createEmptyState } from '../js/storage.js';
import { applyPendingSmsToState, syncWithSupabase } from '../js/sync.js';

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
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  billCycleOrder,
  build503020Limits,
  computeMonthMetrics,
  getCurrentPeriodKey,
  getPeriodBounds
} from '../js/finance.js';
import { createDemoState, createEmptyState } from '../js/storage.js';

describe('Payday period calculations', () => {
  it('handles calendar month when payday is 1', () => {
    const b = getPeriodBounds('2026-02', 1);
    assert.equal(b.startISO, '2026-02-01');
    assert.equal(b.endISO, '2026-02-28');
    assert.equal(b.totalDays, 28);
  });

  it('handles payday crossing year boundary (Dec -> Jan)', () => {
    const b = getPeriodBounds('2026-12', 15);
    assert.equal(b.startISO, '2026-12-15');
    assert.equal(b.endISO, '2027-01-14');
    assert.equal(b.totalDays, 31);
  });

  it('clamps payday=31 cleanly across Jan, Feb (non-leap & leap), and Mar', () => {
    const jan = getPeriodBounds('2026-01', 31);
    assert.equal(jan.startISO, '2026-01-31');
    assert.equal(jan.endISO, '2026-02-27');
    assert.equal(jan.totalDays, 28);

    const feb = getPeriodBounds('2026-02', 31);
    assert.equal(feb.startISO, '2026-02-28');
    assert.equal(feb.endISO, '2026-03-30');
    assert.equal(feb.totalDays, 31);

    const leapFeb = getPeriodBounds('2028-02', 31);
    assert.equal(leapFeb.startISO, '2028-02-29');
    assert.equal(leapFeb.endISO, '2028-03-30');
    assert.equal(leapFeb.totalDays, 31);
  });

  it('resolves current period key before and on payday', () => {
    assert.equal(getCurrentPeriodKey(new Date(2026, 11, 14), 15), '2026-11');
    assert.equal(getCurrentPeriodKey(new Date(2026, 11, 15), 15), '2026-12');
    assert.equal(getCurrentPeriodKey(new Date(2026, 1, 28), 31), '2026-02');
  });
});

describe('Fixed bills cycle sorting', () => {
  it('orders bills chronologically across a mid-month payday cycle without mutating state', () => {
    const state = createEmptyState();
    state.settings.payday = 15;
    state.months['2026-12'] = {
      plannedIncome: 3000,
      savingsTarget: 300,
      fixedBills: [
        { id: 'b1', name: 'Rent', amount: 1000, day: 5, paid: false },
        { id: 'b2', name: 'Gym', amount: 100, day: 20, paid: false },
        { id: 'b3', name: 'Internet', amount: 50, day: 15, paid: false }
      ],
      categoryLimits: {}
    };

    const m = computeMonthMetrics(state, '2026-12', new Date(2026, 11, 16));
    assert.deepEqual(
      m.fixedBills.map((b) => b.id),
      ['b3', 'b2', 'b1']
    );
    // Original state array must remain unmutated
    assert.deepEqual(
      state.months['2026-12'].fixedBills.map((b) => b.id),
      ['b1', 'b2', 'b3']
    );
    assert.ok(billCycleOrder(20, 15) < billCycleOrder(5, 15));
  });
});

describe('computeMonthMetrics financial logic', () => {
  it('distributes balance sync adjustment expenses across remaining days instead of crashing safeTodayLeft', () => {
    const state = createEmptyState();
    state.months['2026-12'] = {
      plannedIncome: 3100,
      savingsTarget: 0,
      fixedBills: [],
      categoryLimits: {}
    };
    state.transactions = [
      { id: 'tx_adj', type: 'expense', amount: 1000, categoryId: 'other', date: '2026-12-12', note: 'Корректировка баланса', isAdjustment: true },
      { id: 'tx_coffee', type: 'expense', amount: 10, categoryId: 'cafes', date: '2026-12-12', note: 'Кофе' }
    ];

    // Dec 12 -> 20 days remaining (Dec 12..31 inclusive)
    const m = computeMonthMetrics(state, '2026-12', new Date(2026, 11, 12));
    assert.equal(m.daysRemaining, 20);
    // Remaining budget entering today = 3100 - 1000 = 2100 -> 105/day; minus 10 spent today = 95
    assert.equal(m.dailyAllowance, 105);
    assert.equal(m.safeTodayLeft, 95);
    assert.equal(m.currentBalance, 2090);
  });

  it('produces projectedSavingsBuckets whose final point matches projectedTotalSavings', () => {
    const state = createDemoState(new Date(2026, 11, 15));
    const m = computeMonthMetrics(state, '2026-12', new Date(2026, 11, 15));

    assert.equal(m.projectedSavingsBuckets.length, 6);
    const lastBucket = m.projectedSavingsBuckets[m.projectedSavingsBuckets.length - 1];
    assert.ok(
      Math.abs(lastBucket - Math.max(0, m.projectedTotalSavings)) < 0.05,
      `Expected final projected bucket (${lastBucket}) to match projectedTotalSavings (${m.projectedTotalSavings})`
    );
  });

  it('keeps unified totalSavingsStash equal to goalsSavedTotal + unallocatedStash', () => {
    const state = createDemoState(new Date(2026, 11, 20));
    const m = computeMonthMetrics(state, '2026-12', new Date(2026, 11, 20));

    assert.equal(m.goalsSavedTotal, 3650);
    assert.equal(m.unallocatedStash, 350);
    assert.equal(m.totalSavingsStash, 4000);
  });

  it('builds 50/30/20 limits rounded to 10 BYN', () => {
    const res = build503020Limits(3000, 1000, 0.2);
    assert.equal(res.savingsTarget, 600);
    // Flexible = 3000 - 600 - 1000 = 1400; groceries 42% = 588 -> 590
    assert.equal(res.categoryLimits.groceries, 590);
  });
});

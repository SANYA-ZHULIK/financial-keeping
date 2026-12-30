import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  billCycleOrder,
  build503020Limits,
  computeMonthMetrics,
  ensurePeriodPlan,
  getCurrentPeriodKey,
  getPeriodBounds,
  resolvePaydayDate
} from '../js/finance.js';
import { createDemoState, createEmptyState, formatDateISO } from '../js/storage.js';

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

  it('shifts Saturday and Sunday paydays back to Friday with zero gaps/overlaps', () => {
    // Dec 20, 2026 is Sunday -> Friday Dec 18, 2026
    const sun = resolvePaydayDate(2026, 12, 20);
    assert.equal(formatDateISO(sun.date), '2026-12-18');
    assert.equal(sun.shiftedFromWeekend, true);

    // Jan 9, 2027 is Saturday -> Friday Jan 8, 2027
    const sat = resolvePaydayDate(2027, 1, 9);
    assert.equal(formatDateISO(sat.date), '2027-01-08');
    assert.equal(sat.shiftedFromWeekend, true);

    // Jan 10, 2027 is Sunday -> Friday Jan 8, 2027; Dec 2026 ends Jan 7, Jan 2027 starts Jan 8
    const dec10 = getPeriodBounds('2026-12', 10);
    const jan10 = getPeriodBounds('2027-01', 10);
    assert.equal(dec10.startISO, '2026-12-10');
    assert.equal(dec10.endISO, '2027-01-07');
    assert.equal(dec10.nextShiftedFromWeekend, true);
    assert.equal(jan10.startISO, '2027-01-08');
    assert.equal(jan10.startShiftedFromWeekend, true);
  });

  it('clamps payday=31 cleanly across Jan, Feb (non-leap & leap), and Mar with Friday weekend shifts', () => {
    // 2026-01-31 is Saturday -> Fri 2026-01-30; 2026-02-28 is Saturday -> Fri 2026-02-27
    const jan = getPeriodBounds('2026-01', 31);
    assert.equal(jan.startISO, '2026-01-30');
    assert.equal(jan.endISO, '2026-02-26');
    assert.equal(jan.totalDays, 28);

    // 2026-03-31 is Tuesday -> stays 2026-03-31
    const feb = getPeriodBounds('2026-02', 31);
    assert.equal(feb.startISO, '2026-02-27');
    assert.equal(feb.endISO, '2026-03-30');
    assert.equal(feb.totalDays, 32);

    // 2028-02-29 is Tuesday -> stays 2028-02-29; 2028-03-31 is Friday -> stays 2028-03-31
    const leapFeb = getPeriodBounds('2028-02', 31);
    assert.equal(leapFeb.startISO, '2028-02-29');
    assert.equal(leapFeb.endISO, '2028-03-30');
    assert.equal(leapFeb.totalDays, 31);
  });

  it('resolves current period key before and on payday (including Friday-shifted paydays)', () => {
    assert.equal(getCurrentPeriodKey(new Date(2026, 11, 14), 15), '2026-11');
    assert.equal(getCurrentPeriodKey(new Date(2026, 11, 15), 15), '2026-12');
    // Dec 20, 2026 is Sunday -> shifts to Fri Dec 18, 2026
    assert.equal(getCurrentPeriodKey(new Date(2026, 11, 17), 20), '2026-11');
    assert.equal(getCurrentPeriodKey(new Date(2026, 11, 18), 20), '2026-12');
    assert.equal(getCurrentPeriodKey(new Date(2026, 1, 27), 31), '2026-02');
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

  it('guarantees freeToSpendNow === currentBalance - remainingToSave - unpaidFixedBills in all cases', () => {
    const state = createEmptyState();
    state.settings.payday = 20;
    const now = new Date(2026, 11, 24);
    const pk = getCurrentPeriodKey(now, 20);
    state.months[pk] = {
      plannedIncome: 1009.14,
      savingsTarget: 500,
      fixedBills: [],
      categoryLimits: {}
    };

    const m1 = computeMonthMetrics(state, pk, now);
    assert.equal(m1.currentBalance, 1009.14);
    assert.equal(m1.remainingToSave, 500);
    assert.equal(m1.freeToSpendNow, 509.14);
    assert.equal(m1.daysRemaining, 27);
    assert.equal(Math.round(m1.dailyAllowance * 100) / 100, 18.86);

    // After actually moving 500 to savings, balance drops to 509.14, remainingToSave drops to 0, freeToSpendNow stays 509.14!
    state.transactions.push({ id: 'tx_s1', type: 'saving', amount: 500, categoryId: 'saving', date: '2026-12-24', note: 'Отложил' });
    const m2 = computeMonthMetrics(state, pk, now);
    assert.equal(m2.currentBalance, 509.14);
    assert.equal(m2.remainingToSave, 0);
    assert.equal(m2.freeToSpendNow, 509.14);
  });

  it('applies silent balanceOffset reconciliation without creating fake expenses or incomes', () => {
    const state = createEmptyState();
    state.settings.payday = 20;
    const now = new Date(2026, 11, 24);
    const pk = getCurrentPeriodKey(now, 20);
    state.months[pk] = {
      plannedIncome: 0,
      balanceOffset: 1009.14,
      savingsTarget: 500,
      fixedBills: [],
      categoryLimits: {}
    };

    const m1 = computeMonthMetrics(state, pk, now);
    assert.equal(m1.currentBalance, 1009.14);
    assert.equal(m1.actualExpense, 0);
    assert.equal(m1.actualIncome, 0);
    assert.equal(m1.freeToSpendNow, 509.14);

    // User reconciles balance down to 900 without adding any transaction
    state.months[pk].balanceOffset = Math.round((state.months[pk].balanceOffset + (900 - m1.currentBalance)) * 100) / 100;
    const m2 = computeMonthMetrics(state, pk, now);
    assert.equal(m2.currentBalance, 900);
    assert.equal(m2.actualExpense, 0);
    assert.equal(m2.actualIncome, 0);
    assert.equal(m2.freeToSpendNow, 400);

    // Subsequent real expense & income still apply 1:1 to currentBalance
    state.transactions.push({ id: 't1', type: 'expense', amount: 25, categoryId: 'groceries', date: '2026-12-24' });
    state.transactions.push({ id: 't2', type: 'income', amount: 100, categoryId: 'freelance', date: '2026-12-24' });
    const m3 = computeMonthMetrics(state, pk, now);
    assert.equal(m3.currentBalance, 975);
    assert.equal(m3.actualExpense, 25);
    assert.equal(m3.actualIncome, 100);
    assert.equal(m3.freeToSpendNow, 475);
  });

  it('increases currentBalance and safeTodayLeft immediately when money is credited to card (even when plannedIncome > 0)', () => {
    const state = createEmptyState();
    state.settings.payday = 20;
    const now = new Date(2026, 11, 28); // Dec 28 -> 23 days remaining until Jan 19
    const pk = getCurrentPeriodKey(now, 20);

    // Case 1: User reconciled live balance while plannedIncome is also set in Plan
    state.months[pk] = {
      plannedIncome: 2500,
      balanceOffset: 960,
      liveBalance: true,
      savingsTarget: 500,
      fixedBills: [],
      categoryLimits: {}
    };

    const before = computeMonthMetrics(state, pk, now);
    assert.equal(before.currentBalance, 960);
    assert.equal(before.freeToSpendNow, 460);
    assert.equal(before.daysRemaining, 23);
    assert.equal(before.safeTodayLeft, 20);

    // Credit +230 BYN to card (e.g. transfer or salary) -> balance +230, safeTodayLeft +10/day
    state.transactions.push({
      id: 'tx_inc_1',
      type: 'income',
      amount: 230,
      categoryId: 'other_inc',
      date: '2026-12-28',
      note: 'Зачисление'
    });
    const afterCredit = computeMonthMetrics(state, pk, now);
    assert.equal(afterCredit.currentBalance, 1190);
    assert.equal(afterCredit.freeToSpendNow, 690);
    assert.equal(afterCredit.safeTodayLeft, 30);

    // Even a salary credit increases live balance 1:1
    state.transactions.push({
      id: 'tx_inc_sal',
      type: 'income',
      amount: 230,
      categoryId: 'salary',
      date: '2026-12-28',
      note: 'Аванс'
    });
    const afterSalary = computeMonthMetrics(state, pk, now);
    assert.equal(afterSalary.currentBalance, 1420);
    assert.equal(afterSalary.safeTodayLeft, 40);

    // Case 2: Pure planning mode (liveBalance = false, plannedIncome = 2500) -> non-salary credit still increases balance & safeTodayLeft
    state.months[pk].liveBalance = false;
    state.months[pk].balanceOffset = 0;
    state.transactions = [];
    const planBefore = computeMonthMetrics(state, pk, now);
    state.transactions.push({
      id: 'tx_inc_transfer',
      type: 'income',
      amount: 230,
      categoryId: 'other_inc',
      date: '2026-12-28',
      note: 'Перевод на карту'
    });
    const planAfter = computeMonthMetrics(state, pk, now);
    assert.equal(planAfter.currentBalance, planBefore.currentBalance + 230);
    assert.equal(Math.round((planAfter.safeTodayLeft - planBefore.safeTodayLeft) * 100) / 100, 10);
  });

  it('clears daily overspend 1:1 when a same-day payment is cancelled/refunded and spreads surplus credits across remaining days', () => {
    const state = createEmptyState();
    state.settings.payday = 20;
    const now = new Date(2026, 11, 30); // Dec 30 -> 21 days remaining until Jan 19
    const pk = getCurrentPeriodKey(now, 20);
    state.months[pk] = {
      plannedIncome: 2100,
      balanceOffset: 710,
      liveBalance: true,
      savingsTarget: 500,
      fixedBills: [],
      categoryLimits: {}
    };

    // Initial: freeToSpendNow = 210, daysRemaining = 21 -> dailyAllowance = 10, safeTodayLeft = +10
    const before = computeMonthMetrics(state, pk, now);
    assert.equal(before.daysRemaining, 21);
    assert.equal(before.dailyAllowance, 10);
    assert.equal(before.safeTodayLeft, 10);

    // 1. Spend 30 BYN today -> overspent by -20 BYN
    state.transactions.push({
      id: 'tx_exp_30',
      type: 'expense',
      amount: 30,
      categoryId: 'shopping',
      date: '2026-12-30',
      note: 'Оплата заказа'
    });
    const afterSpend = computeMonthMetrics(state, pk, now);
    assert.equal(afterSpend.currentBalance, 680);
    assert.equal(afterSpend.safeTodayLeft, -20);

    // 2. Cancel payment -> +30 BYN refund arrives today -> overspend disappears, back to +10 BYN!
    state.transactions.push({
      id: 'tx_ref_30',
      type: 'income',
      amount: 30,
      categoryId: 'other_inc',
      date: '2026-12-30',
      note: 'Отмена оплаты'
    });
    const afterRefund = computeMonthMetrics(state, pk, now);
    assert.equal(afterRefund.currentBalance, 710);
    assert.equal(afterRefund.dailyAllowance, 10);
    assert.equal(afterRefund.safeTodayLeft, 10);

    // 3. Extra +42 BYN beyond today's spend spreads evenly across all 21 remaining days (+2 BYN/day -> +12 BYN)
    state.transactions.push({
      id: 'tx_extra_42',
      type: 'income',
      amount: 42,
      categoryId: 'other_inc',
      date: '2026-12-30',
      note: 'Перевод'
    });
    const afterSurplus = computeMonthMetrics(state, pk, now);
    assert.equal(afterSurplus.dailyAllowance, 12);
    assert.equal(afterSurplus.safeTodayLeft, 12);
  });

  it('carries over ending liveBalance into a new active period instead of resetting to 0 or plannedIncome', () => {
    const state = createEmptyState();
    state.settings.payday = 1;
    state.months['2026-12'] = {
      plannedIncome: 3000,
      balanceOffset: 650,
      liveBalance: true,
      savingsTarget: 400,
      fixedBills: [{ id: 'b1', name: 'Интернет', amount: 50, day: 10, paid: true }],
      categoryLimits: {}
    };
    state.transactions.push({ id: 't1', type: 'expense', amount: 150, categoryId: 'groceries', date: '2026-12-20' });

    // Dec ends at 500 BYN -> rolling into Jan 2027 carries over 500 BYN seamlessly!
    const janNow = new Date(2027, 0, 2);
    const janPlan = ensurePeriodPlan(state, '2027-01', janNow);
    assert.equal(janPlan.liveBalance, true);
    assert.equal(janPlan.balanceOffset, 500);
    assert.equal(computeMonthMetrics(state, '2027-01', janNow).currentBalance, 500);

    // Peeking into future Feb 2027 does NOT prematurely snapshot Jan's mid-month balance
    const febPlan = ensurePeriodPlan(state, '2027-02', janNow);
    assert.equal(Boolean(febPlan.liveBalance), false);
    assert.equal(febPlan.balanceOffset, 0);
  });

  it('does not double-subtract fixed bills from currentBalance when marking a bill paid in liveBalance mode', () => {
    const state = createEmptyState();
    const now = new Date(2026, 11, 20);
    state.months['2026-12'] = {
      plannedIncome: 2000,
      balanceOffset: 1000,
      liveBalance: true,
      savingsTarget: 0,
      fixedBills: [{ id: 'b_a1', name: 'Связь', amount: 55, day: 20, paid: false }],
      categoryLimits: {}
    };

    // Card SMS records the 55 BYN payment -> balance drops 1000 -> 945, bill still unpaid reserves another 55
    state.transactions.push({ id: 'tx_a1', type: 'expense', amount: 55, categoryId: 'home', date: '2026-12-20', note: 'A1.BY' });
    const beforeTick = computeMonthMetrics(state, '2026-12', now);
    assert.equal(beforeTick.currentBalance, 945);
    assert.equal(beforeTick.freeToSpendNow, 890);

    // User ticks "Оплачено" -> currentBalance STAYS 945 (no double-deduction!), reservation releases so freeToSpendNow = 945!
    state.months['2026-12'].fixedBills[0].paid = true;
    const afterTick = computeMonthMetrics(state, '2026-12', now);
    assert.equal(afterTick.currentBalance, 945);
    assert.equal(afterTick.freeToSpendNow, 945);
  });

  it('builds 50/30/20 limits rounded to 10 BYN', () => {
    const res = build503020Limits(3000, 1000, 0.2);
    assert.equal(res.savingsTarget, 600);
    // Flexible = 3000 - 600 - 1000 = 1400; groceries 42% = 588 -> 590
    assert.equal(res.categoryLimits.groceries, 590);
  });
});

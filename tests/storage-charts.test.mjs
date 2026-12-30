import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeState, parseImportedJSON } from '../js/storage.js';
import { computeVisualPieShares, renderCashflowCurves, renderSegmentedRing, renderSpendingBars, renderSplineWave } from '../js/charts.js';
import { esc, parseAmountValue, sanitizeColor } from '../js/utils.js';

describe('Storage normalization and JSON import validation', () => {
  it('rejects null or array months in parseImportedJSON', () => {
    assert.throws(() => parseImportedJSON(JSON.stringify({ transactions: [], months: null })));
    assert.throws(() => parseImportedJSON(JSON.stringify({ transactions: [], months: [] })));
    assert.throws(() => parseImportedJSON('not-json'));
  });

  it('normalizes payday, strips invalid colors, and migrates v3 unlinked saving txs into stashSaved', () => {
    const v3Backup = {
      version: 3,
      isDemo: true,
      stashSaved: 500,
      settings: { theme: 'light', payday: 99 },
      categories: [
        { id: 'evil', name: '<img src=x onerror=alert(1)>', color: 'javascript:alert(1)', type: 'expense' }
      ],
      goals: [
        { id: 'g1', name: 'Trip', target: 2000, saved: 300 }
      ],
      months: {
        '2026-12': { plannedIncome: 2500, savingsTarget: 400, fixedBills: [], categoryLimits: {} }
      },
      transactions: [
        { id: 't1', type: 'saving', amount: 200, categoryId: 'saving', goalId: 'g1', date: '2026-12-05', note: 'Linked' },
        { id: 't2', type: 'saving', amount: 150, categoryId: 'saving', date: '2026-12-06', note: 'Unlinked' }
      ]
    };

    const imported = parseImportedJSON(JSON.stringify(v3Backup));
    assert.equal(imported.version, 4);
    assert.equal(imported.isDemo, false);
    assert.equal(imported.settings.payday, 31);
    assert.equal(imported.categories[0].color, '#71717A');
    // Unlinked 150 BYN tx migrated into stashSaved (500 + 150 = 650), linked tx stays inside g1.saved
    assert.equal(imported.stashSaved, 650);
  });

  it('defaults missing payday to 1 during legacy normalization', () => {
    const normalized = normalizeState({
      version: 2,
      settings: { theme: 'dark' },
      months: {},
      transactions: []
    });
    assert.equal(normalized.settings.payday, 1);
  });

  it('preserves balanceOffset, liveBalance, cardBalances, updatedAt, and SMS transaction metadata on reload', () => {
    const normalized = normalizeState({
      version: 4,
      updatedAt: '2026-12-27T18:00:00.000Z',
      cardBalances: {
        '7614': { balance: 0.59, opAt: '2026-12-30T07:43:48.000Z', updatedAt: '2026-12-30T07:44:00.000Z' }
      },
      months: {
        '2026-12': {
          plannedIncome: 2500,
          balanceOffset: -420.5,
          liveBalance: true,
          lastManualSyncAt: '2026-12-27T17:00:00.000Z',
          savingsTarget: 500,
          fixedBills: [],
          categoryLimits: {}
        }
      },
      transactions: [
        {
          id: 'tx_1',
          type: 'expense',
          amount: 14.9,
          categoryId: 'groceries',
          date: '2026-12-27',
          note: 'Shop',
          createdAt: '2026-12-27T15:09:00.000Z',
          smsId: 'uuid-1',
          source: 'apple_pay',
          smsCreatedAt: '2026-12-27T15:10:00.000Z',
          opAt: '2026-12-27T15:10:05.000Z',
          cardLast4: '7614',
          cardBalance: 0.59
        }
      ]
    });
    assert.equal(normalized.updatedAt, '2026-12-27T18:00:00.000Z');
    assert.equal(normalized.cardBalances['7614'].balance, 0.59);
    assert.equal(normalized.cardBalances['7614'].opAt, '2026-12-30T07:43:48.000Z');
    assert.equal(normalized.months['2026-12'].balanceOffset, -420.5);
    assert.equal(normalized.months['2026-12'].liveBalance, true);
    assert.equal(normalized.months['2026-12'].lastManualSyncAt, '2026-12-27T17:00:00.000Z');
    assert.equal(normalized.transactions[0].smsId, 'uuid-1');
    assert.equal(normalized.transactions[0].source, 'apple_pay');
    assert.equal(normalized.transactions[0].smsCreatedAt, '2026-12-27T15:10:00.000Z');
    assert.equal(normalized.transactions[0].opAt, '2026-12-27T15:10:05.000Z');
    assert.equal(normalized.transactions[0].cardLast4, '7614');
    assert.equal(normalized.transactions[0].createdAt, '2026-12-27T15:09:00.000Z');
  });
});

describe('Charts security and edge cases', () => {
  it('escapes HTML payloads and avoids duplicate "Прочее" label in renderSegmentedRing', () => {
    const stats = [
      { id: 'other', name: 'Прочее', color: '#71717A', spent: 500 },
      { id: 'groceries', name: '<b>Продукты</b>', color: 'red;background:url(x)', spent: 400 },
      { id: 'cafes', name: 'Кафе', color: '#FFA94D', spent: 300 },
      { id: 'transport', name: 'Транспорт', color: '#818CF8', spent: 200 },
      { id: 'leisure', name: 'Отдых', color: '#D4FF52', spent: 100 },
      { id: 'home', name: 'Дом', color: '#A5B4FC', spent: 50 }
    ];
    const html = renderSegmentedRing(stats, 1550);
    assert.ok(!html.includes('<b>Продукты</b>'), 'HTML tags must be escaped');
    assert.ok(html.includes('&lt;b&gt;Продукты&lt;/b&gt;'));
    assert.ok(!html.includes('url(x)'), 'Invalid color must be sanitized');
    assert.ok(html.includes('pie-slice'), 'Should render solid pie chart slices');
    assert.ok(html.includes('--pop-x:'), 'Should compute radial pop-out offsets');
    assert.ok(html.includes('Остальные'), 'Overflow bucket should be labeled Остальные when Прочее is already in top 5');
    assert.equal((html.match(/legend-name">Прочее</g) || []).length, 1);
  });

  it('gently widens tiny pie slices while keeping real proportions and 1% labels intact', () => {
    const real = [0.28, 0.27, 0.22, 0.13, 0.09, 0.01];
    const visual = computeVisualPieShares(real);
    const sum = visual.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `Visual shares must sum to 1, got ${sum}`);
    assert.ok(visual[5] > 0.024 && visual[5] < 0.032, `1% slice should be gently widened to ~2.7%, got ${visual[5]}`);
    assert.ok(visual[0] > 0.27 && visual[0] < 0.28, `Large slice should shift by <1%, got ${visual[0]}`);
    for (let i = 0; i < visual.length - 1; i++) {
      assert.ok(visual[i] > visual[i + 1], 'Monotonic order of slices must be preserved');
    }

    const html = renderSegmentedRing([
      { id: 'groceries', name: 'Продукты', color: '#8ED1FC', spent: 280 },
      { id: 'other', name: 'Прочее', color: '#71717A', spent: 270 },
      { id: 'transport', name: 'Транспорт', color: '#818CF8', spent: 220 },
      { id: 'home', name: 'Дом', color: '#A5B4FC', spent: 130 },
      { id: 'cafes', name: 'Кафе', color: '#FFA94D', spent: 90 },
      { id: 'health', name: 'Здоровье', color: '#7BD88F', spent: 10 }
    ], 1000);
    assert.ok(html.includes('data-ring-pct="1%"'), 'Displayed percentage must stay real 1%');
    assert.ok(html.includes('28%'));
    assert.ok(!html.includes('pie-active-dot'), 'Analytics banner must not render colored dot');
    assert.ok(!html.includes('pie-active-pct'), 'Analytics banner must not duplicate percentage');
    assert.ok(html.includes('data-action="goto-category-history"'), 'Analytics banner must link to category history');
    assert.ok(html.includes('data-cat-id="groceries"'), 'Default banner link must target top category');
  });

  it('renders dual-line cashflow curves with expense/income labels, KPIs, expandable breakdown, and escapes inputs', () => {
    const emptyHtml = renderCashflowCurves({ expenses: [0, 0], incomes: [0, 0], labels: ['А', 'Б'] });
    assert.ok(emptyHtml.includes('empty-state'));

    const html = renderCashflowCurves({
      series: [
        { label: 'ФЕВ', fullLabel: 'Февраль', expense: 142, income: 135, net: -7, expenseCount: 4, incomeCount: 1, daysCount: 28, avgExpensePerDay: 5.07, breakdown: [] },
        {
          label: '<img src=x>',
          fullLabel: 'Март',
          expense: 186,
          income: 143,
          net: -43,
          expenseCount: 5,
          incomeCount: 1,
          daysCount: 1,
          avgExpensePerDay: 186,
          breakdown: [
            { id: 't1', title: 'Продукты', subtitle: 'Продукты', color: '#8ED1FC', amount: 112, type: 'expense' },
            { id: 't2', title: 'Кафе', subtitle: 'Кафе', color: '#FFA94D', amount: 30, type: 'expense' },
            { id: 't3', title: 'Такси', subtitle: 'Транспорт', color: '#818CF8', amount: 22, type: 'expense' },
            { id: 't4', title: 'Аптека', subtitle: 'Здоровье', color: '#7BD88F', amount: 12, type: 'expense' },
            { id: 't5', title: 'Кофе', subtitle: 'Кафе', color: '#FFA94D', amount: 6, type: 'expense' },
            { id: 't6', title: 'Возврат', subtitle: 'Прочее', color: '#4ADE80', amount: 143, type: 'income' }
          ]
        },
        { label: 'АПР', fullLabel: 'Апрель', expense: 92, income: 142, net: 50, expenseCount: 2, incomeCount: 1, daysCount: 30, avgExpensePerDay: 3.07, breakdown: [] }
      ],
      defaultIdx: 1
    });
    assert.ok(!html.includes('<img src=x>'));
    assert.ok(html.includes('&lt;img src=x&gt;'));
    assert.ok(html.includes('cf-val-exp'));
    assert.ok(html.includes('cf-val-inc'));
    assert.ok(html.includes('− 186'));
    assert.ok(html.includes('+ 143'));
    assert.ok(html.includes('cf-kpi-grid'));
    assert.ok(html.includes('Продукты'));
    assert.ok(html.includes('data-cf-pane="1"'));
    assert.ok(html.includes('data-action="cf-toggle-expand"'), 'Must render expand toggle when >4 operations');
    assert.ok(html.includes('Показать все (6)'), 'Expand toggle must show exact total operations count');
    assert.ok(html.includes('cf-breakdown-extra'), 'Items past index 3 must be marked expandable');
    assert.ok(html.includes('data-action="edit-tx" data-id="t6"'), 'All daily operations must be included and clickable');
  });

  it('escapes axis labels and sanitizes stroke color in renderSplineWave', () => {
    const html = renderSplineWave([10, 20, 30], ['<script>', '2', '3'], 'evil');
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('stroke="#D4FF52"'));
    assert.ok(html.includes('linearGradient'));
  });

  it('renders spending bars with peak highlight and handles empty spending', () => {
    const emptyHtml = renderSpendingBars([0, 0, 0, 0, 0, 0], ['1', '2', '3', '4', '5', '6']);
    assert.ok(emptyHtml.includes('empty-state'));

    const barsHtml = renderSpendingBars([0, 120, 450, 80, 200, 10], ['1 дек', '6 дек', '<b>11 дек</b>', '16 дек', '21 дек', '26 дек']);
    assert.ok(!barsHtml.includes('<b>11 дек</b>'));
    assert.ok(barsHtml.includes('&lt;b&gt;11 дек&lt;/b&gt;'));
    assert.ok(barsHtml.includes('data-chart-idx="2"'));
    assert.ok(barsHtml.includes('450 BYN'));
  });
});

describe('Utility helpers', () => {
  it('parses comma/dot amounts and sanitizes values', () => {
    assert.equal(parseAmountValue('1 234,56'), 1234.56);
    assert.equal(parseAmountValue('99.999'), 100);
    assert.ok(Number.isNaN(parseAmountValue('')));
    assert.equal(sanitizeColor('#D4FF52'), '#D4FF52');
    assert.equal(sanitizeColor('expression(1)'), '#71717A');
    assert.equal(esc(`"a" & 'b'`), '&quot;a&quot; &amp; &#39;b&#39;');
  });
});

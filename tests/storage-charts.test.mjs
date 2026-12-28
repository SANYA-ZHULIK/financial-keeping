import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeState, parseImportedJSON } from '../js/storage.js';
import { renderCashflowCurves, renderSegmentedRing, renderSpendingBars, renderSplineWave } from '../js/charts.js';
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

  it('preserves balanceOffset, liveBalance, updatedAt, and SMS transaction metadata on reload', () => {
    const normalized = normalizeState({
      version: 4,
      updatedAt: '2026-12-27T18:00:00.000Z',
      months: {
        '2026-12': {
          plannedIncome: 2500,
          balanceOffset: -420.5,
          liveBalance: true,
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
          smsId: 'uuid-1',
          source: 'apple_pay',
          smsCreatedAt: '2026-12-27T15:10:00.000Z'
        }
      ]
    });
    assert.equal(normalized.updatedAt, '2026-12-27T18:00:00.000Z');
    assert.equal(normalized.months['2026-12'].balanceOffset, -420.5);
    assert.equal(normalized.months['2026-12'].liveBalance, true);
    assert.equal(normalized.transactions[0].smsId, 'uuid-1');
    assert.equal(normalized.transactions[0].source, 'apple_pay');
    assert.equal(normalized.transactions[0].smsCreatedAt, '2026-12-27T15:10:00.000Z');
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

  it('renders dual-line cashflow curves with expense/income labels, KPIs, breakdown, and escapes inputs', () => {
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
          expenseCount: 6,
          incomeCount: 2,
          daysCount: 31,
          avgExpensePerDay: 6,
          breakdown: [{ title: 'Продукты', subtitle: '60% · 3 оп.', color: '#8ED1FC', amount: 112, type: 'expense' }]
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

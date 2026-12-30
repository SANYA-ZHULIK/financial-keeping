import { CURRENCY } from '../storage.js';
import { formatMoney, formatMonthNameOnly, formatNumber } from '../finance.js';
import { renderCashflowCurves, renderSegmentedRing, renderSplineWave } from '../charts.js';
import { esc } from '../utils.js';

export function renderAnalyticsTab(m, analyticsMode, trendScope = 'days') {
  const isForecast = analyticsMode === 'forecast';
  const mainVal = isForecast ? m.projectedEndBalance : m.flexibleRemaining;
  const mainLabel = isForecast ? 'Прогноз свободного остатка' : 'Свободный остаток';

  const isLive = Boolean(m.plan?.liveBalance);
  const totalOut = isForecast
    ? (m.projectedMonthExpense + (isLive ? m.unpaidFixedBills : m.totalFixedBills))
    : (isLive ? m.actualExpense : (m.actualExpense + m.totalFixedBills));
  const savedVal = isForecast ? Math.max(0, m.projectedTotalSavings) : m.actualSaved;
  const ratioTotal = m.incomeBase + totalOut + savedVal;
  const incShare = ratioTotal > 0 ? Math.round((m.incomeBase / ratioTotal) * 100) : 0;
  const expShare = ratioTotal > 0 ? Math.round((totalOut / ratioTotal) * 100) : 0;
  const savShare = ratioTotal > 0 ? Math.max(0, 100 - incShare - expShare) : 0;

  const segmentsHtml = [
    incShare > 0 ? `<div class="stacked-seg" style="width:${incShare}%; background:var(--chart-income);"></div>` : '',
    expShare > 0 ? `<div class="stacked-seg" style="width:${expShare}%; background:var(--chart-expense);"></div>` : '',
    savShare > 0 ? `<div class="stacked-seg" style="width:${savShare}%; background:var(--chart-saving);"></div>` : ''
  ].join('');

  const periodShort = formatMonthNameOnly(m.monthKey, m.payday);
  const scope = (trendScope === 'weeks' || trendScope === 'months') ? trendScope : 'days';

  const trendTitle = isForecast ? 'Прогноз накоплений' : 'Расходы и доходы';
  const trendHeaderRight = isForecast
    ? `<span class="chart-badge is-forecast num">${formatMoney(Math.max(0, m.projectedTotalSavings))}</span>`
    : `
      <div class="mini-toggle" role="tablist" aria-label="Масштаб графика">
        <button type="button" class="mini-toggle-btn ${scope === 'days' ? 'active' : ''}" data-action="analytics-trend-scope" data-val="days">Дни</button>
        <button type="button" class="mini-toggle-btn ${scope === 'weeks' ? 'active' : ''}" data-action="analytics-trend-scope" data-val="weeks">Недели</button>
        <button type="button" class="mini-toggle-btn ${scope === 'months' ? 'active' : ''}" data-action="analytics-trend-scope" data-val="months">Месяцы</button>
      </div>
    `;

  const activeSeries = scope === 'months'
    ? (m.periodHistory || [])
    : scope === 'weeks'
      ? (m.weeklySeries || [])
      : (m.dailySeries || []);

  const trendChartHtml = isForecast
    ? renderSplineWave(
        m.projectedSavingsBuckets,
        m.projectedSavingsLabels || m.splineLabels,
        'var(--chart-forecast)',
        { prefixLabel: 'К' }
      )
    : renderCashflowCurves({
        series: activeSeries,
        defaultIdx: scope === 'months' ? Math.max(0, activeSeries.length - 1) : null
      });

  const topLeaks = m.categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 3);

  return `
    <div class="toggle-row">
      <span style="font-size:13px; color:var(--text-secondary);">${esc(periodShort)}</span>
      <div class="pill-toggle">
        <button class="pill-toggle-btn ${!isForecast ? 'active' : ''}" data-action="analytics-mode" data-val="month">Факт</button>
        <button class="pill-toggle-btn ${isForecast ? 'active' : ''}" data-action="analytics-mode" data-val="forecast">Прогноз</button>
      </div>
    </div>

    <section class="surface">
      <div class="hero-top">
        <span>${mainLabel}</span>
        <span>Ср. трата ${formatMoney(m.avgDailySpend)}/день</span>
      </div>
      <div class="hero-number num" style="font-size:34px; color:${mainVal < 0 ? 'var(--coral)' : 'var(--text-primary)'}">
        ${formatNumber(mainVal)}<span class="unit">${CURRENCY}</span>
      </div>
      <div class="stacked-bar">
        ${segmentsHtml || '<div class="stacked-seg-empty"></div>'}
      </div>
      <div class="ratio-stats">
        <div>
          <div class="stat-label stat-label-key"><span class="stat-key-pill" style="background:var(--chart-income);"></span>Доходы</div>
          <div class="stat-val num" style="font-size:14.5px;">${formatMoney(m.incomeBase)}</div>
        </div>
        <div>
          <div class="stat-label stat-label-key"><span class="stat-key-pill" style="background:var(--chart-expense);"></span>${isForecast ? 'Прогноз трат' : 'Все расходы'}</div>
          <div class="stat-val num" style="font-size:14.5px;">${formatMoney(totalOut)}</div>
        </div>
        <div>
          <div class="stat-label stat-label-key"><span class="stat-key-pill" style="background:var(--chart-saving);"></span>${isForecast ? 'В копилку' : 'Копилка'}</div>
          <div class="stat-val num" style="font-size:14.5px;">${formatMoney(savedVal)}</div>
        </div>
      </div>
    </section>

    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Структура расходов</h2>
        <span class="num" style="font-size:13px; font-weight:600;">${formatMoney(m.actualExpense)}</span>
      </div>
      ${renderSegmentedRing(m.categoryStats, m.actualExpense)}
    </section>

    <section class="surface surface-tight">
      <div class="section-header" style="margin-bottom:10px;">
        <h2 class="section-title">${esc(trendTitle)}</h2>
        ${trendHeaderRight}
      </div>
      ${trendChartHtml}
    </section>

    <section class="surface surface-tight">
      <div class="section-header">
        <h2 class="section-title">Где можно сэкономить (−15%)</h2>
      </div>
      ${topLeaks.length === 0 ? `
        <div class="empty-state">Недостаточно данных за этот период.</div>
      ` : `
        <div class="clean-list">
          ${topLeaks.map((c) => {
            const cut15 = Math.round((c.spent * 0.15) * 10) / 10;
            return `
              <div class="clean-row">
                <div class="row-main">
                  <span class="row-bar" style="background:${c.color}"></span>
                  <div class="row-text">
                    <div class="row-title">${esc(c.name)}</div>
                    <div class="row-sub">Экономия ≈ ${formatMoney(cut15)}</div>
                  </div>
                </div>
                <div class="row-amount num">${formatMoney(c.spent)}</div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </section>
  `;
}

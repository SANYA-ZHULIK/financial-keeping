import { formatMoney } from './finance.js';

/**
 * Renders a crisp SVG Donut chart with legend for category expenses.
 */
export function renderDonutChart(categoryStats, totalExpense, currency) {
  const nonZero = categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  if (nonZero.length === 0 || totalExpense <= 0) {
    return `
      <div class="empty-state">
        <div class="empty-icon">🍩</div>
        <div class="empty-title">Пока нет расходов</div>
        <div class="empty-desc">Добавьте первую трату, чтобы увидеть структуру расходов по категориям.</div>
      </div>
    `;
  }

  const size = 152;
  const strokeWidth = 22;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;
  const segments = nonZero.map((cat) => {
    const share = cat.spent / totalExpense;
    const dash = Math.max(2, share * circumference - 2);
    const seg = `
      <circle
        cx="${size / 2}"
        cy="${size / 2}"
        r="${radius}"
        fill="none"
        stroke="${cat.color}"
        stroke-width="${strokeWidth}"
        stroke-dasharray="${dash} ${circumference}"
        stroke-dashoffset="${-offset}"
        stroke-linecap="butt"
      />
    `;
    offset += share * circumference;
    return seg;
  }).join('');

  const legend = nonZero.slice(0, 6).map((cat) => {
    const pct = Math.round((cat.spent / totalExpense) * 100);
    return `
      <div class="legend-item">
        <div class="legend-left">
          <span class="legend-dot" style="background:${cat.color}"></span>
          <span>${cat.emoji} ${cat.name}</span>
        </div>
        <div class="num" style="font-weight:700; white-space:nowrap;">
          ${pct}% <span style="color:var(--text-muted); font-weight:500;">(${formatMoney(cat.spent, currency)})</span>
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="donut-wrap">
      <div class="donut-svg-box">
        <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform: rotate(-90deg);">
          <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--bg-elevated)" stroke-width="${strokeWidth}" />
          ${segments}
        </svg>
        <div class="donut-center">
          <span class="donut-center-label">Всего</span>
          <span class="donut-center-val num">${formatMoney(totalExpense, currency)}</span>
        </div>
      </div>
      <div class="donut-legend">${legend}</div>
    </div>
  `;
}

/**
 * Renders a daily spending bar chart with a dashed safe daily limit line.
 */
export function renderDailyBarChart(spentByDay, dailyTarget, currency) {
  const days = spentByDay.length;
  const maxVal = Math.max(dailyTarget * 1.25, ...spentByDay, 100);

  const width = Math.max(320, days * 12);
  const height = 148;
  const padTop = 18;
  const padBottom = 24;
  const chartH = height - padTop - padBottom;
  const colW = width / days;
  const barW = Math.max(4, colW - 4);

  const limitY = dailyTarget > 0
    ? padTop + chartH - (Math.min(dailyTarget, maxVal) / maxVal) * chartH
    : null;

  const bars = spentByDay.map((val, idx) => {
    const h = val > 0 ? Math.max(3, (val / maxVal) * chartH) : 2;
    const x = idx * colW + (colW - barW) / 2;
    const y = padTop + chartH - h;
    const isOver = dailyTarget > 0 && val > dailyTarget;
    const fill = val === 0
      ? 'var(--border)'
      : isOver
        ? 'var(--danger)'
        : 'var(--accent)';
    const dayNum = idx + 1;
    const label = (dayNum === 1 || dayNum % 5 === 0 || dayNum === days)
      ? `<text x="${x + barW / 2}" y="${height - 6}" text-anchor="middle" fill="var(--text-muted)" font-size="10">${dayNum}</text>`
      : '';

    return `
      <g>
        <title>День ${dayNum}: ${formatMoney(val, currency)}</title>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${fill}" />
        ${label}
      </g>
    `;
  }).join('');

  const limitLine = limitY !== null
    ? `
      <line x1="0" y1="${limitY.toFixed(1)}" x2="${width}" y2="${limitY.toFixed(1)}" stroke="var(--amber)" stroke-width="1.5" stroke-dasharray="4 4" />
      <text x="${width - 4}" y="${Math.max(12, limitY - 5).toFixed(1)}" text-anchor="end" fill="var(--amber)" font-size="10" font-weight="600">
        Лимит: ${formatMoney(dailyTarget, currency)}/день
      </text>
    `
    : '';

  return `
    <div class="bar-chart-wrap">
      <svg width="100%" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" style="min-width: 310px; height: ${height}px; display:block;">
        ${bars}
        ${limitLine}
      </svg>
    </div>
  `;
}

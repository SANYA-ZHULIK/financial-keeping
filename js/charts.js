import { formatMoney, formatNumber } from './finance.js';
import { esc, sanitizeColor } from './utils.js';

let chartUidCounter = 0;

function formatCompactAxis(val) {
  const num = Number(val) || 0;
  if (num >= 10000) return `${Math.round(num / 1000)}k`;
  if (num >= 1000) {
    const k = Math.round((num / 1000) * 10) / 10;
    return `${String(k).replace('.', ',')}k`;
  }
  return formatNumber(Math.round(num));
}

function formatCurveValue(val, sign) {
  const num = Math.round(Number(val) || 0);
  if (num === 0) return '0';
  return `${sign} ${formatNumber(num)}`;
}

function getContrastInk(hexColor) {
  const hex = sanitizeColor(hexColor, '#71717A').slice(1);
  let r = 113;
  let g = 113;
  let b = 122;
  if (hex.length === 3) {
    r = parseInt(hex[0] + hex[0], 16);
    g = parseInt(hex[1] + hex[1], 16);
    b = parseInt(hex[2] + hex[2], 16);
  } else if (hex.length >= 6) {
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
  }
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum > 148 ? '#0A0A0C' : '#FFFFFF';
}

/**
 * Fritsch-Carlson monotone cubic Hermite spline — silky smooth curves with zero overshoot.
 */
function buildMonotonePath(pts) {
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;

  const dx = [];
  const dy = [];
  const slopes = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1].x - pts[i].x);
    dy.push(pts[i + 1].y - pts[i].y);
    slopes.push(dx[i] === 0 ? 0 : dy[i] / dx[i]);
  }

  const m = Array(n).fill(0);
  m[0] = slopes[0];
  m[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      m[i] = (w1 + w2) / (w1 / slopes[i - 1] + w2 / slopes[i]);
    }
  }

  // Clamp endpoint tangents so curve never overshoots flat segments
  for (let i = 0; i < n - 1; i++) {
    if (slopes[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / slopes[i];
      const b = m[i + 1] / slopes[i];
      const sq = a * a + b * b;
      if (sq > 9) {
        const t = 3 / Math.sqrt(sq);
        m[i] = t * a * slopes[i];
        m[i + 1] = t * b * slopes[i];
      }
    }
  }

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    const cp1x = pts[i].x + h;
    const cp1y = pts[i].y + h * m[i];
    const cp2x = pts[i + 1].x - h;
    const cp2y = pts[i + 1].y - h * m[i + 1];
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${pts[i + 1].x.toFixed(1)} ${pts[i + 1].y.toFixed(1)}`;
  }
  return d;
}

/**
 * Gently widens tiny pie slices (< 3.6%) so 1%–2% wedges remain visually crisp and tappable
 * while keeping larger slices faithful to real proportions and summing to exact 1.0.
 */
export function computeVisualPieShares(realShares) {
  if (!Array.isArray(realShares) || realShares.length <= 1) {
    return realShares.map(() => 1);
  }

  const n = realShares.length;
  const maxFloor = Math.min(0.024, 0.45 / n);
  const rampEnd = 0.036;

  const lifted = realShares.map((s) => {
    if (s <= 0) return 0;
    if (s >= rampEnd) return s;
    const t = s / rampEnd;
    return maxFloor + t * (rampEnd - maxFloor);
  });

  const extra = lifted.reduce((acc, v, i) => acc + Math.max(0, v - realShares[i]), 0);
  if (extra <= 0) return realShares.slice();

  const donorSum = realShares.reduce((acc, s) => (s >= rampEnd ? acc + (s - rampEnd) : acc), 0);
  if (donorSum <= extra || donorSum <= 0) {
    const total = lifted.reduce((a, b) => a + b, 0) || 1;
    return lifted.map((v) => v / total);
  }

  return lifted.map((v, i) => {
    if (realShares[i] >= rampEnd) {
      const surplus = realShares[i] - rampEnd;
      return v - extra * (surplus / donorSum);
    }
    return v;
  });
}

/**
 * Interactive solid filled pie chart with inline % labels and tactile radial wedge pop-out.
 */
export function renderSegmentedRing(categoryStats, totalExpense) {
  const sorted = categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  if (sorted.length === 0 || totalExpense <= 0) {
    return `
      <div class="empty-state">Добавьте расходы, чтобы увидеть структуру по категориям.</div>
    `;
  }

  const top = sorted.slice(0, 5).map((item) => ({
    ...item,
    color: sanitizeColor(item.color)
  }));
  const restSpent = sorted.slice(5).reduce((s, c) => s + c.spent, 0);
  const items = [...top];
  if (restSpent > 0) {
    // Avoid duplicating "Прочее" when the 'other' category is already in top items
    const hasOtherInTop = items.some((i) => i.id === 'other' || i.name === 'Прочее');
    items.push({
      id: '_rest',
      name: hasOtherInTop ? 'Остальные' : 'Прочее',
      color: '#71717A',
      spent: restSpent
    });
  }

  const size = 180;
  const cx = size / 2;
  const cy = size / 2;
  const r = 72;
  const popDist = 7.5;

  const realShares = items.map((item) => item.spent / totalExpense);
  const visualShares = computeVisualPieShares(realShares);

  let startAngle = -Math.PI / 2; // 12 o'clock, clockwise

  const slicesHtml = items.map((item, idx) => {
    const share = realShares[idx];
    const visualShare = visualShares[idx];
    const sweep = visualShare * Math.PI * 2;
    const endAngle = startAngle + sweep;
    const midAngle = startAngle + sweep / 2;
    const pct = Math.round(share * 100);
    const moneyStr = formatMoney(item.spent);
    const inkColor = getContrastInk(item.color);

    const popX = items.length > 1 ? Math.cos(midAngle) * popDist : 0;
    const popY = items.length > 1 ? Math.sin(midAngle) * popDist : 0;

    let shapeHtml;
    if (items.length === 1 || visualShare >= 0.999) {
      shapeHtml = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${item.color}" />`;
    } else {
      const x1 = cx + Math.cos(startAngle) * r;
      const y1 = cy + Math.sin(startAngle) * r;
      const x2 = cx + Math.cos(endAngle) * r;
      const y2 = cy + Math.sin(endAngle) * r;
      const largeArc = sweep > Math.PI ? 1 : 0;
      const d = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
      shapeHtml = `<path d="${d}" fill="${item.color}" stroke="var(--bg-surface)" stroke-width="1.6" stroke-linejoin="round" />`;
    }

    let labelHtml = '';
    if (pct >= 5) {
      const labelR = items.length === 1
        ? 0
        : visualShare >= 0.30
          ? r * 0.56
          : visualShare >= 0.12
            ? r * 0.64
            : r * 0.72;
      const lx = cx + Math.cos(midAngle) * labelR;
      const ly = cy + Math.sin(midAngle) * labelR;
      const fontSize = visualShare >= 0.16 ? 12.5 : visualShare >= 0.08 ? 11 : 9.8;
      labelHtml = `
        <text
          x="${lx.toFixed(1)}"
          y="${ly.toFixed(1)}"
          text-anchor="middle"
          dominant-baseline="central"
          class="pie-slice-label num"
          fill="${inkColor}"
          font-size="${fontSize}"
        >${pct}%</text>
      `;
    }

    startAngle = endAngle;

    return `
      <g
        class="pie-slice ${idx === 0 ? 'is-active' : ''}"
        style="--pop-x:${popX.toFixed(1)}px; --pop-y:${popY.toFixed(1)}px;"
        data-ring-idx="${idx}"
        data-ring-cat-id="${esc(item.id)}"
        data-ring-pct="${pct}%"
        data-ring-name="${esc(item.name)}"
        data-ring-amount="${esc(moneyStr)}"
        data-ring-color="${item.color}"
        role="button"
        tabindex="0"
        aria-label="${esc(item.name)}: ${pct}%, ${esc(moneyStr)}"
      >
        ${shapeHtml}
        ${labelHtml}
      </g>
    `;
  }).join('');

  const topPct = Math.round((items[0].spent / totalExpense) * 100);
  const topMoney = formatMoney(items[0].spent);

  return `
    <div class="pie-card-wrap" data-ring-chart="1">
      <button
        type="button"
        class="pie-active-bar"
        data-action="goto-category-history"
        data-cat-id="${esc(items[0].id)}"
        data-ring-link="1"
        aria-label="Открыть операции категории ${esc(items[0].name)}"
      >
        <div class="pie-active-left">
          <span class="pie-active-name" data-ring-readout="name">${esc(items[0].name)}</span>
        </div>
        <div class="pie-active-right num">
          <span class="pie-active-amt" data-ring-readout="amount">${topMoney}</span>
          <svg class="pie-active-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
        </div>
      </button>

      <div class="ring-layout">
        <div class="pie-box">
          <svg class="pie-svg" viewBox="0 0 ${size} ${size}">
            ${slicesHtml}
          </svg>
        </div>

        <div class="bar-legend">
          ${items.map((item, idx) => {
            const pct = Math.round((item.spent / totalExpense) * 100);
            const moneyStr = formatMoney(item.spent);
            return `
              <button
                type="button"
                class="bar-legend-item ${idx === 0 ? 'is-active' : ''}"
                data-ring-idx="${idx}"
                data-ring-cat-id="${esc(item.id)}"
                data-ring-pct="${pct}%"
                data-ring-name="${esc(item.name)}"
                data-ring-amount="${esc(moneyStr)}"
                data-ring-color="${item.color}"
                aria-label="${esc(item.name)}: ${pct}%, ${esc(moneyStr)}"
              >
                <div class="bar-legend-left">
                  <span class="legend-swatch" style="background:${item.color}"></span>
                  <span class="legend-name">${esc(item.name)}</span>
                </div>
                <span class="legend-pct num">${pct}%</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;
}

function formatOpsCount(n) {
  const count = Number(n) || 0;
  return `${count} оп.`;
}

/**
 * Dual-curve Expenses (−) vs Income (+) monotone spline chart with direct point labels,
 * vertical active indicator line, and interactive per-point detailed statistics panel.
 */
export function renderCashflowCurves({ series = null, expenses = [], incomes = [], labels = [], fullLabels = [], defaultIdx = null }) {
  const normalizedSeries = Array.isArray(series) && series.length > 0
    ? series.map((pt) => {
        const exp = Math.max(0, Number(pt.expense) || 0);
        const inc = Math.max(0, Number(pt.income) || 0);
        const net = Number.isFinite(Number(pt.net)) ? Number(pt.net) : Math.round((inc - exp) * 100) / 100;
        return {
          label: String(pt.label ?? ''),
          fullLabel: String(pt.fullLabel ?? pt.shortLabel ?? pt.label ?? ''),
          expense: exp,
          income: inc,
          net,
          expenseCount: Number(pt.expenseCount) || 0,
          incomeCount: Number(pt.incomeCount) || 0,
          daysCount: Number(pt.daysCount) || 1,
          avgExpensePerDay: Number(pt.avgExpensePerDay) || 0,
          breakdown: Array.isArray(pt.breakdown) ? pt.breakdown : []
        };
      })
    : Array.from({ length: Math.max(expenses.length, incomes.length, labels.length) }, (_, i) => {
        const exp = Math.max(0, Number(expenses[i]) || 0);
        const inc = Math.max(0, Number(incomes[i]) || 0);
        return {
          label: String(labels[i] ?? ''),
          fullLabel: String(fullLabels[i] ?? labels[i] ?? ''),
          expense: exp,
          income: inc,
          net: Math.round((inc - exp) * 100) / 100,
          expenseCount: exp > 0 ? 1 : 0,
          incomeCount: inc > 0 ? 1 : 0,
          daysCount: 1,
          avgExpensePerDay: exp,
          breakdown: []
        };
      });

  const n = normalizedSeries.length;
  const expVals = normalizedSeries.map((s) => s.expense);
  const incVals = normalizedSeries.map((s) => s.income);

  const maxAll = Math.max(...expVals, ...incVals);
  if (n < 2 || maxAll <= 0) {
    return `
      <div class="empty-state">Добавьте расходы или доходы, чтобы увидеть динамику.</div>
    `;
  }

  // Pick sensible default active index: explicit defaultIdx, else last non-zero column
  let activeIdx = Number.isInteger(defaultIdx) && defaultIdx >= 0 && defaultIdx < n ? defaultIdx : n - 1;
  if (defaultIdx === null) {
    for (let i = n - 1; i >= 0; i--) {
      if (expVals[i] > 0 || incVals[i] > 0) {
        activeIdx = i;
        break;
      }
    }
  }

  const colStep = n > 7 ? 68 : 78;
  const padX = 44;
  const width = Math.max(320, padX * 2 + (n - 1) * colStep);
  const height = 164;
  const padTop = 30;
  const padBottom = 30;
  const plotH = height - padTop - padBottom;
  const yBase = padTop + plotH;

  const toPt = (v, i) => ({
    x: padX + (i / (n - 1)) * (width - padX * 2),
    y: padTop + plotH - (v / maxAll) * plotH,
    v
  });

  const expPts = expVals.map(toPt);
  const incPts = incVals.map(toPt);

  const expPath = buildMonotonePath(expPts);
  const incPath = buildMonotonePath(incPts);
  const expArea = `${expPath} L ${expPts[n - 1].x.toFixed(1)} ${yBase.toFixed(1)} L ${expPts[0].x.toFixed(1)} ${yBase.toFixed(1)} Z`;
  const incArea = `${incPath} L ${incPts[n - 1].x.toFixed(1)} ${yBase.toFixed(1)} L ${incPts[0].x.toFixed(1)} ${yBase.toFixed(1)} Z`;

  const uidNum = ++chartUidCounter;
  const expGradId = `cf-exp-grad-${uidNum}`;
  const incGradId = `cf-inc-grad-${uidNum}`;

  const columnsHtml = normalizedSeries.map((item, idx) => {
    const ep = expPts[idx];
    const ip = incPts[idx];
    const isActive = idx === activeIdx;
    const hitW = (width - padX * 2) / Math.max(1, n - 1);
    const hitX = Math.max(0, ep.x - hitW / 2);

    // Smart label vertical placement so −expense and +income labels never collide
    const expIsHigher = ep.y <= ip.y;
    let expLabelY = expIsHigher ? ep.y - 12 : ep.y + 17;
    let incLabelY = expIsHigher ? ip.y + 17 : ip.y - 12;

    if (Math.abs(expLabelY - incLabelY) < 16) {
      if (expIsHigher) {
        expLabelY = Math.min(expLabelY, ep.y - 13);
        incLabelY = Math.max(incLabelY, ip.y + 18);
      } else {
        incLabelY = Math.min(incLabelY, ip.y - 13);
        expLabelY = Math.max(expLabelY, ep.y + 18);
      }
    }

    expLabelY = Math.max(13, Math.min(height - 8, expLabelY));
    incLabelY = Math.max(13, Math.min(height - 8, incLabelY));

    const showExpLabel = ep.v > 0 || isActive;
    const showIncLabel = ip.v > 0 || isActive;

    return `
      <g
        class="cf-col ${isActive ? 'is-active' : ''}"
        data-cf-idx="${idx}"
        role="button"
        tabindex="0"
        aria-label="${esc(item.fullLabel)}: расходы ${esc(formatMoney(ep.v))}, доходы ${esc(formatMoney(ip.v))}"
      >
        <rect x="${hitX.toFixed(1)}" y="0" width="${hitW.toFixed(1)}" height="${height}" fill="transparent" />
        <line class="cf-guide" x1="${ep.x.toFixed(1)}" y1="6" x2="${ep.x.toFixed(1)}" y2="${height - 4}" />

        <circle class="cf-halo cf-halo-inc" cx="${ip.x.toFixed(1)}" cy="${ip.y.toFixed(1)}" r="9.5" />
        <circle class="cf-dot cf-dot-inc" cx="${ip.x.toFixed(1)}" cy="${ip.y.toFixed(1)}" r="3.4" />

        <circle class="cf-halo cf-halo-exp" cx="${ep.x.toFixed(1)}" cy="${ep.y.toFixed(1)}" r="9.5" />
        <circle class="cf-dot cf-dot-exp" cx="${ep.x.toFixed(1)}" cy="${ep.y.toFixed(1)}" r="3.4" />

        ${showIncLabel ? `
          <text x="${ip.x.toFixed(1)}" y="${incLabelY.toFixed(1)}" text-anchor="middle" class="cf-val cf-val-inc num">${esc(formatCurveValue(ip.v, '+'))}</text>
        ` : ''}
        ${showExpLabel ? `
          <text x="${ep.x.toFixed(1)}" y="${expLabelY.toFixed(1)}" text-anchor="middle" class="cf-val cf-val-exp num">${esc(formatCurveValue(ep.v, '−'))}</text>
        ` : ''}
      </g>
    `;
  }).join('');

  const axisHtml = normalizedSeries.map((item, idx) => {
    const xPct = ((expPts[idx].x / width) * 100).toFixed(2);
    return `
      <button
        type="button"
        class="cf-axis-btn ${idx === activeIdx ? 'is-active' : ''}"
        style="left:${xPct}%;"
        data-cf-idx="${idx}"
      >${esc(item.label)}</button>
    `;
  }).join('');

  const detailPanesHtml = normalizedSeries.map((item, idx) => {
    const netClass = item.net > 0 ? 'is-positive' : item.net < 0 ? 'is-negative' : '';
    const netText = item.net > 0 ? `+${formatNumber(item.net)}` : formatNumber(item.net);
    const avgBadge = item.daysCount > 1 && item.expense > 0
      ? `<span class="cf-pane-avg num">≈ ${formatMoney(item.avgExpensePerDay)}/день</span>`
      : `<span class="cf-pane-avg">BYN</span>`;

    const visibleLimit = 4;
    const totalItems = item.breakdown.length;
    const hasMore = totalItems > visibleLimit;

    const breakdownHtml = totalItems > 0
      ? `
        <div class="cf-breakdown-wrap ${hasMore ? 'has-more' : ''}" data-cf-breakdown="1">
          <div class="cf-breakdown-list">
            ${item.breakdown.map((b, bIdx) => {
              const safeColor = sanitizeColor(b.color);
              const prefix = b.type === 'income' ? '+' : '−';
              const amtClass = b.type === 'income' ? 'is-income' : 'is-expense';
              const extraClass = bIdx >= visibleLimit ? 'cf-breakdown-extra' : '';
              const txAttrs = b.id
                ? `data-action="edit-tx" data-id="${esc(b.id)}" role="button" tabindex="0"`
                : '';
              return `
                <div class="cf-breakdown-row ${extraClass} ${b.id ? 'is-clickable' : ''}" ${txAttrs}>
                  <div class="cf-breakdown-left">
                    <span class="cf-breakdown-bar" style="background:${safeColor}"></span>
                    <div class="cf-breakdown-text">
                      <span class="cf-breakdown-title">${esc(b.title)}</span>
                      ${b.subtitle ? `<span class="cf-breakdown-sub">${esc(b.subtitle)}</span>` : ''}
                    </div>
                  </div>
                  <span class="cf-breakdown-amt ${amtClass} num">${prefix}${formatMoney(b.amount)}</span>
                </div>
              `;
            }).join('')}
          </div>
          ${hasMore ? `
            <button
              type="button"
              class="cf-expand-btn"
              data-action="cf-toggle-expand"
              data-total="${totalItems}"
              aria-expanded="false"
            >
              <span class="cf-expand-label">Показать все (${totalItems})</span>
              <svg class="cf-expand-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
            </button>
          ` : ''}
        </div>
      `
      : `<div class="cf-breakdown-empty">Нет операций за этот отрезок</div>`;

    return `
      <div class="cf-detail-pane ${idx === activeIdx ? 'is-active' : ''}" data-cf-pane="${idx}">
        <div class="cf-pane-head">
          <span class="cf-pane-title">${esc(item.fullLabel)}</span>
          ${avgBadge}
        </div>
        <div class="cf-kpi-grid">
          <div class="cf-kpi-box">
            <span class="cf-kpi-label">Расходы</span>
            <span class="cf-kpi-val is-expense num">−${formatNumber(item.expense)}</span>
            <span class="cf-kpi-sub">${formatOpsCount(item.expenseCount)}</span>
          </div>
          <div class="cf-kpi-box">
            <span class="cf-kpi-label">Доходы</span>
            <span class="cf-kpi-val is-income num">+${formatNumber(item.income)}</span>
            <span class="cf-kpi-sub">${formatOpsCount(item.incomeCount)}</span>
          </div>
          <div class="cf-kpi-box">
            <span class="cf-kpi-label">Итог</span>
            <span class="cf-kpi-val ${netClass} num">${netText}</span>
            <span class="cf-kpi-sub">${item.net >= 0 ? 'В плюсе' : 'В минусе'}</span>
          </div>
        </div>
        ${breakdownHtml}
      </div>
    `;
  }).join('');

  return `
    <div class="cf-chart" data-cf-chart="1">
      <div class="cf-scroll" data-cf-scroll="1">
        <div class="cf-canvas" style="min-width:${width}px;">
          <svg class="chart-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
            <defs>
              <linearGradient id="${expGradId}" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="var(--chart-expense)" stop-opacity="0.14" />
                <stop offset="100%" stop-color="var(--chart-expense)" stop-opacity="0" />
              </linearGradient>
              <linearGradient id="${incGradId}" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="var(--chart-flow-income)" stop-opacity="0.13" />
                <stop offset="100%" stop-color="var(--chart-flow-income)" stop-opacity="0" />
              </linearGradient>
            </defs>
            <line x1="8" y1="${yBase}" x2="${width - 8}" y2="${yBase}" stroke="var(--chart-grid)" />
            <path d="${incArea}" fill="url(#${incGradId})" />
            <path d="${expArea}" fill="url(#${expGradId})" />
            <path d="${incPath}" fill="none" stroke="var(--chart-flow-income)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
            <path d="${expPath}" fill="none" stroke="var(--chart-expense)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
            ${columnsHtml}
          </svg>
          <div class="cf-axis-row" style="width:${width}px;">
            ${axisHtml}
          </div>
        </div>
      </div>

      <div class="cf-details">
        ${detailPanesHtml}
      </div>
    </div>
  `;
}

/**
 * Fintech capsule bar chart (kept exported for compatibility).
 */
export function renderSpendingBars(values, labels, accentVar = 'var(--chart-spend)') {
  const safeVals = values.length >= 2
    ? values.map((v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0))
    : [0, 0, 0, 0, 0, 0];

  const maxVal = Math.max(...safeVals);
  if (maxVal <= 0) {
    return `
      <div class="empty-state">Расходов за этот период пока нет.</div>
    `;
  }

  const width = 340;
  const height = 132;
  const padTop = 18;
  const padBottom = 10;
  const padLeft = 4;
  const padRight = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  let peakIdx = 0;
  for (let i = 1; i < safeVals.length; i++) {
    if (safeVals[i] >= safeVals[peakIdx]) peakIdx = i;
  }

  const count = safeVals.length;
  const slotW = plotW / count;
  const barW = Math.min(28, Math.max(14, slotW * 0.46));
  const yZero = padTop + plotH;

  const barsHtml = safeVals.map((val, idx) => {
    const cx = padLeft + slotW * (idx + 0.5);
    const x = cx - barW / 2;
    const h = val > 0 ? Math.max(8, (val / maxVal) * plotH) : 0;
    const y = yZero - h;
    const lbl = labels[idx] || '';
    return `
      <g
        class="bar-col ${idx === peakIdx ? 'is-active' : ''}"
        data-chart-idx="${idx}"
        data-chart-label="с ${esc(lbl)}"
        data-chart-value="${esc(formatMoney(val))}"
        tabindex="0"
        role="button"
      >
        <rect x="${x.toFixed(1)}" y="${padTop}" width="${barW.toFixed(1)}" height="${plotH}" rx="${(barW / 2).toFixed(1)}" fill="var(--chart-track)" />
        ${h > 0 ? `<rect class="bar-fill" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(barW / 2, h / 2).toFixed(1)}" fill="${accentVar}" />` : ''}
      </g>
    `;
  }).join('');

  return `
    <div class="interactive-chart" data-interactive-chart="1">
      <div class="chart-readout">
        <span class="chart-readout-label" data-chart-readout="label">Пик · с ${esc(labels[peakIdx] || '')}</span>
        <span class="chart-readout-val num" data-chart-readout="value">${formatMoney(safeVals[peakIdx])}</span>
      </div>
      <svg class="chart-svg" width="100%" viewBox="0 0 ${width} ${height}">
        ${barsHtml}
      </svg>
      <div class="spline-axis spline-axis-bars">
        ${labels.map((lbl, idx) => `<span class="${idx === peakIdx ? 'active' : ''}" data-chart-axis="${idx}">${esc(lbl)}</span>`).join('')}
      </div>
    </div>
  `;
}

/**
 * Silky monotone cubic area spline with soft gradient fill, subtle gridlines, and tap-to-inspect nodes.
 */
export function renderSplineWave(values, labels, strokeColor = '#D4FF52', options = {}) {
  const width = 340;
  const height = 132;
  const padLeft = 8;
  const padRight = 40;
  const padTop = 16;
  const padBottom = 14;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const isCssVar = typeof strokeColor === 'string' && strokeColor.startsWith('var(');
  const safeStroke = isCssVar ? strokeColor : sanitizeColor(strokeColor, '#D4FF52');

  const safeVals = values.length >= 2
    ? values.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
    : [0, 0, 0, 0, 0, 0];

  const rawMax = Math.max(...safeVals);
  const maxVal = Math.max(rawMax, 1);
  const minVal = Math.min(...safeVals, 0);
  const span = Math.max(1, maxVal - minVal);

  const pts = safeVals.map((v, i) => {
    const x = padLeft + (i / (safeVals.length - 1)) * plotW;
    const y = padTop + plotH - ((v - minVal) / span) * plotH;
    return { x, y, v };
  });

  const linePath = buildMonotonePath(pts);
  const yBase = padTop + plotH;
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${yBase.toFixed(1)} L ${pts[0].x.toFixed(1)} ${yBase.toFixed(1)} Z`;

  const gradId = `spline-grad-${++chartUidCounter}`;
  const activeIdx = pts.length - 1;
  const yMid = padTop + plotH / 2;
  const prefixLabel = options.prefixLabel || 'К';

  const nodesHtml = pts.map((pt, idx) => {
    const isActive = idx === activeIdx;
    const lbl = labels[idx] || '';
    const hitW = plotW / Math.max(1, pts.length - 1);
    const hitX = Math.max(0, pt.x - hitW / 2);
    return `
      <g
        class="spline-node ${isActive ? 'is-active' : ''}"
        data-chart-idx="${idx}"
        data-chart-label="${esc(prefixLabel)} ${esc(lbl)}"
        data-chart-value="${esc(formatMoney(pt.v))}"
        tabindex="0"
        role="button"
        aria-label="${esc(lbl)}: ${esc(formatMoney(pt.v))}"
      >
        <rect x="${hitX.toFixed(1)}" y="0" width="${hitW.toFixed(1)}" height="${height}" fill="transparent" />
        <line
          class="spline-guide"
          x1="${pt.x.toFixed(1)}"
          y1="${padTop}"
          x2="${pt.x.toFixed(1)}"
          y2="${yBase}"
          stroke="${safeStroke}"
          stroke-opacity="0.28"
          stroke-width="1"
          stroke-dasharray="3 3"
        />
        <circle
          class="spline-halo"
          cx="${pt.x.toFixed(1)}"
          cy="${pt.y.toFixed(1)}"
          r="9"
          fill="${safeStroke}"
          fill-opacity="0.18"
        />
        <circle
          class="spline-dot"
          cx="${pt.x.toFixed(1)}"
          cy="${pt.y.toFixed(1)}"
          r="4.2"
          fill="var(--bg-surface)"
          stroke="${safeStroke}"
          stroke-width="2.4"
        />
      </g>
    `;
  }).join('');

  return `
    <div class="interactive-chart" data-interactive-chart="1">
      <div class="chart-readout">
        <span class="chart-readout-label" data-chart-readout="label">${esc(prefixLabel)} ${esc(labels[activeIdx] || '')}</span>
        <span class="chart-readout-val num" data-chart-readout="value">${formatMoney(safeVals[activeIdx])}</span>
      </div>
      <svg class="chart-svg" width="100%" viewBox="0 0 ${width} ${height}">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${safeStroke}" stop-opacity="0.26" />
            <stop offset="100%" stop-color="${safeStroke}" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        <line x1="${padLeft}" y1="${padTop}" x2="${width - padRight}" y2="${padTop}" stroke="var(--chart-grid)" stroke-dasharray="3 4" />
        <line x1="${padLeft}" y1="${yMid}" x2="${width - padRight}" y2="${yMid}" stroke="var(--chart-grid)" stroke-dasharray="3 4" />
        <line x1="${padLeft}" y1="${yBase}" x2="${width - padRight}" y2="${yBase}" stroke="var(--chart-grid)" />
        <text x="${width - 2}" y="${padTop + 3}" text-anchor="end" class="chart-y-label">${esc(formatCompactAxis(rawMax))}</text>
        <text x="${width - 2}" y="${yMid + 3}" text-anchor="end" class="chart-y-label">${esc(formatCompactAxis(rawMax / 2))}</text>
        <text x="${width - 2}" y="${yBase + 3}" text-anchor="end" class="chart-y-label">0</text>
        <path d="${areaPath}" fill="url(#${gradId})" />
        <path d="${linePath}" fill="none" stroke="${safeStroke}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
        ${nodesHtml}
      </svg>
      <div class="spline-axis spline-axis-padded">
        ${labels.map((lbl, idx) => `<span class="${idx === activeIdx ? 'active' : ''}" data-chart-axis="${idx}">${esc(lbl)}</span>`).join('')}
      </div>
    </div>
  `;
}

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
 * Interactive segmented donut ring with exact round-cap gap geometry.
 */
export function renderSegmentedRing(categoryStats, totalExpense) {
  const sorted = categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  const size = 156;
  const stroke = 10;
  const r = (size - stroke - 8) / 2;
  const circ = 2 * Math.PI * r;

  if (sorted.length === 0 || totalExpense <= 0) {
    return `
      <div class="empty-state">Добавьте расходы, чтобы увидеть структуру по категориям.</div>
    `;
  }

  const top = sorted.slice(0, 4).map((item) => ({
    ...item,
    color: sanitizeColor(item.color)
  }));
  const restSpent = sorted.slice(4).reduce((s, c) => s + c.spent, 0);
  const items = [...top];
  if (restSpent > 0) {
    // Avoid duplicating "Прочее" when the 'other' category is already in top 4
    const hasOtherInTop = items.some((i) => i.id === 'other' || i.name === 'Прочее');
    items.push({
      id: '_rest',
      name: hasOtherInTop ? 'Остальные' : 'Прочее',
      color: '#71717A',
      spent: restSpent
    });
  }

  // Exact visual gap between round-capped arcs (round caps add `stroke` total length)
  const visualGap = items.length > 1 ? 5 : 0;
  let offset = 0;

  const arcs = items.map((item, idx) => {
    const share = item.spent / totalExpense;
    const slot = share * circ;
    let dash;
    let dashOffset;
    let arcStroke = stroke;

    if (items.length === 1) {
      dash = circ;
      dashOffset = 0;
    } else if (slot > stroke + visualGap + 1) {
      dash = slot - stroke - visualGap;
      dashOffset = -(offset + (slot - dash) / 2);
    } else {
      // Very small slice: draw a neat proportional dot centered inside its slot without overlapping neighbors
      arcStroke = Math.max(5, Math.min(stroke, slot - 2));
      dash = 0.5;
      dashOffset = -(offset + slot / 2);
    }

    const pct = Math.round(share * 100);
    const arc = `
      <circle
        class="ring-arc ${idx === 0 ? 'is-active' : ''}"
        data-ring-idx="${idx}"
        data-ring-pct="${pct}%"
        data-ring-name="${esc(item.name)}"
        data-ring-amount="${esc(formatMoney(item.spent))}"
        cx="${size / 2}"
        cy="${size / 2}"
        r="${r}"
        fill="none"
        stroke="${item.color}"
        stroke-width="${arcStroke}"
        stroke-dasharray="${dash.toFixed(2)} ${circ.toFixed(2)}"
        stroke-dashoffset="${dashOffset.toFixed(2)}"
        stroke-linecap="round"
      />
    `;
    offset += slot;
    return arc;
  }).join('');

  const topPct = Math.round((items[0].spent / totalExpense) * 100);

  return `
    <div class="ring-layout" data-ring-chart="1">
      <div class="ring-box">
        <svg class="ring-svg" viewBox="0 0 ${size} ${size}" aria-hidden="true">
          <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--chart-track)" stroke-width="${stroke}" />
          ${arcs}
        </svg>
        <div class="ring-center">
          <span class="ring-pct num" data-ring-readout="pct">${topPct}%</span>
          <span class="ring-sub" data-ring-readout="name">${esc(items[0].name)}</span>
          <span class="ring-amt num" data-ring-readout="amount">${formatMoney(items[0].spent)}</span>
        </div>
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
              data-ring-pct="${pct}%"
              data-ring-name="${esc(item.name)}"
              data-ring-amount="${esc(moneyStr)}"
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
  `;
}

/**
 * Fintech capsule bar chart for discrete period spending intervals.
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

  const nonZeroVals = safeVals.filter((v) => v > 0);
  const avgVal = nonZeroVals.length > 0
    ? nonZeroVals.reduce((s, v) => s + v, 0) / safeVals.length
    : 0;

  // Highlight the peak interval by default
  let peakIdx = 0;
  for (let i = 1; i < safeVals.length; i++) {
    if (safeVals[i] >= safeVals[peakIdx]) peakIdx = i;
  }

  const count = safeVals.length;
  const slotW = plotW / count;
  const barW = Math.min(28, Math.max(14, slotW * 0.46));

  const yMax = padTop;
  const yMid = padTop + plotH / 2;
  const yZero = padTop + plotH;
  const yAvg = yZero - (avgVal / maxVal) * plotH;

  const gridHtml = `
    <line x1="${padLeft}" y1="${yMax}" x2="${width - padRight}" y2="${yMax}" stroke="var(--chart-grid)" stroke-dasharray="3 4" />
    <line x1="${padLeft}" y1="${yMid}" x2="${width - padRight}" y2="${yMid}" stroke="var(--chart-grid)" stroke-dasharray="3 4" />
    <line x1="${padLeft}" y1="${yZero}" x2="${width - padRight}" y2="${yZero}" stroke="var(--chart-grid)" />
    <text x="${width - 2}" y="${yMax + 3}" text-anchor="end" class="chart-y-label">${esc(formatCompactAxis(maxVal))}</text>
    <text x="${width - 2}" y="${yMid + 3}" text-anchor="end" class="chart-y-label">${esc(formatCompactAxis(maxVal / 2))}</text>
    <text x="${width - 2}" y="${yZero + 3}" text-anchor="end" class="chart-y-label">0</text>
  `;

  const avgLineHtml = avgVal > 0 && avgVal < maxVal * 0.92
    ? `<line x1="${padLeft}" y1="${yAvg.toFixed(1)}" x2="${width - padRight}" y2="${yAvg.toFixed(1)}" stroke="${accentVar}" stroke-opacity="0.35" stroke-width="1.2" stroke-dasharray="4 4" />`
    : '';

  const barsHtml = safeVals.map((val, idx) => {
    const cx = padLeft + slotW * (idx + 0.5);
    const x = cx - barW / 2;
    const ratio = val / maxVal;
    const h = val > 0 ? Math.max(8, ratio * plotH) : 0;
    const y = yZero - h;
    const isActive = idx === peakIdx;
    const lbl = labels[idx] || '';

    return `
      <g
        class="bar-col ${isActive ? 'is-active' : ''}"
        data-chart-idx="${idx}"
        data-chart-label="с ${esc(lbl)}"
        data-chart-value="${esc(formatMoney(val))}"
        tabindex="0"
        role="button"
        aria-label="${esc(lbl)}: ${esc(formatMoney(val))}"
      >
        <rect
          x="${(cx - slotW / 2).toFixed(1)}"
          y="${padTop - 8}"
          width="${slotW.toFixed(1)}"
          height="${plotH + 14}"
          fill="transparent"
        />
        <rect
          x="${x.toFixed(1)}"
          y="${padTop}"
          width="${barW.toFixed(1)}"
          height="${plotH}"
          rx="${(barW / 2).toFixed(1)}"
          fill="var(--chart-track)"
        />
        ${h > 0 ? `
          <rect
            class="bar-fill"
            x="${x.toFixed(1)}"
            y="${y.toFixed(1)}"
            width="${barW.toFixed(1)}"
            height="${h.toFixed(1)}"
            rx="${Math.min(barW / 2, h / 2).toFixed(1)}"
            fill="${accentVar}"
          />
        ` : ''}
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
        ${gridHtml}
        ${avgLineHtml}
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

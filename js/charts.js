import { esc, sanitizeColor } from './utils.js';

/**
 * Clean, dot-free minimalist SVG charts.
 */

export function renderSegmentedRing(categoryStats, totalExpense) {
  const sorted = categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  const size = 138;
  const stroke = 12;
  const r = (size - stroke) / 2;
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
      color: '#5A5A62',
      spent: restSpent
    });
  }

  const baseGapPx = items.length > 1 ? 16 : 0;
  let offset = 0;

  const arcs = items.map((item) => {
    const share = item.spent / totalExpense;
    const rawLen = share * circ;
    const effectiveGap = items.length > 1 ? Math.min(baseGapPx, rawLen * 0.45) : 0;
    const dash = Math.max(2, rawLen - effectiveGap);
    const arc = `
      <circle
        cx="${size / 2}"
        cy="${size / 2}"
        r="${r}"
        fill="none"
        stroke="${item.color}"
        stroke-width="${stroke}"
        stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"
        stroke-dashoffset="${(-offset - effectiveGap / 2).toFixed(1)}"
        stroke-linecap="round"
      />
    `;
    offset += rawLen;
    return arc;
  }).join('');

  const topPct = Math.round((items[0].spent / totalExpense) * 100);

  return `
    <div class="ring-layout">
      <div class="ring-box">
        <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform: rotate(-105deg);">
          <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="${stroke}" />
          ${arcs}
        </svg>
        <div class="ring-center">
          <span class="ring-pct num">${topPct}%</span>
          <span class="ring-sub">${esc(items[0].name)}</span>
        </div>
      </div>

      <div class="bar-legend">
        ${items.map((item) => {
          const pct = Math.round((item.spent / totalExpense) * 100);
          return `
            <div class="bar-legend-item">
              <div class="bar-legend-left">
                <span class="legend-swatch" style="background:${item.color}"></span>
                <span class="legend-name">${esc(item.name)}</span>
              </div>
              <span class="legend-pct num">${pct}%</span>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

export function renderSplineWave(values, labels, strokeColor = '#D4FF52') {
  const width = 340;
  const height = 70;
  const padX = 6;
  const padY = 10;
  const safeStroke = sanitizeColor(strokeColor, '#D4FF52');

  const safeVals = values.length >= 2 ? values.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)) : [0, 0, 0, 0, 0, 0];
  const maxVal = Math.max(...safeVals, 1);
  const minVal = Math.min(...safeVals, 0);
  const span = Math.max(1, maxVal - minVal);

  const pts = safeVals.map((v, i) => {
    const x = padX + (i / (safeVals.length - 1)) * (width - padX * 2);
    const y = height - padY - ((v - minVal) / span) * (height - padY * 2);
    return { x, y };
  });

  let path = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.max(padY / 2, Math.min(height - padY / 2, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.max(padY / 2, Math.min(height - padY / 2, p2.y - (p3.x === p1.x ? 0 : (p3.y - p1.y) / 6)));

    path += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  return `
    <svg width="100%" viewBox="0 0 ${width} ${height}" style="display:block; overflow:visible;">
      <path d="${path}" fill="none" stroke="${safeStroke}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <div class="spline-axis">
      ${labels.map((lbl, idx) => `<span class="${idx === labels.length - 1 ? 'active' : ''}">${esc(lbl)}</span>`).join('')}
    </div>
  `;
}

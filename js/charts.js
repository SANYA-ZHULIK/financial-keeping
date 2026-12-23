/**
 * Signature visual components inspired by minimal matte-obsidian & precision fintech UI.
 * Zero external libraries — crisp inline SVG + semantic HTML.
 */

/**
 * Small circular progress ring with centered number/label (Reference 1 style).
 */
export function renderMiniRing(pct, centerText, small = false) {
  const size = small ? 40 : 50;
  const stroke = small ? 3 : 3.4;
  const r = (size - stroke * 2) / 2;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct || 0));
  const dash = (clamped / 100) * circ;

  return `
    <div class="ring-badge ${small ? 'ring-badge-sm' : ''}">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="${stroke}" />
        <circle
          cx="${size / 2}"
          cy="${size / 2}"
          r="${r}"
          fill="none"
          stroke="var(--text-primary)"
          stroke-width="${stroke}"
          stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"
          stroke-linecap="round"
        />
      </svg>
      <span class="ring-badge-text num">${centerText}</span>
    </div>
  `;
}

/**
 * Dot-matrix spending discipline grid (Reference 1 calendar dots).
 */
export function renderDotMatrix(spentByDay, dailyTarget, daysElapsed, mode) {
  const dots = spentByDay.map((val, idx) => {
    const dayNum = idx + 1;
    let cls = 'day-dot';
    if (mode === 'future' || (mode === 'current' && dayNum > daysElapsed)) {
      cls += ''; // future dim dot
    } else {
      if (dailyTarget > 0 && val > dailyTarget) {
        cls += ' over';
      } else if (val === 0 || (dailyTarget > 0 && val <= dailyTarget * 0.65)) {
        cls += ' saved';
      } else {
        cls += ' ok';
      }
      if (mode === 'current' && dayNum === daysElapsed) {
        cls += ' today';
      }
    }
    return `<span class="${cls}" title="День ${dayNum}"></span>`;
  }).join('');

  return `<div class="dot-grid">${dots}</div>`;
}

/**
 * Rounded-cap segmented donut ring (Reference 2 left chart).
 */
export function renderSegmentedRing(categoryStats, totalExpense) {
  const sorted = categoryStats
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  const size = 148;
  const stroke = 14;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;

  if (sorted.length === 0 || totalExpense <= 0) {
    return {
      chartHtml: `
        <div class="ring-chart-wrap">
          <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
            <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="${stroke}" />
          </svg>
          <div class="ring-chart-center">
            <span class="ring-chart-pct num" style="color:var(--text-muted)">0%</span>
            <span class="ring-chart-sub">нет трат</span>
          </div>
        </div>
      `,
      legendHtml: `<div class="clean-legend"><div class="clean-legend-row"><span class="clean-legend-left">Добавьте расходы</span></div></div>`
    };
  }

  // Top 3 categories + "Прочее" bucket for clean minimalist legend (exact Reference 2 rhythm)
  const top = sorted.slice(0, 3);
  const restSpent = sorted.slice(3).reduce((s, c) => s + c.spent, 0);
  const items = [...top];
  if (restSpent > 0) {
    items.push({ id: '_rest', name: 'Прочее', color: '#5A5A62', spent: restSpent });
  }

  const gapPx = items.length > 1 ? 18 : 0;
  let offset = 0;

  const arcs = items.map((item) => {
    const share = item.spent / totalExpense;
    const rawLen = share * circ;
    const dash = Math.max(4, rawLen - gapPx);
    const arc = `
      <circle
        cx="${size / 2}"
        cy="${size / 2}"
        r="${r}"
        fill="none"
        stroke="${item.color}"
        stroke-width="${stroke}"
        stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"
        stroke-dashoffset="${(-offset - gapPx / 2).toFixed(1)}"
        stroke-linecap="round"
      />
    `;
    offset += rawLen;
    return arc;
  }).join('');

  const topPct = Math.round((items[0].spent / totalExpense) * 100);

  const chartHtml = `
    <div class="ring-chart-wrap">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform: rotate(-110deg);">
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,0.05)" stroke-width="${stroke}" />
        ${arcs}
      </svg>
      <div class="ring-chart-center">
        <span class="ring-chart-pct num" style="color:${items[0].color}">${topPct}%</span>
        <span class="ring-chart-sub">${items[0].name}</span>
      </div>
    </div>
  `;

  const legendHtml = `
    <div class="clean-legend">
      ${items.map((item) => {
        const pct = Math.round((item.spent / totalExpense) * 100);
        return `
          <div class="clean-legend-row">
            <div class="clean-legend-left">
              <span class="status-dot" style="background:${item.color}"></span>
              <span class="clean-legend-name">${item.name}</span>
            </div>
            <span class="clean-legend-val num">${pct}%</span>
          </div>
        `;
      }).join('')}
    </div>
  `;

  return { chartHtml, legendHtml };
}

/**
 * 3-part ratio pie chart: Income (Lime), Expenses (Coral), Savings (Tangerine) (Reference 2 right chart).
 */
export function renderRatioPie(income, expenses, savings) {
  const total = Math.max(0, income) + Math.max(0, expenses) + Math.max(0, savings);
  const size = 122;
  const cx = size / 2;
  const cy = size / 2;
  const r = 52;

  const parts = [
    { label: 'Доходы', value: Math.max(0, income), color: 'var(--lime)', rawColor: '#D4FF52' },
    { label: 'Расходы', value: Math.max(0, expenses), color: 'var(--coral)', rawColor: '#FF7B7B' },
    { label: 'Копилка', value: Math.max(0, savings), color: 'var(--tangerine)', rawColor: '#FFA94D' }
  ];

  let slicesSvg = '';
  if (total <= 0) {
    slicesSvg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="rgba(255,255,255,0.06)" />`;
  } else {
    let startAngle = -Math.PI * 0.82;
    const nonZero = parts.filter((p) => p.value > 0);
    if (nonZero.length === 1) {
      slicesSvg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${nonZero[0].rawColor}" />`;
    } else {
      slicesSvg = nonZero.map((p) => {
        const angle = (p.value / total) * Math.PI * 2;
        const endAngle = startAngle + angle;
        const x1 = cx + r * Math.cos(startAngle);
        const y1 = cy + r * Math.sin(startAngle);
        const x2 = cx + r * Math.cos(endAngle);
        const y2 = cy + r * Math.sin(endAngle);
        const largeArc = angle > Math.PI ? 1 : 0;
        const d = `M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`;
        startAngle = endAngle;
        return `<path d="${d}" fill="${p.rawColor}" stroke="var(--bg-card)" stroke-width="4" stroke-linejoin="round" />`;
      }).join('');
    }
  }

  const chartHtml = `
    <div style="height:148px; display:flex; align-items:center; justify-content:center;">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${slicesSvg}</svg>
    </div>
  `;

  const legendHtml = `
    <div class="clean-legend">
      ${parts.map((p) => {
        const pct = total > 0 ? Math.round((p.value / total) * 100) : 0;
        return `
          <div class="clean-legend-row">
            <div class="clean-legend-left">
              <span class="status-dot" style="background:${p.color}"></span>
              <span class="clean-legend-name">${p.label}</span>
            </div>
            <span class="clean-legend-val num">${pct}%</span>
          </div>
        `;
      }).join('')}
    </div>
  `;

  return { chartHtml, legendHtml };
}

/**
 * Smooth glowing Bezier spline curve (Reference 2 bottom chart).
 */
export function renderSplineWave(values, labels, strokeColor = '#D4FF52') {
  const width = 340;
  const height = 74;
  const padX = 8;
  const padY = 12;

  const safeVals = values.length >= 2 ? values : [0, 0, 0, 0, 0, 0];
  const maxVal = Math.max(...safeVals, 1);
  const minVal = Math.min(...safeVals, 0);
  const span = Math.max(1, maxVal - minVal);

  const pts = safeVals.map((v, i) => {
    const x = padX + (i / (safeVals.length - 1)) * (width - padX * 2);
    const y = height - padY - ((v - minVal) / span) * (height - padY * 2);
    return { x, y };
  });

  // Smooth cubic Bezier path through points
  let path = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.max(padY / 2, Math.min(height - padY / 2, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.max(padY / 2, Math.min(height - padY / 2, p2.y - (p3.y - p1.y) / 6));

    path += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  const lastPt = pts[pts.length - 1];

  return `
    <svg width="100%" viewBox="0 0 ${width} ${height}" style="display:block; overflow:visible;">
      <defs>
        <filter id="splineGlow" x="-20%" y="-40%" width="140%" height="180%">
          <feGaussianBlur stdDeviation="3.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <path d="${path}" fill="none" stroke="${strokeColor}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" filter="url(#splineGlow)" />
      <circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="3.6" fill="${strokeColor}" />
    </svg>
    <div class="spline-axis">
      ${labels.map((lbl, idx) => `<span class="${idx === labels.length - 1 ? 'active' : ''}">${lbl}</span>`).join('')}
    </div>
  `;
}

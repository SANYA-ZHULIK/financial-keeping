export const SVG_CHECK = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
export const SVG_SEARCH = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.4" y2="16.4"/></svg>`;
export const SVG_CLEAR = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

export function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function sanitizeColor(color, fallback = '#71717A') {
  const c = String(color ?? '').trim();
  return HEX_COLOR_RE.test(c) ? c : fallback;
}

export function parseAmountValue(raw) {
  const cleaned = String(raw ?? '')
    .replace(/\s+/g, '')
    .replace(',', '.')
    .replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
  const num = parseFloat(normalized);
  if (!Number.isFinite(num)) return NaN;
  return Math.round(num * 100) / 100;
}

export function formatInputInitial(val) {
  if (val === null || val === undefined || val === '' || Number(val) === 0) return '';
  const rounded = Math.round(Number(val) * 100) / 100;
  return String(rounded).replace('.', ',');
}

export function getCategoryById(state, id) {
  if (id === 'saving') {
    return { id: 'saving', name: 'Копилка', color: '#FFA94D', type: 'saving' };
  }
  const found = state.categories.find((c) => c.id === id);
  if (found) {
    return { ...found, color: sanitizeColor(found.color) };
  }
  return { id: 'other', name: 'Прочее', color: '#71717A', type: 'expense' };
}

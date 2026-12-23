import { CURRENCY } from '../storage.js';
import { esc, formatInputInitial, SVG_CLEAR } from '../utils.js';

/**
 * Precision BYN amount input with:
 * - Zero placeholder/caret collision
 * - Auto-select on focus so typing cleanly replaces old sum
 * - Instant clear (×) button
 * - Comma & dot decimal support on mobile keypads
 */
export function renderAmountField({ id, value = '', placeholder = '0', compact = false, required = false }) {
  const strVal = formatInputInitial(value);
  return `
    <div class="amount-wrap ${compact ? 'amount-wrap-compact' : ''} ${strVal ? 'has-value' : ''}">
      <input
        class="amount-field num"
        id="${id}"
        type="text"
        inputmode="decimal"
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
        placeholder="${esc(placeholder)}"
        value="${esc(strVal)}"
        data-amount-input="1"
        ${required ? 'required' : ''}
      />
      <span class="amount-currency">${CURRENCY}</span>
      <button type="button" class="amount-clear" data-clear-for="${id}" tabindex="-1" aria-label="Очистить">
        ${SVG_CLEAR}
      </button>
    </div>
  `;
}

export function bindAmountInputs(root) {
  root.querySelectorAll('[data-amount-input]').forEach((input) => {
    const wrap = input.closest('.amount-wrap');
    input.dataset.origPh = input.getAttribute('placeholder') || '0';

    const syncHasValue = () => {
      if (wrap) wrap.classList.toggle('has-value', input.value.trim().length > 0);
    };

    input.addEventListener('focus', () => {
      // Explicitly clear placeholder in JS as well — iOS Safari ignores CSS :focus::placeholder in some PWA builds
      input.setAttribute('placeholder', '');
      if (input.value === '0' || input.value === '0,00') {
        input.value = '';
        syncHasValue();
      } else if (input.value.length > 0) {
        setTimeout(() => {
          try {
            input.setSelectionRange(0, input.value.length);
          } catch (_) {
            input.select();
          }
        }, 0);
      }
    });

    input.addEventListener('blur', () => {
      if (!input.value.trim()) {
        input.setAttribute('placeholder', input.dataset.origPh || '0');
      }
    });

    input.addEventListener('input', () => {
      // Allow digits, single comma/dot, max 2 decimals
      let v = input.value.replace(/\./g, ',').replace(/[^0-9,]/g, '');
      const commaIdx = v.indexOf(',');
      if (commaIdx !== -1) {
        const intPart = v.slice(0, commaIdx);
        const decPart = v.slice(commaIdx + 1).replace(/,/g, '').slice(0, 2);
        v = `${intPart},${decPart}`;
      }
      if (input.value !== v) {
        input.value = v;
      }
      syncHasValue();
    });

    syncHasValue();
  });

  root.querySelectorAll('[data-clear-for]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = root.querySelector(`#${btn.dataset.clearFor}`);
      if (!target) return;
      target.value = '';
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.focus();
    });
  });
}

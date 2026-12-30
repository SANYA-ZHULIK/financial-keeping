import {
  clearSyncConfig,
  isSyncConfigured,
  loadSyncConfig,
  pingSupabase,
  saveSyncConfig,
  testIngestSms
} from '../sync.js';
import { esc } from '../utils.js';
import { closeSheet, openSheet, showToast, updateSheetContent } from '../ui/sheet.js';

function formatSyncTime(iso) {
  if (!iso) return 'ещё не синхронизировано';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'синхронизировано';
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

export function openSupabaseSheet(ctx) {
  function buildHtml() {
    const cfg = loadSyncConfig();
    const connected = isSyncConfigured(cfg);

    const statusText = connected
      ? `Подключено · ${formatSyncTime(cfg.lastSyncAt)}`
      : 'Не подключено';

    const connectedBlock = connected ? `
      <div class="btn-row">
        <button type="button" class="btn btn-secondary" id="btn-sync-now">Синхронизировать</button>
        <button type="button" class="btn btn-danger" id="btn-sync-disconnect">Отключить</button>
      </div>

      <div class="field" style="padding-top:10px; border-top:1px solid var(--divider);">
        <label class="field-label">Тест SMS Беларусбанка</label>
        <input class="input" id="sb-test-sms" type="text" placeholder="Вставьте текст SMS для проверки" />
        <button type="button" class="btn btn-secondary" id="btn-test-sms" style="margin-top:4px;">Проверить и добавить из SMS</button>
      </div>
    ` : '';

    return `
      <div class="balance-diff-box ${connected ? 'is-income' : ''}">
        <span>Статус</span>
        <strong>${esc(statusText)}</strong>
      </div>

      <form id="supabase-form" style="display:flex; flex-direction:column; gap:12px;">
        <div class="field">
          <label class="field-label">Project URL</label>
          <input class="input" id="sb-url" type="url" autocomplete="off" spellcheck="false" placeholder="https://xxxx.supabase.co" value="${esc(cfg.url)}" required />
        </div>

        <div class="field">
          <label class="field-label">Anon / Publishable Key</label>
          <input class="input" id="sb-key" type="password" autocomplete="off" spellcheck="false" placeholder="eyJ... или sb_publishable_..." value="${esc(cfg.anonKey)}" required />
        </div>

        <div class="field">
          <label class="field-label">Секретный пароль (из SQL)</label>
          <input class="input" id="sb-secret" type="password" autocomplete="off" spellcheck="false" placeholder="Ваш секретный ключ" value="${esc(cfg.secret)}" required />
          <span style="font-size:12px; color:var(--text-muted); line-height:1.4;">Ключи хранятся только локально на этом телефоне и не попадают в GitHub.</span>
        </div>

        <button class="btn btn-primary" type="submit" id="btn-sb-save">
          ${connected ? 'Обновить и проверить' : 'Подключить Supabase'}
        </button>
      </form>

      ${connectedBlock}
    `;
  }

  function bindEvents() {
    const form = document.getElementById('supabase-form');
    const saveBtn = document.getElementById('btn-sb-save');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nextCfg = {
        url: document.getElementById('sb-url').value.trim(),
        anonKey: document.getElementById('sb-key').value.trim(),
        secret: document.getElementById('sb-secret').value.trim()
      };

      saveBtn.disabled = true;
      saveBtn.textContent = 'Проверка...';

      try {
        await pingSupabase(nextCfg);
        saveSyncConfig(nextCfg);
        showToast('Supabase подключён');
        await ctx.runSync({ silent: false });
        closeSheet();
      } catch (err) {
        showToast(err.message || 'Не удалось подключиться');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Подключить Supabase';
      }
    });

    const syncNowBtn = document.getElementById('btn-sync-now');
    if (syncNowBtn) {
      syncNowBtn.addEventListener('click', async () => {
        syncNowBtn.disabled = true;
        syncNowBtn.textContent = 'Синхронизация...';
        try {
          await ctx.runSync({ silent: false, forceToast: true });
          updateSheetContent('Supabase и SMS', buildHtml());
          bindEvents();
        } finally {
          syncNowBtn.disabled = false;
        }
      });
    }

    const disconnectBtn = document.getElementById('btn-sync-disconnect');
    if (disconnectBtn) {
      disconnectBtn.addEventListener('click', () => {
        clearSyncConfig();
        showToast('Синхронизация отключена');
        updateSheetContent('Supabase и SMS', buildHtml());
        bindEvents();
      });
    }

    const testSmsBtn = document.getElementById('btn-test-sms');
    if (testSmsBtn) {
      testSmsBtn.addEventListener('click', async () => {
        const smsInput = document.getElementById('sb-test-sms');
        const text = smsInput?.value.trim();
        if (!text) {
          showToast('Вставьте текст SMS');
          return;
        }
        testSmsBtn.disabled = true;
        testSmsBtn.textContent = 'Обработка...';
        try {
          const res = await testIngestSms(loadSyncConfig(), text, 'Belarusbank');
          if (res?.ignored) {
            showToast(res.reason === 'declined_op' ? 'SMS проигнорирована (отказ по операции)' : 'SMS проигнорирована (код подтверждения)');
          } else if (res?.duplicate) {
            showToast('Такая SMS уже обработана недавно');
          } else if (!res?.amount) {
            showToast('Не удалось найти сумму в BYN в этой SMS');
          } else {
            await ctx.runSync({ silent: false });
            closeSheet();
            return;
          }
        } catch (err) {
          showToast(err.message || 'Ошибка обработки SMS');
        } finally {
          testSmsBtn.disabled = false;
          testSmsBtn.textContent = 'Проверить и добавить из SMS';
        }
      });
    }
  }

  openSheet('Supabase и SMS', buildHtml());
  bindEvents();
}

(async function () {
  'use strict';

  const fillBtn = document.getElementById('fillBtn');
  const clearBtn = document.getElementById('clearBtn');
  const optionsBtn = document.getElementById('optionsBtn');
  const overwriteToggle = document.getElementById('overwriteToggle');
  const phoneMode = document.getElementById('phoneMode');
  const resultBox = document.getElementById('resultBox');
  const profileBadge = document.getElementById('profileBadge');

  async function refreshBadge() {
    const key = globalThis.JobAutofillProfile.STORAGE_KEY;
    const data = await chrome.storage.local.get(key);
    const prof = globalThis.JobAutofillProfile.normalizeProfile(data[key]);
    const hasCore = Boolean(prof.personal.firstName && prof.personal.email);
    profileBadge.textContent = hasCore ? 'Perfil listo' : 'Sin configurar';
    profileBadge.className = 'badge ' + (hasCore ? 'ready' : 'empty');
  }

  function showResult(html, isError) {
    resultBox.innerHTML = html;
    resultBox.className = 'result' + (isError ? ' error' : '');
  }

  async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab || null;
  }

  fillBtn.addEventListener('click', async () => {
    const tab = await getActiveTab();
    if (!tab || !tab.id) {
      showResult('No se detecto una pestana activa valida.', true);
      return;
    }

    fillBtn.disabled = true;
    fillBtn.textContent = 'Rellenando...';
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'RUN_AUTOFILL',
        tabId: tab.id,
        tabUrl: tab.url || '',
        options: {
          overwrite: overwriteToggle.checked,
          phoneFormatOverride: phoneMode.value
        }
      });

      if (!resp || !resp.ok) {
        showResult(
          (resp && resp.error ? resp.error.replace(/</g, '&lt;') : 'No se pudo ejecutar en esta pagina.'),
          true
        );
      } else {
        const s = resp.summary;
        let html = `<strong>Rellenados:</strong> ${s.filled} · <strong>Omitidos:</strong> ${s.skipped}`;
        if (s.pendingRequired && s.pendingRequired.length > 0) {
          const items = s.pendingRequired
            .slice(0, 6)
            .map((label) => `<li>${label.replace(/</g, '&lt;')}</li>`)
            .join('');
          html += `<div style="margin-top:6px;">Obligatorios pendientes (${s.pendingRequired.length}):</div><ul>${items}</ul>`;
        } else {
          html += '<div style="margin-top:4px;color:#86efac;">Revisa los campos en verde antes de enviar.</div>';
        }
        showResult(html, false);
      }
    } catch (err) {
      showResult('Error: ' + String(err.message || err).replace(/</g, '&lt;'), true);
    } finally {
      fillBtn.disabled = false;
      fillBtn.textContent = 'Rellenar formulario';
    }
  });

  clearBtn.addEventListener('click', async () => {
    const tab = await getActiveTab();
    if (!tab || !tab.id) return;
    await chrome.runtime.sendMessage({ type: 'CLEAR_MARKS', tabId: tab.id, tabUrl: tab.url || '' });
    resultBox.className = 'result hidden';
  });

  optionsBtn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  await refreshBadge();
})();

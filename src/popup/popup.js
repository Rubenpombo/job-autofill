(async function () {
  'use strict';

  const fillBtn = document.getElementById('fillBtn');
  const clearBtn = document.getElementById('clearBtn');
  const optionsBtn = document.getElementById('optionsBtn');
  const correctParsedToggle = document.getElementById('correctParsedToggle');
  const overwriteToggle = document.getElementById('overwriteToggle');
  const phoneMode = document.getElementById('phoneMode');
  const resultBox = document.getElementById('resultBox');
  const profileBadge = document.getElementById('profileBadge');
  const bridgeSection = document.getElementById('bridgeSection');
  const cvSelectLabel = document.getElementById('cvSelectLabel');
  const cvSelect = document.getElementById('cvSelect');
  const snippetsBox = document.getElementById('snippetsBox');
  const notifySubmittedBtn = document.getElementById('notifySubmittedBtn');

  let matchedCandidates = [];

  async function loadProfileAndBridge() {
    const key = globalThis.JobAutofillProfile.STORAGE_KEY;
    const resumeKey = globalThis.JobAutofillProfile.RESUME_STORAGE_KEY;
    const data = await chrome.storage.local.get([key, resumeKey]);
    const prof = globalThis.JobAutofillProfile.normalizeProfile(data[key]);
    const storedResume = globalThis.JobAutofillProfile.normalizeStoredResume(data[resumeKey]);
    const hasCore = Boolean(prof.personal.firstName && prof.personal.email);
    profileBadge.textContent = hasCore ? 'Perfil listo' : 'Sin configurar';
    profileBadge.className = 'badge ' + (hasCore ? 'ready' : 'empty');

    const autoCfg = prof.automation || {};
    correctParsedToggle.checked = autoCfg.correctParsedCoreFields !== false;

    let bridgeCandidatesLoaded = false;

    if (autoCfg.bridgeUrl) {
      const tab = await getActiveTab();
      if (tab && tab.id) {
        try {
          const matchResp = await chrome.runtime.sendMessage({
            type: 'BRIDGE_MATCH',
            tabId: tab.id,
            tabUrl: tab.url || ''
          });
          if (matchResp && matchResp.ok && Array.isArray(matchResp.candidates)) {
            bridgeCandidatesLoaded = true;
            matchedCandidates = matchResp.candidates;
            bridgeSection.classList.remove('hidden');
            if (cvSelectLabel) cvSelectLabel.textContent = 'CV detectado (Local Bridge)';
            cvSelect.innerHTML = '';
            const noneOpt = document.createElement('option');
            noneOpt.value = '__skip__';
            noneOpt.textContent = 'No subir CV en esta ejecucion';
            cvSelect.appendChild(noneOpt);

            for (const c of matchedCandidates) {
              const opt = document.createElement('option');
              opt.value = c.id;
              const scoreTxt = c.score > 0 ? ` (${Math.round(c.score)})` : '';
              opt.textContent = `${c.label}${scoreTxt}`;
              opt.dataset.filename = c.filename || 'resume.pdf';
              cvSelect.appendChild(opt);
            }
            if (storedResume) {
              const storedOpt = document.createElement('option');
              storedOpt.value = '__stored__';
              storedOpt.textContent = `CV guardado: ${storedResume.filename}`;
              storedOpt.dataset.filename = storedResume.filename;
              cvSelect.appendChild(storedOpt);
            }
            if (matchResp.best && matchResp.best.id) {
              cvSelect.value = matchResp.best.id;
            } else if (storedResume && autoCfg.autoUploadResume !== false) {
              cvSelect.value = '__stored__';
            }

            if (Array.isArray(matchResp.snippets) && matchResp.snippets.length > 0) {
              snippetsBox.classList.remove('hidden');
              snippetsBox.innerHTML = '';
              for (const snip of matchResp.snippets) {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'snippet-chip';
                chip.textContent = snip.label || snip.filename;
                chip.title = snip.question || 'Copiar o insertar en el campo activo';
                chip.addEventListener('click', async () => {
                  try {
                    await navigator.clipboard.writeText(snip.text || '');
                  } catch (_clipErr) {
                    // Clipboard optional
                  }
                  const res = await chrome.runtime.sendMessage({
                    type: 'INSERT_SNIPPET',
                    tabId: tab.id,
                    text: snip.text || ''
                  });
                  showResult(
                    res && res.inserted
                      ? `Insertado: <strong>${(snip.label || '').replace(/</g, '&lt;')}</strong>`
                      : `Copiado al portapapeles: <strong>${(snip.label || '').replace(/</g, '&lt;')}</strong>`,
                    false
                  );
                });
                snippetsBox.appendChild(chip);
              }
            }
          }
          if (autoCfg.enableSubmittedEvent) {
            notifySubmittedBtn.classList.remove('hidden');
          }
        } catch (_bridgeErr) {
          // Keep popup usable offline if local bridge is not running
        }
      }
    }

    if (!bridgeCandidatesLoaded && storedResume) {
      bridgeSection.classList.remove('hidden');
      if (cvSelectLabel) cvSelectLabel.textContent = 'CV guardado';
      cvSelect.innerHTML = '';

      const storedOpt = document.createElement('option');
      storedOpt.value = '__stored__';
      storedOpt.textContent = `Subir: ${storedResume.filename}`;
      storedOpt.dataset.filename = storedResume.filename;
      cvSelect.appendChild(storedOpt);

      const noneOpt = document.createElement('option');
      noneOpt.value = '__skip__';
      noneOpt.textContent = 'No subir CV en esta ejecucion';
      cvSelect.appendChild(noneOpt);

      cvSelect.value = autoCfg.autoUploadResume !== false ? '__stored__' : '__skip__';
    }
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatCvUploadStatusHtml(summary) {
    const info = summary && summary.cvUpload ? summary.cvUpload : null;
    if (summary && summary.uploadedCv) {
      return {
        html: `<div class="cv-status cv-status-ok" data-cv-status="uploaded">CV adjuntado: <strong>${escapeHtml(summary.uploadedCv)}</strong></div>`,
        hasFailure: false
      };
    }
    if (!info || info.status === 'skipped') {
      return { html: '', hasFailure: false };
    }
    if (info.status === 'uploaded') {
      return {
        html: `<div class="cv-status cv-status-ok" data-cv-status="uploaded">CV adjuntado: <strong>${escapeHtml(info.filename || 'CV')}</strong></div>`,
        hasFailure: false
      };
    }
    if (info.status === 'already_filled') {
      const existing = info.filename ? ` (${escapeHtml(info.filename)})` : '';
      return {
        html: `<div class="cv-status cv-status-warn" data-cv-status="already_filled">CV omitido: ya habia un archivo adjunto${existing}.</div>`,
        hasFailure: false
      };
    }
    const reasonMap = {
      no_file_input: 'No se encontro ningun campo de archivo en este formulario.',
      no_resume_input: 'No se encontro un campo compatible para CV/Resume en este formulario.',
      assign_failed: 'El formulario no acepto el archivo de CV asignado.',
      bridge_fetch_failed: 'No se pudo obtener el CV desde el bridge local.',
      missing_payload: 'No se pudo cargar el archivo de CV configurado.'
    };
    let detail = reasonMap[info.reason] || 'Error al adjuntar el CV.';
    const customUploadReasons = new Set(['manual_upload_control', 'upload_unconfirmed', 'upload_timeout', 'upload_rejected']);
    if (customUploadReasons.has(info.reason)) {
      const controlName = info.controlLabel ? escapeHtml(info.controlLabel) : 'Resume / CV';
      const btnName = info.buttonLabel ? ` &gt; ${escapeHtml(info.buttonLabel)}` : '';
      const targetHint = info.buttonLabel ? escapeHtml(info.buttonLabel) : controlName;
      if (info.reason === 'manual_upload_control') {
        detail = `Este formulario usa un boton personalizado (${controlName}${btnName}). Adjuntalo manualmente en "${targetHint}".`;
      } else if (info.reason === 'upload_rejected') {
        const errNote = info.error ? ` (${escapeHtml(info.error)})` : '';
        detail = `El formulario rechazo o no confirmo la subida en (${controlName}${btnName})${errNote}. Adjuntalo manualmente en "${targetHint}".`;
      } else {
        detail = `Se selecciono el archivo en (${controlName}${btnName}), pero no se pudo confirmar la subida. Verifica o adjuntalo manualmente en "${targetHint}".`;
      }
    } else if (info.error && !reasonMap[info.reason]) {
      detail = `Error al adjuntar el CV: ${escapeHtml(info.error)}`;
    }
    const fname = info.filename ? ` (${escapeHtml(info.filename)})` : '';
    return {
      html: `<div class="cv-status cv-status-error" data-cv-status="failed"><strong>No se pudo adjuntar el CV${fname}:</strong> ${detail}</div>`,
      hasFailure: true
    };
  }

  function showResult(html, isError, extraClass) {
    resultBox.innerHTML = html;
    resultBox.className = 'result' + (isError ? ' error' : '') + (extraClass ? ' ' + extraClass : '');
  }

  async function getActiveTab() {
    const params = new URLSearchParams(window.location.search || '');
    const explicitTabId = Number(params.get('tabId'));
    if (Number.isInteger(explicitTabId) && explicitTabId > 0) {
      try {
        const tab = await chrome.tabs.get(explicitTabId);
        if (tab) return tab;
      } catch (_err) {
        return null;
      }
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab || null;
  }

  fillBtn.addEventListener('click', async () => {
    const tab = await getActiveTab();
    if (!tab || !tab.id) {
      showResult('No se detecto una pestana activa valida.', true);
      return;
    }

    const selectedOpt = cvSelect && cvSelect.selectedOptions ? cvSelect.selectedOptions[0] : null;
    const selectedVal = cvSelect ? cvSelect.value : '';
    const uploadResume = selectedVal !== '__skip__';
    const selectedFileId = uploadResume && selectedVal ? selectedVal : '';
    const selectedFilename = selectedOpt && selectedOpt.dataset ? selectedOpt.dataset.filename || '' : '';

    fillBtn.disabled = true;
    fillBtn.textContent = 'Ejecutando...';
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'RUN_AUTOFILL',
        tabId: tab.id,
        tabUrl: tab.url || '',
        options: {
          overwrite: overwriteToggle.checked,
          correctParsedCoreFields: correctParsedToggle.checked,
          phoneFormatOverride: phoneMode.value,
          uploadResume,
          selectedFileId,
          selectedFilename
        }
      });

      if (!resp || !resp.ok) {
        showResult(
          (resp && resp.error ? resp.error.replace(/</g, '&lt;') : 'No se pudo ejecutar en esta pagina.'),
          true
        );
      } else {
        const s = resp.summary;
        const cvStatus = formatCvUploadStatusHtml(s);
        let html = `<strong>Rellenados:</strong> ${s.filled}`;
        if (s.corrected > 0) {
          html += ` · <strong>Corregidos:</strong> ${s.corrected}`;
        }
        html += ` · <strong>Omitidos:</strong> ${s.skipped}`;
        if (cvStatus.html) {
          html += cvStatus.html;
        }
        const hasPendingReq = Array.isArray(s.pendingRequired) && s.pendingRequired.length > 0;
        const hasPendingRev = Array.isArray(s.pendingReview) && s.pendingReview.length > 0;
        if (hasPendingReq) {
          const items = s.pendingRequired
            .map((label) => `<li>${escapeHtml(label)}</li>`)
            .join('');
          html += `<div style="margin-top:6px;">Obligatorios pendientes (${s.pendingRequired.length}):</div><ul data-pending-required>${items}</ul>`;
        }
        if (hasPendingRev) {
          const reviewItems = s.pendingReview
            .map((label) => `<li>${escapeHtml(label)}</li>`)
            .join('');
          html += `<div style="margin-top:6px;">Declaraciones para revisar (${s.pendingReview.length}):</div><ul data-pending-review>${reviewItems}</ul>`;
        }
        if (cvStatus.hasFailure) {
          html += '<div style="margin-top:4px;color:#fcd34d;">Revisa el adjunto del CV y los campos marcados antes de enviar.</div>';
        } else if (!hasPendingReq && !hasPendingRev) {
          html += '<div style="margin-top:4px;color:#86efac;">Revisa los campos en verde antes de enviar.</div>';
        }
        showResult(html, false, cvStatus.hasFailure ? 'cv-warning' : '');
      }
    } catch (err) {
      showResult('Error: ' + String(err.message || err).replace(/</g, '&lt;'), true);
    } finally {
      fillBtn.disabled = false;
      fillBtn.textContent = 'Rellenar formulario';
    }
  });

  if (notifySubmittedBtn) {
    notifySubmittedBtn.addEventListener('click', async () => {
      const tab = await getActiveTab();
      if (!tab || !tab.id) return;
      const selected = matchedCandidates.find((c) => c.id === cvSelect.value);
      notifySubmittedBtn.disabled = true;
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'BRIDGE_SEND_EVENT',
          tabId: tab.id,
          tabUrl: tab.url || '',
          event: 'submitted',
          company: selected ? selected.company : '',
          role: selected ? selected.role : ''
        });
        if (res && res.ok) {
          const detail = res.result && res.result.note ? ` (${res.result.note.replace(/</g, '&lt;')})` : '';
          showResult(`Evento enviado al bridge local${detail}.`, false);
        } else {
          showResult('No se pudo notificar al bridge local.', true);
        }
      } catch (err) {
        showResult('Error: ' + String(err.message || err).replace(/</g, '&lt;'), true);
      } finally {
        notifySubmittedBtn.disabled = false;
      }
    });
  }

  clearBtn.addEventListener('click', async () => {
    const tab = await getActiveTab();
    if (!tab || !tab.id) return;
    await chrome.runtime.sendMessage({ type: 'CLEAR_MARKS', tabId: tab.id, tabUrl: tab.url || '' });
    resultBox.className = 'result hidden';
  });

  optionsBtn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  await loadProfileAndBridge();
})();

// MV3 background service worker: handles keyboard shortcut, restricted URL checks,
// and script injection across frames with graceful fallback.

importScripts('../core/profile.js');

function getRestrictedUrlReason(url) {
  if (!url) {
    return 'No se pudo leer la URL de la pestana activa.';
  }
  const lower = url.toLowerCase();
  if (
    lower.startsWith('chrome://') ||
    lower.startsWith('brave://') ||
    lower.startsWith('edge://') ||
    lower.startsWith('about:') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('view-source:')
  ) {
    return 'Brave bloquea las extensiones en paginas internas (brave://, chrome://, ajustes). Abre una oferta de empleo o tests/playground.html para usarla.';
  }
  if (
    lower.startsWith('https://chrome.google.com/webstore') ||
    lower.startsWith('https://chromewebstore.google.com')
  ) {
    return 'Brave bloquea las extensiones en la Chrome Web Store. Abre una pagina de oferta de empleo.';
  }
  return null;
}

async function getStoredProfile() {
  const key = globalThis.JobAutofillProfile.STORAGE_KEY;
  const data = await chrome.storage.local.get(key);
  return globalThis.JobAutofillProfile.normalizeProfile(data[key]);
}

async function getStoredResume() {
  const key = globalThis.JobAutofillProfile.RESUME_STORAGE_KEY;
  const data = await chrome.storage.local.get(key);
  return globalThis.JobAutofillProfile.normalizeStoredResume(data[key]);
}

function getSafeLoopbackBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'http:' || (host !== '127.0.0.1' && host !== 'localhost')) {
      return '';
    }
    return parsed.origin;
  } catch (_err) {
    return '';
  }
}

function buildBridgeHeaders(profile, extra) {
  const headers = Object.assign({}, extra || {});
  const token = profile && profile.automation ? String(profile.automation.bridgeToken || '').trim() : '';
  if (token) {
    headers['X-Bridge-Token'] = token;
  }
  return headers;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function bridgeHealth(profile) {
  const base = getSafeLoopbackBaseUrl(profile && profile.automation && profile.automation.bridgeUrl);
  if (!base) return { ok: false, configured: false };
  try {
    const resp = await fetch(`${base}/health`, {
      method: 'GET',
      headers: buildBridgeHeaders(profile)
    });
    if (!resp.ok) return { ok: false, configured: true, status: resp.status };
    const data = await resp.json();
    return Object.assign({ ok: true, configured: true }, data);
  } catch (err) {
    return { ok: false, configured: true, error: String(err && err.message ? err.message : err) };
  }
}

async function bridgeMatch(profile, pageContext) {
  const base = getSafeLoopbackBaseUrl(profile && profile.automation && profile.automation.bridgeUrl);
  if (!base) return { ok: false, configured: false };
  const resp = await fetch(`${base}/match`, {
    method: 'POST',
    headers: buildBridgeHeaders(profile, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(pageContext || {})
  });
  if (!resp.ok) {
    throw new Error(`Bridge /match HTTP ${resp.status}`);
  }
  return await resp.json();
}

async function bridgeFetchFile(profile, fileId, fallbackFilename) {
  const base = getSafeLoopbackBaseUrl(profile && profile.automation && profile.automation.bridgeUrl);
  if (!base || !fileId) return null;
  const resp = await fetch(`${base}/file/${encodeURIComponent(fileId)}`, {
    method: 'GET',
    headers: buildBridgeHeaders(profile)
  });
  if (!resp.ok) {
    throw new Error(`Bridge /file HTTP ${resp.status}`);
  }
  const buf = await resp.arrayBuffer();
  return {
    filename: fallbackFilename || 'resume.pdf',
    mimeType: resp.headers.get('Content-Type') || 'application/pdf',
    bytesBase64: arrayBufferToBase64(buf)
  };
}

async function bridgeSendEvent(profile, eventPayload) {
  const base = getSafeLoopbackBaseUrl(profile && profile.automation && profile.automation.bridgeUrl);
  if (!base) return { ok: false, configured: false };
  const resp = await fetch(`${base}/event`, {
    method: 'POST',
    headers: buildBridgeHeaders(profile, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(eventPayload || {})
  });
  if (!resp.ok) {
    throw new Error(`Bridge /event HTTP ${resp.status}`);
  }
  return await resp.json();
}

async function ensureScriptsInjected(tabId, frameId) {
  const target = typeof frameId === 'number' ? { tabId, frameIds: [frameId] } : { tabId, allFrames: false };
  await chrome.scripting.executeScript({
    target,
    files: ['src/core/profile.js', 'src/core/engine.js', 'src/content/content.js']
  });
  return target;
}

async function showStatusToast(tabId, message) {
  try {
    await ensureScriptsInjected(tabId, 0);
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: (msg) => {
        if (typeof window.__jobAutofillShowStatusToast === 'function') {
          window.__jobAutofillShowStatusToast(msg);
        }
      },
      args: [message]
    });
  } catch (_err) {
    // Ignore toast errors
  }
}

async function getPageContextFromTab(tabId, tabUrl) {
  try {
    await ensureScriptsInjected(tabId, 0);
    const res = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: () => (typeof window.__jobAutofillPageContext === 'function' ? window.__jobAutofillPageContext() : null)
    });
    if (Array.isArray(res) && res[0] && res[0].result) {
      return res[0].result;
    }
  } catch (_err) {
    // Fallback to tabUrl
  }
  return { url: tabUrl || '', title: '', headings: [] };
}

async function injectAndRunFrame(tabId, frameId, profile, options) {
  const target = typeof frameId === 'number' ? { tabId, frameIds: [frameId] } : { tabId, allFrames: false };
  await chrome.scripting.executeScript({
    target,
    files: ['src/core/profile.js', 'src/core/engine.js', 'src/content/content.js']
  });

  const res = await chrome.scripting.executeScript({
    target,
    func: async (prof, opts) => {
      if (typeof window.__jobAutofillRun === 'function') {
        return await window.__jobAutofillRun(prof, opts);
      }
      return { filled: 0, skipped: 0, pendingRequired: [], pendingReview: [] };
    },
    args: [profile, Object.assign({ deferToast: true }, options || {})]
  });
  return Array.isArray(res) && res[0] ? res[0] : null;
}

function isInjectableFrameUrl(url) {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('file://')
  );
}

async function getInjectableFrameIds(tabId) {
  if (!chrome.webNavigation || typeof chrome.webNavigation.getAllFrames !== 'function') {
    return null;
  }
  try {
    const frames = await chrome.webNavigation.getAllFrames({ tabId });
    if (!Array.isArray(frames) || frames.length === 0) return null;
    const ids = frames
      .filter((f) => f && typeof f.frameId === 'number' && !f.errorOccurred && isInjectableFrameUrl(f.url))
      .map((f) => f.frameId);
    if (!ids.includes(0)) ids.unshift(0);
    return Array.from(new Set(ids));
  } catch (_err) {
    return null;
  }
}

async function showAggregatedToast(tabId, summary) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: (sum) => {
        if (typeof window.__jobAutofillShowToast === 'function') {
          window.__jobAutofillShowToast(sum);
        }
      },
      args: [summary]
    });
  } catch (_err) {
    // Ignore if top frame cannot render toast
  }
}

async function injectAndRunAllFramesFallback(tabId, profile, options, allFrames) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames },
    files: ['src/core/profile.js', 'src/core/engine.js', 'src/content/content.js']
  });

  return await chrome.scripting.executeScript({
    target: { tabId, allFrames },
    func: async (prof, opts) => {
      if (typeof window.__jobAutofillRun === 'function') {
        return await window.__jobAutofillRun(prof, opts);
      }
      return { filled: 0, skipped: 0, pendingRequired: [], pendingReview: [] };
    },
    args: [profile, Object.assign({ deferToast: true }, options || {})]
  });
}

async function runAutofillOnTab(tabId, tabUrl, options) {
  const restricted = getRestrictedUrlReason(tabUrl);
  if (restricted) {
    throw new Error(restricted);
  }

  const profile = await getStoredProfile();
  const autoCfg = profile.automation || {};
  const runOpts = Object.assign(
    {
      overwrite: false,
      phoneFormatOverride: '',
      correctParsedCoreFields: autoCfg.correctParsedCoreFields !== false,
      uploadResume: true,
      selectedFileId: '',
      selectedFilename: ''
    },
    options || {}
  );

  let results = [];
  const frameIds = await getInjectableFrameIds(tabId);
  const targetFrameIds = frameIds && frameIds.length > 0 ? frameIds : [0];

  // Phase 1 & 2: Optional automatic CV upload (Local Bridge priority, fallback to stored standard CV) + wait for ATS parser
  let uploadedCv = '';
  let atsWaitedMs = 0;
  const storedResume = await getStoredResume();
  const bridgeBase = getSafeLoopbackBaseUrl(autoCfg.bridgeUrl);
  const explicitStored = runOpts.selectedFileId === '__stored__';
  const explicitBridge = Boolean(
    runOpts.selectedFileId &&
    runOpts.selectedFileId !== '__stored__' &&
    runOpts.selectedFileId !== '__skip__'
  );
  const shouldAttemptUpload =
    runOpts.uploadResume !== false &&
    runOpts.selectedFileId !== '__skip__' &&
    (explicitStored ||
      explicitBridge ||
      (autoCfg.autoUploadResume !== false && (Boolean(bridgeBase) || Boolean(storedResume))));

  let cvUpload = {
    attempted: Boolean(shouldAttemptUpload),
    status: shouldAttemptUpload ? 'failed' : 'skipped',
    filename: runOpts.selectedFilename || (storedResume && !explicitBridge ? storedResume.filename : ''),
    reason: shouldAttemptUpload ? 'unknown' : 'not_requested',
    error: ''
  };

  if (shouldAttemptUpload) {
    try {
      await clearMarksOnTab(tabId, tabUrl);
      await showStatusToast(tabId, '1/3 Detectando y subiendo CV...');
      let filePayload = null;
      let bridgeFetchError = '';

      if (explicitStored && storedResume) {
        filePayload = {
          filename: storedResume.filename,
          mimeType: storedResume.mimeType,
          bytesBase64: storedResume.bytesBase64
        };
      } else if (bridgeBase && !explicitStored) {
        try {
          let fileId = explicitBridge ? runOpts.selectedFileId : '';
          let filename = runOpts.selectedFilename || '';
          if (!fileId) {
            const pageCtx = await getPageContextFromTab(tabId, tabUrl);
            const matchResp = await bridgeMatch(profile, pageCtx);
            if (matchResp && matchResp.ok && matchResp.best && matchResp.best.id) {
              fileId = matchResp.best.id;
              filename = matchResp.best.filename || 'resume.pdf';
            }
          }
          if (fileId) {
            filePayload = await bridgeFetchFile(profile, fileId, filename);
          }
        } catch (bridgeFetchErr) {
          bridgeFetchError = String(bridgeFetchErr && bridgeFetchErr.message ? bridgeFetchErr.message : bridgeFetchErr);
          console.warn('Job Autofill bridge resume fetch skipped:', bridgeFetchErr);
        }
      }

      if (!filePayload && !explicitBridge && storedResume) {
        filePayload = {
          filename: storedResume.filename,
          mimeType: storedResume.mimeType,
          bytesBase64: storedResume.bytesBase64
        };
      }

      if (!filePayload) {
        cvUpload = {
          attempted: true,
          status: 'failed',
          filename: cvUpload.filename,
          reason: bridgeFetchError ? 'bridge_fetch_failed' : 'missing_payload',
          error: bridgeFetchError
        };
      } else {
        cvUpload.filename = filePayload.filename || cvUpload.filename;
        let uploadedFrameId = null;
        let alreadyFilledResult = null;
        let manualControlResult = null;
        let frameError = '';
        let frameFailureReason = '';
        let sawNoResumeInput = false;
        let sawNoFileInput = false;

        for (const fid of targetFrameIds) {
          try {
            const target = await ensureScriptsInjected(tabId, fid);
            const upRes = await chrome.scripting.executeScript({
              target,
              func: (payload, opts) => {
                if (typeof window.__jobAutofillUploadResume === 'function') {
                  return window.__jobAutofillUploadResume(payload, opts);
                }
                return { uploaded: false, reason: 'upload_fn_missing' };
              },
              args: [filePayload, { overwrite: Boolean(runOpts.overwrite) }]
            });
            const r = Array.isArray(upRes) && upRes[0] ? upRes[0].result : null;
            if (r && r.uploaded) {
              uploadedCv = r.filename || filePayload.filename;
              uploadedFrameId = fid;
              cvUpload = {
                attempted: true,
                status: 'uploaded',
                filename: uploadedCv,
                reason: '',
                error: ''
              };
              break;
            }
            if (r && r.alreadyHasFile) {
              alreadyFilledResult = r;
              break;
            } else if (
              r &&
              (r.reason === 'manual_upload_control' ||
                r.reason === 'upload_unconfirmed' ||
                r.reason === 'upload_rejected' ||
                r.reason === 'upload_timeout')
            ) {
              if (!manualControlResult) manualControlResult = r;
            } else if (r && (r.reason === 'upload_exception' || r.reason === 'assign_failed' || r.reason === 'missing_payload' || r.reason === 'upload_fn_missing')) {
              if (!frameError) {
                frameError = r.error || r.reason;
                frameFailureReason = r.reason;
              }
            } else if (r && r.reason === 'no_resume_input') {
              sawNoResumeInput = true;
            } else if (r && r.reason === 'no_file_input') {
              sawNoFileInput = true;
            }
          } catch (frameErr) {
            if (!frameError) {
              frameError = String(frameErr && frameErr.message ? frameErr.message : frameErr);
              frameFailureReason = 'frame_error';
            }
          }
        }

        if (uploadedFrameId === null) {
          if (alreadyFilledResult) {
            cvUpload = {
              attempted: true,
              status: 'already_filled',
              filename: alreadyFilledResult.existingName || filePayload.filename,
              reason: 'already_has_file',
              error: ''
            };
          } else if (frameError) {
            cvUpload = {
              attempted: true,
              status: 'failed',
              filename: filePayload.filename,
              reason: frameFailureReason || 'upload_exception',
              error: frameError
            };
          } else if (manualControlResult) {
            cvUpload = {
              attempted: true,
              status: 'failed',
              filename: filePayload.filename,
              reason: manualControlResult.reason || 'manual_upload_control',
              selectedOnly: Boolean(manualControlResult.selectedOnly),
              controlLabel: manualControlResult.controlLabel || '',
              buttonLabel: manualControlResult.buttonLabel || '',
              error: manualControlResult.error || ''
            };
          } else if (sawNoResumeInput) {
            cvUpload = {
              attempted: true,
              status: 'failed',
              filename: filePayload.filename,
              reason: 'no_resume_input',
              error: ''
            };
          } else if (sawNoFileInput) {
            cvUpload = {
              attempted: true,
              status: 'failed',
              filename: filePayload.filename,
              reason: 'no_file_input',
              error: ''
            };
          } else {
            cvUpload = {
              attempted: true,
              status: 'failed',
              filename: filePayload.filename,
              reason: 'no_file_input',
              error: ''
            };
          }
        }

        if (uploadedFrameId !== null) {
          await showStatusToast(tabId, `2/3 Esperando parser del ATS (${uploadedCv})...`);
          try {
            const waitRes = await chrome.scripting.executeScript({
              target: { tabId, frameIds: [uploadedFrameId] },
              func: async (waitOpts) => {
                if (typeof window.__jobAutofillWaitForAts === 'function') {
                  return await window.__jobAutofillWaitForAts(waitOpts);
                }
                return { waitedMs: 0 };
              },
              args: [
                {
                  timeoutMs: Number(autoCfg.atsWaitTimeoutMs) || 12000,
                  settleMs: Number(autoCfg.atsSettleMs) || 1400
                }
              ]
            });
            const wr = Array.isArray(waitRes) && waitRes[0] ? waitRes[0].result : null;
            if (wr && typeof wr.waitedMs === 'number') {
              atsWaitedMs = wr.waitedMs;
            }
          } catch (_waitErr) {
            // Proceed to autofill even if wait fails
          }
        }
      }
      await showStatusToast(tabId, '3/3 Rellenando campos y corrigiendo...');
    } catch (uploadErr) {
      if (cvUpload.status !== 'uploaded') {
        cvUpload = {
          attempted: true,
          status: 'failed',
          filename: cvUpload.filename,
          reason: 'upload_exception',
          error: String(uploadErr && uploadErr.message ? uploadErr.message : uploadErr)
        };
      }
      console.warn('Job Autofill resume upload step skipped:', uploadErr);
    }
  }

  const frameRunOpts = Object.assign({}, runOpts, { preserveCvMarks: shouldAttemptUpload });

  if (frameIds && frameIds.length > 0) {
    const settled = await Promise.allSettled(
      frameIds.map((fid) => injectAndRunFrame(tabId, fid, profile, frameRunOpts))
    );
    let anySucceeded = false;
    let firstError = null;
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value) {
        anySucceeded = true;
        results.push(item.value);
      } else if (item.status === 'rejected' && !firstError) {
        firstError = item.reason;
      }
    }
    if (!anySucceeded) {
      const msg = String(firstError && firstError.message ? firstError.message : firstError || 'No se pudo inyectar el script.');
      if (tabUrl && tabUrl.toLowerCase().startsWith('file://')) {
        throw new Error(
          'Para probar archivos locales (file://), ve a brave://extensions -> Detalles de Job Autofill Local y activa "Permitir acceso a URL de archivo".'
        );
      }
      throw new Error(msg);
    }
  } else {
    try {
      results = await injectAndRunAllFramesFallback(tabId, profile, frameRunOpts, true);
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      if (tabUrl && tabUrl.toLowerCase().startsWith('file://')) {
        throw new Error(
          'Para probar archivos locales (file://), ve a brave://extensions -> Detalles de Job Autofill Local y activa "Permitir acceso a URL de archivo".'
        );
      }
      try {
        results = await injectAndRunAllFramesFallback(tabId, profile, frameRunOpts, false);
      } catch (_retryErr) {
        throw new Error(msg);
      }
    }
  }

  const summary = { filled: 0, corrected: 0, skipped: 0, pendingRequired: [], pendingReview: [], unmappedRequired: [], uploadedCv, cvUpload, atsWaitedMs };
  for (const r of results || []) {
    if (r && r.result) {
      summary.filled += r.result.filled || 0;
      summary.corrected += r.result.corrected || 0;
      summary.skipped += r.result.skipped || 0;
      if (Array.isArray(r.result.pendingRequired)) {
        summary.pendingRequired.push(...r.result.pendingRequired);
      }
      if (Array.isArray(r.result.pendingReview)) {
        summary.pendingReview.push(...r.result.pendingReview);
      }
      if (Array.isArray(r.result.unmappedRequired)) {
        summary.unmappedRequired.push(...r.result.unmappedRequired);
      }
    }
  }

  await showAggregatedToast(tabId, summary);
  return summary;
}

async function clearMarksOnTab(tabId, tabUrl) {
  if (getRestrictedUrlReason(tabUrl)) return;
  const frameIds = await getInjectableFrameIds(tabId);
  if (frameIds && frameIds.length > 0) {
    await Promise.allSettled(
      frameIds.map((fid) =>
        chrome.scripting.executeScript({
          target: { tabId, frameIds: [fid] },
          func: () => {
            if (typeof window.__jobAutofillClearMarks === 'function') {
              window.__jobAutofillClearMarks();
            }
          }
        })
      )
    );
    return;
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        if (typeof window.__jobAutofillClearMarks === 'function') {
          window.__jobAutofillClearMarks();
        }
      }
    });
  } catch (_err) {
    // Ignore on restricted frames
  }
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'autofill-active-tab') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  try {
    await runAutofillOnTab(tab.id, tab.url, { overwrite: false, phoneFormatOverride: '' });
  } catch (err) {
    console.warn('Job Autofill shortcut error:', err);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === 'RUN_AUTOFILL') {
    runAutofillOnTab(msg.tabId, msg.tabUrl, msg.options)
      .then((summary) => sendResponse({ ok: true, summary }))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
    return true;
  }

  if (msg.type === 'CLEAR_MARKS') {
    clearMarksOnTab(msg.tabId, msg.tabUrl)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
    return true;
  }

  if (msg.type === 'BRIDGE_HEALTH') {
    getStoredProfile()
      .then((prof) => bridgeHealth(prof))
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
    return true;
  }

  if (msg.type === 'BRIDGE_MATCH') {
    (async () => {
      const prof = await getStoredProfile();
      if (!getSafeLoopbackBaseUrl(prof.automation && prof.automation.bridgeUrl)) {
        return { ok: false, configured: false };
      }
      const ctx = await getPageContextFromTab(msg.tabId, msg.tabUrl);
      const data = await bridgeMatch(prof, ctx);
      return Object.assign({ configured: true, pageContext: ctx }, data);
    })()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, configured: true, error: String(err && err.message ? err.message : err) }));
    return true;
  }

  if (msg.type === 'BRIDGE_SEND_EVENT') {
    (async () => {
      const prof = await getStoredProfile();
      const ctx = await getPageContextFromTab(msg.tabId, msg.tabUrl);
      const payload = Object.assign(
        {
          event: msg.event || 'submitted',
          url: ctx.url || msg.tabUrl || '',
          title: ctx.title || '',
          company: msg.company || '',
          role: msg.role || ''
        },
        msg.extra || {}
      );
      return await bridgeSendEvent(prof, payload);
    })()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
    return true;
  }

  if (msg.type === 'INSERT_SNIPPET') {
    (async () => {
      const frameIds = await getInjectableFrameIds(msg.tabId);
      const targets = frameIds && frameIds.length > 0 ? frameIds : [0];
      for (const fid of targets) {
        try {
          const target = await ensureScriptsInjected(msg.tabId, fid);
          const res = await chrome.scripting.executeScript({
            target,
            func: (txt) => (typeof window.__jobAutofillInsertSnippet === 'function' ? window.__jobAutofillInsertSnippet(txt) : { inserted: false }),
            args: [msg.text || '']
          });
          const r = Array.isArray(res) && res[0] ? res[0].result : null;
          if (r && r.inserted) return { ok: true, inserted: true };
        } catch (_err) {
          // Next frame
        }
      }
      return { ok: true, inserted: false };
    })()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
    return true;
  }

  return false;
});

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
      return { filled: 0, skipped: 0, pendingRequired: [] };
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
      return { filled: 0, skipped: 0, pendingRequired: [] };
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
  let results = [];
  const frameIds = await getInjectableFrameIds(tabId);

  if (frameIds && frameIds.length > 0) {
    const settled = await Promise.allSettled(
      frameIds.map((fid) => injectAndRunFrame(tabId, fid, profile, options))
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
      results = await injectAndRunAllFramesFallback(tabId, profile, options, true);
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      if (tabUrl && tabUrl.toLowerCase().startsWith('file://')) {
        throw new Error(
          'Para probar archivos locales (file://), ve a brave://extensions -> Detalles de Job Autofill Local y activa "Permitir acceso a URL de archivo".'
        );
      }
      try {
        results = await injectAndRunAllFramesFallback(tabId, profile, options, false);
      } catch (_retryErr) {
        throw new Error(msg);
      }
    }
  }

  const summary = { filled: 0, skipped: 0, pendingRequired: [] };
  for (const r of results || []) {
    if (r && r.result) {
      summary.filled += r.result.filled || 0;
      summary.skipped += r.result.skipped || 0;
      if (Array.isArray(r.result.pendingRequired)) {
        summary.pendingRequired.push(...r.result.pendingRequired);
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

  return false;
});

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const EXT_ROOT = path.resolve(__dirname, '..');

function findBrowserBinary() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const pwCache = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(pwCache)) {
    const dirs = fs
      .readdirSync(pwCache)
      .filter((d) => d.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const candidate = path.join(pwCache, d, sub);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  for (const bin of [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/brave-browser'
  ]) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        } else {
          resolve(msg.result);
        }
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }

  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    return sessionId;
  }

  async evaluate(sessionId, expression) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId
    );
    if (res && res.exceptionDetails) {
      const desc =
        (res.exceptionDetails.exception && res.exceptionDetails.exception.description) ||
        res.exceptionDetails.text ||
        'Runtime evaluation error';
      throw new Error(desc);
    }
    return res && res.result ? res.result.value : undefined;
  }
}

async function launchExtensionBrowser() {
  const bin = findBrowserBinary();
  assert.ok(bin, 'No Chromium/Chrome/Brave binary found for browser regression tests');

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'job-autofill-browser-test-'));
  const proc = spawn(
    bin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      `--disable-extensions-except=${EXT_ROOT}`,
      `--load-extension=${EXT_ROOT}`,
      'about:blank'
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for DevTools URL. stderr:\n${stderr}`));
    }, 10000);

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });

    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Browser exited early with code ${code}. stderr:\n${stderr}`));
    });
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (err) => reject(err.error || new Error('WebSocket error')), { once: true });
  });

  const cdp = new CdpClient(ws);

  // Wait for our extension service worker target
  let swTarget = null;
  for (let i = 0; i < 40; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    swTarget = targetInfos.find(
      (t) =>
        t.type === 'service_worker' &&
        t.url.startsWith('chrome-extension://') &&
        t.url.endsWith('/src/background/service_worker.js')
    );
    if (swTarget) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.ok(swTarget, 'Extension service worker target did not start');

  const extId = new URL(swTarget.url).hostname;
  const swSession = await cdp.attach(swTarget.targetId);

  return {
    cdp,
    extId,
    swSession,
    async close() {
      try {
        ws.close();
      } catch (_err) {
        // Ignore
      }
      proc.kill('SIGKILL');
      await new Promise((r) => setTimeout(r, 150));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  };
}

function createFixtureServer(pages) {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    const html = pages[urlPath];
    if (!html) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

async function waitUntil(fn, timeoutMs = 8000, stepMs = 100) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, stepMs));
  }
  if (lastErr) throw lastErr;
  throw new Error('Condition timed out');
}

async function seedStorage(browser) {
  const syntheticProfile = {
    personal: {
      firstName: 'Alex',
      firstSurname: 'Garcia',
      secondSurname: 'Lopez',
      email: 'alex.garcia@example.com',
      phoneCountryCode: '+34',
      phoneNumber: '600123456',
      linkedin: 'https://www.linkedin.com/in/alex-garcia-example',
      github: 'https://github.com/alexgarcia-example'
    },
    location: {
      city: 'Madrid',
      countryEn: 'Spain',
      countryEs: 'Espana',
      countryIso: 'ES'
    },
    automation: {
      autoUploadResume: true,
      correctParsedCoreFields: true,
      atsWaitTimeoutMs: 400,
      atsSettleMs: 150
    }
  };

  const syntheticPdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'ascii').toString('base64');
  const storedResume = {
    filename: 'alex_garcia_cv.pdf',
    mimeType: 'application/pdf',
    size: 56,
    updatedAt: '2026-12-13T12:00:00.000Z',
    bytesBase64: syntheticPdfBase64
  };

  await browser.cdp.evaluate(
    browser.swSession,
    `(async () => {
      const k1 = globalThis.JobAutofillProfile.STORAGE_KEY;
      const k2 = globalThis.JobAutofillProfile.RESUME_STORAGE_KEY;
      await chrome.storage.local.set({
        [k1]: ${JSON.stringify(syntheticProfile)},
        [k2]: ${JSON.stringify(storedResume)}
      });
      return true;
    })()`
  );
}

async function openFormTab(browser, formUrl) {
  const { targetId: formTargetId } = await browser.cdp.send('Target.createTarget', { url: formUrl });
  const formSession = await browser.cdp.attach(formTargetId);

  await waitUntil(async () => {
    const state = await browser.cdp.evaluate(formSession, 'document.readyState');
    return state === 'complete';
  });

  const tabId = await browser.cdp.evaluate(
    browser.swSession,
    `(async () => {
      const tabs = await chrome.tabs.query({ url: ${JSON.stringify(formUrl)} });
      return tabs && tabs[0] ? tabs[0].id : null;
    })()`
  );
  assert.ok(Number.isInteger(tabId), `Expected tabId for ${formUrl}`);

  return {
    formTargetId,
    formSession,
    tabId,
    close: async () => {
      await browser.cdp.send('Target.closeTarget', { targetId: formTargetId }).catch(() => {});
    }
  };
}

async function runPopupOnTab(browser, tabId, options = {}) {
  const popupUrl = `chrome-extension://${browser.extId}/src/popup/popup.html?tabId=${tabId}`;
  const { targetId: popupTargetId } = await browser.cdp.send('Target.createTarget', { url: popupUrl });
  const popupSession = await browser.cdp.attach(popupTargetId);

  const waitForStoredCv = options.waitForStoredCv !== false;
  await waitUntil(async () => {
    return await browser.cdp.evaluate(
      popupSession,
      `(() => {
        const badge = document.getElementById('profileBadge');
        const btn = document.getElementById('fillBtn');
        const sel = document.getElementById('cvSelect');
        if (!btn || !badge || badge.textContent === 'Cargando...') return false;
        if (${JSON.stringify(waitForStoredCv)}) {
          return Boolean(sel && sel.querySelector('option[value="__stored__"]'));
        }
        return true;
      })()`
    );
  });

  if (options.selectCvValue) {
    await browser.cdp.evaluate(
      popupSession,
      `(() => {
        const sel = document.getElementById('cvSelect');
        sel.value = ${JSON.stringify(options.selectCvValue)};
        return sel.value;
      })()`
    );
  }

  if (typeof options.correctParsedCoreFields === 'boolean') {
    await browser.cdp.evaluate(
      popupSession,
      `document.getElementById('correctParsedToggle').checked = ${JSON.stringify(options.correctParsedCoreFields)};`
    );
  }

  if (typeof options.overwrite === 'boolean') {
    await browser.cdp.evaluate(
      popupSession,
      `document.getElementById('overwriteToggle').checked = ${JSON.stringify(options.overwrite)};`
    );
  }

  const selectedCv = await browser.cdp.evaluate(
    popupSession,
    `(() => ({
      value: document.getElementById('cvSelect').value,
      text: document.getElementById('cvSelect').selectedOptions[0]?.textContent || ''
    }))()`
  );

  await browser.cdp.evaluate(popupSession, `document.getElementById('fillBtn').click()`);

  const popupResult = await waitUntil(async () => {
    return await browser.cdp.evaluate(
      popupSession,
      `(() => {
        const box = document.getElementById('resultBox');
        const btn = document.getElementById('fillBtn');
        if (!box || box.classList.contains('hidden') || !btn || btn.disabled) return null;
        const statusEl = box.querySelector('[data-cv-status]');
        const reqItems = Array.from(box.querySelectorAll('[data-pending-required] li')).map((li) => li.textContent.trim());
        const revItems = Array.from(box.querySelectorAll('[data-pending-review] li')).map((li) => li.textContent.trim());
        return {
          className: box.className,
          text: box.textContent.replace(/\\s+/g, ' ').trim(),
          html: box.innerHTML,
          cvStatus: statusEl ? statusEl.getAttribute('data-cv-status') : '',
          cvStatusText: statusEl ? statusEl.textContent.replace(/\\s+/g, ' ').trim() : '',
          pendingRequiredItems: reqItems,
          pendingReviewItems: revItems
        };
      })()`
    );
  }, options.popupTimeoutMs || 15000);

  const closePopup = async () => {
    await browser.cdp.send('Target.closeTarget', { targetId: popupTargetId }).catch(() => {});
  };

  return { popupSession, selectedCv, popupResult, closePopup };
}

async function runPopupAutofillOnUrl(browser, formUrl, options = {}) {
  const tab = await openFormTab(browser, formUrl);
  const run = await runPopupOnTab(browser, tab.tabId, options);

  const cleanup = async () => {
    await run.closePopup();
    await tab.close();
  };

  return {
    formSession: tab.formSession,
    popupSession: run.popupSession,
    selectedCv: run.selectedCv,
    popupResult: run.popupResult,
    cleanup
  };
}

async function typeManualInput(browser, formSession, selector, text) {
  await browser.cdp.evaluate(
    formSession,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('Missing input for selector: ' + ${JSON.stringify(selector)});
      el.focus();
      el.select();
    })()`
  );
  await browser.cdp.send(
    'Input.dispatchKeyEvent',
    { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
    formSession
  );
  await browser.cdp.send(
    'Input.dispatchKeyEvent',
    { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
    formSession
  );
  await browser.cdp.send('Input.insertText', { text }, formSession);
  await browser.cdp.evaluate(
    formSession,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (el) el.blur();
    })()`
  );
}

const SINGLE_CV_LEVER_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Single CV Form</title></head>
<body>
  <form id="appForm">
    <h1>Apply for Software Engineer</h1>
    <ul>
      <li class="application-question resume">
        <label>
          <div class="application-label">Resume/CV <span class="required">*</span></div>
          <div class="application-field">
            <a class="postings-btn">ATTACH RESUME/CV</a>
            <input id="resume-upload-input" class="application-file-input" name="resume" type="file" style="opacity:0;width:1px;height:1px;">
          </div>
        </label>
      </li>
      <li><label>Full name * <input type="text" name="name" required></label></li>
      <li><label>Email * <input type="email" name="email" required></label></li>
      <li><label>LinkedIn URL <input type="url" name="urls[LinkedIn]"></label></li>
    </ul>
    <button type="submit">Submit application</button>
  </form>
  <script>
    window.__events = { resumeInput: 0, resumeChange: 0, submits: 0 };
    const r = document.getElementById('resume-upload-input');
    r.addEventListener('input', () => { window.__events.resumeInput++; });
    r.addEventListener('change', () => { window.__events.resumeChange++; });
    document.getElementById('appForm').addEventListener('submit', (e) => {
      e.preventDefault();
      window.__events.submits++;
    });
  </script>
</body>
</html>`;

const CV_AND_COVER_GREENHOUSE_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - CV and Cover Letter</title></head>
<body>
  <form id="appForm">
    <h1>Backend Engineer</h1>
    <section>
      <h2>Resume and Cover Letter</h2>
      <div class="field">
        <label for="resume">Resume/CV *</label>
        <div class="dropzone">
          <input type="file" id="resume" name="job_application[resume]" accept=".pdf,.doc,.docx,.txt,.rtf" style="display:none">
          <button type="button">Attach</button>
        </div>
      </div>
      <div class="field">
        <label for="cover_letter">Cover Letter</label>
        <div class="dropzone">
          <input type="file" id="cover_letter" name="job_application[cover_letter]" accept=".pdf,.doc,.docx,.txt,.rtf" style="display:none">
          <button type="button">Attach</button>
        </div>
      </div>
    </section>
    <div class="field"><label for="first_name">First Name *</label><input id="first_name" type="text" required></div>
    <div class="field"><label for="last_name">Last Name *</label><input id="last_name" type="text" required></div>
    <div class="field"><label for="email">Email *</label><input id="email" type="email" required></div>
    <button type="submit">Submit Application</button>
  </form>
  <script>
    window.__events = { resumeInput: 0, resumeChange: 0, coverInput: 0, coverChange: 0, submits: 0 };
    const r = document.getElementById('resume');
    const c = document.getElementById('cover_letter');
    r.addEventListener('input', () => { window.__events.resumeInput++; });
    r.addEventListener('change', () => { window.__events.resumeChange++; });
    c.addEventListener('input', () => { window.__events.coverInput++; });
    c.addEventListener('change', () => { window.__events.coverChange++; });
    document.getElementById('appForm').addEventListener('submit', (e) => {
      e.preventDefault();
      window.__events.submits++;
    });
  </script>
</body>
</html>`;

const CV_AND_CARTA_ES_HTML = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><title>Oferta - CV y Carta</title></head>
<body>
  <form id="appForm">
    <h1>Ingeniero de Datos</h1>
    <section>
      <h2>Documentacion (CV y Carta de presentacion)</h2>
      <div class="field">
        <label for="cv-upload">Adjuntar CV *</label>
        <input type="file" id="cv-upload" accept=".pdf,.docx" style="display:none">
      </div>
      <div class="field">
        <label for="carta-presentacion">Carta de presentacion</label>
        <input type="file" id="carta-presentacion" accept=".pdf,.docx" style="display:none">
      </div>
    </section>
    <div class="field"><label for="nombre">Nombre *</label><input id="nombre" type="text" required></div>
    <div class="field"><label for="correo">Correo electronico *</label><input id="correo" type="email" required></div>
    <button type="submit">Enviar candidatura</button>
  </form>
  <script>
    window.__events = { cvInput: 0, cvChange: 0, cartaInput: 0, cartaChange: 0, submits: 0 };
    document.getElementById('cv-upload').addEventListener('input', () => { window.__events.cvInput++; });
    document.getElementById('cv-upload').addEventListener('change', () => { window.__events.cvChange++; });
    document.getElementById('carta-presentacion').addEventListener('input', () => { window.__events.cartaInput++; });
    document.getElementById('carta-presentacion').addEventListener('change', () => { window.__events.cartaChange++; });
    document.getElementById('appForm').addEventListener('submit', (e) => {
      e.preventDefault();
      window.__events.submits++;
    });
  </script>
</body>
</html>`;

const NO_FILE_INPUT_HTML = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><title>Sin campo de archivo</title></head>
<body>
  <form id="appForm">
    <label>Nombre * <input id="nombre" type="text" required></label>
    <label>Email * <input id="email" type="email" required></label>
  </form>
</body>
</html>`;

const ONLY_COVER_LETTER_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Only Cover Letter Upload</title></head>
<body>
  <form id="appForm">
    <label>First Name * <input id="first_name" type="text" required></label>
    <label>Email * <input id="email" type="email" required></label>
    <div class="field">
      <label for="cover_letter">Cover Letter</label>
      <input type="file" id="cover_letter" accept=".pdf">
    </div>
  </form>
  <script>
    window.__events = { coverInput: 0, coverChange: 0 };
    document.getElementById('cover_letter').addEventListener('input', () => { window.__events.coverInput++; });
    document.getElementById('cover_letter').addEventListener('change', () => { window.__events.coverChange++; });
  </script>
</body>
</html>`;

test('Browser regression: default stored CV upload, cover letter isolation, and popup status feedback', async (t) => {
  const server = await createFixtureServer({
    '/single-cv': SINGLE_CV_LEVER_HTML,
    '/cv-and-cover': CV_AND_COVER_GREENHOUSE_HTML,
    '/cv-and-carta-es': CV_AND_CARTA_ES_HTML,
    '/no-file-input': NO_FILE_INPUT_HTML,
    '/only-cover-letter': ONLY_COVER_LETTER_HTML
  });
  const browser = await launchExtensionBrowser();

  t.after(async () => {
    await browser.close();
    await server.close();
  });

  await seedStorage(browser);

  await t.test('Single CV form attaches default PDF, fires input/change, does not submit, and popup reports success', async () => {
    const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/single-cv`);
    try {
      assert.equal(run.selectedCv.value, '__stored__');
      assert.match(run.selectedCv.text, /Subir:\s*alex_garcia_cv\.pdf/);

      const pageState = await browser.cdp.evaluate(
        run.formSession,
        `(() => {
          const inp = document.getElementById('resume-upload-input');
          return {
            filesLen: inp.files ? inp.files.length : 0,
            fileName: inp.files && inp.files[0] ? inp.files[0].name : '',
            fileType: inp.files && inp.files[0] ? inp.files[0].type : '',
            fileSize: inp.files && inp.files[0] ? inp.files[0].size : 0,
            nameVal: document.querySelector('input[name="name"]').value,
            emailVal: document.querySelector('input[name="email"]').value,
            events: window.__events
          };
        })()`
      );

      assert.equal(pageState.filesLen, 1);
      assert.equal(pageState.fileName, 'alex_garcia_cv.pdf');
      assert.equal(pageState.fileType, 'application/pdf');
      assert.ok(pageState.fileSize > 0);
      assert.equal(pageState.events.resumeInput, 1);
      assert.equal(pageState.events.resumeChange, 1);
      assert.equal(pageState.events.submits, 0);
      assert.equal(pageState.nameVal, 'Alex Garcia Lopez');
      assert.equal(pageState.emailVal, 'alex.garcia@example.com');

      assert.equal(run.popupResult.cvStatus, 'uploaded');
      assert.match(run.popupResult.cvStatusText, /CV adjuntado:\s*alex_garcia_cv\.pdf/);
      assert.ok(!run.popupResult.className.includes('cv-warning'));
    } finally {
      await run.cleanup();
    }
  });

  await t.test('Form with separate CV and Cover Letter attaches PDF only to CV and leaves Cover Letter untouched', async () => {
    const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/cv-and-cover`);
    try {
      const pageState = await browser.cdp.evaluate(
        run.formSession,
        `(() => {
          const r = document.getElementById('resume');
          const c = document.getElementById('cover_letter');
          return {
            resumeFiles: r.files ? r.files.length : 0,
            resumeName: r.files && r.files[0] ? r.files[0].name : '',
            coverFiles: c.files ? c.files.length : 0,
            firstName: document.getElementById('first_name').value,
            lastName: document.getElementById('last_name').value,
            email: document.getElementById('email').value,
            events: window.__events
          };
        })()`
      );

      assert.equal(pageState.resumeFiles, 1);
      assert.equal(pageState.resumeName, 'alex_garcia_cv.pdf');
      assert.equal(pageState.coverFiles, 0);
      assert.equal(pageState.events.resumeInput, 1);
      assert.equal(pageState.events.resumeChange, 1);
      assert.equal(pageState.events.coverInput, 0);
      assert.equal(pageState.events.coverChange, 0);
      assert.equal(pageState.events.submits, 0);
      assert.equal(pageState.firstName, 'Alex');
      assert.equal(pageState.lastName, 'Garcia Lopez');
      assert.equal(pageState.email, 'alex.garcia@example.com');

      assert.equal(run.popupResult.cvStatus, 'uploaded');
      assert.match(run.popupResult.cvStatusText, /CV adjuntado:\s*alex_garcia_cv\.pdf/);
    } finally {
      await run.cleanup();
    }
  });

  await t.test('Spanish form with CV and Carta de presentacion attaches PDF only to CV', async () => {
    const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/cv-and-carta-es`);
    try {
      const pageState = await browser.cdp.evaluate(
        run.formSession,
        `(() => {
          const cv = document.getElementById('cv-upload');
          const carta = document.getElementById('carta-presentacion');
          return {
            cvFiles: cv.files ? cv.files.length : 0,
            cvName: cv.files && cv.files[0] ? cv.files[0].name : '',
            cartaFiles: carta.files ? carta.files.length : 0,
            nombre: document.getElementById('nombre').value,
            correo: document.getElementById('correo').value,
            events: window.__events
          };
        })()`
      );

      assert.equal(pageState.cvFiles, 1);
      assert.equal(pageState.cvName, 'alex_garcia_cv.pdf');
      assert.equal(pageState.cartaFiles, 0);
      assert.equal(pageState.events.cvInput, 1);
      assert.equal(pageState.events.cvChange, 1);
      assert.equal(pageState.events.cartaInput, 0);
      assert.equal(pageState.events.cartaChange, 0);
      assert.equal(pageState.events.submits, 0);
      assert.equal(pageState.nombre, 'Alex Garcia Lopez');
      assert.equal(pageState.correo, 'alex.garcia@example.com');

      assert.equal(run.popupResult.cvStatus, 'uploaded');
    } finally {
      await run.cleanup();
    }
  });

  await t.test('Popup explicitly reports failure when form has no file input even though text fields fill', async () => {
    const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/no-file-input`);
    try {
      const pageState = await browser.cdp.evaluate(
        run.formSession,
        `(() => ({
          nombre: document.getElementById('nombre').value,
          email: document.getElementById('email').value
        }))()`
      );
      assert.equal(pageState.nombre, 'Alex Garcia Lopez');
      assert.equal(pageState.email, 'alex.garcia@example.com');

      assert.equal(run.popupResult.cvStatus, 'failed');
      assert.ok(run.popupResult.className.includes('cv-warning'));
      assert.match(run.popupResult.cvStatusText, /No se pudo adjuntar el CV/);
      assert.match(run.popupResult.cvStatusText, /No se encontro ningun campo de archivo/);
      assert.match(run.popupResult.text, /Rellenados:\s*2/);
    } finally {
      await run.cleanup();
    }
  });

  await t.test('Popup explicitly reports failure when form only has Cover Letter upload and no compatible CV field', async () => {
    const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/only-cover-letter`);
    try {
      const pageState = await browser.cdp.evaluate(
        run.formSession,
        `(() => {
          const c = document.getElementById('cover_letter');
          return {
            coverFiles: c.files ? c.files.length : 0,
            firstName: document.getElementById('first_name').value,
            email: document.getElementById('email').value,
            events: window.__events
          };
        })()`
      );
      assert.equal(pageState.coverFiles, 0);
      assert.equal(pageState.events.coverInput, 0);
      assert.equal(pageState.events.coverChange, 0);
      assert.equal(pageState.firstName, 'Alex');
      assert.equal(pageState.email, 'alex.garcia@example.com');

      assert.equal(run.popupResult.cvStatus, 'failed');
      assert.ok(run.popupResult.className.includes('cv-warning'));
      assert.match(run.popupResult.cvStatusText, /No se pudo adjuntar el CV/);
      assert.match(run.popupResult.cvStatusText, /No se encontro un campo compatible para CV\/Resume/);
    } finally {
      await run.cleanup();
    }
  });

  await t.test('Popup skip selection leaves CV empty without showing upload success or failure', async () => {
    const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/single-cv`, {
      selectCvValue: '__skip__'
    });
    try {
      const filesLen = await browser.cdp.evaluate(
        run.formSession,
        `document.getElementById('resume-upload-input').files.length`
      );
      assert.equal(filesLen, 0);
      assert.equal(run.popupResult.cvStatus, '');
      assert.ok(!run.popupResult.className.includes('cv-warning'));
    } finally {
      await run.cleanup();
    }
  });
});

const GREENHOUSE_NO_PARSER_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Greenhouse Local Copy - No Parser</title></head>
<body>
  <form id="application_form">
    <h1>Software Engineer</h1>
    <div class="field"><label for="first_name">First Name *</label><input id="first_name" type="text" required></div>
    <div class="field"><label for="last_name">Last Name *</label><input id="last_name" type="text" required></div>
    <div class="field"><label for="email">Email *</label><input id="email" type="email" required></div>
    <div class="field"><label for="phone">Phone</label><input id="phone" type="tel"></div>
  </form>
</body>
</html>`;

const ES_LEVER_NO_PARSER_HTML = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><title>Lever Local Copy - ES</title></head>
<body>
  <form id="appForm">
    <h1>Desarrollador Backend</h1>
    <label>Nombre * <input id="nombre" type="text" required></label>
    <label>Apellidos * <input id="apellidos" type="text" required></label>
    <label>Correo electronico * <input id="correo" type="email" required></label>
  </form>
</body>
</html>`;

const GREENHOUSE_WITH_ATS_PARSER_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Greenhouse Local Copy - With ATS Parser</title></head>
<body>
  <form id="application_form">
    <h1>Senior Engineer</h1>
    <div class="field">
      <label for="resume">Resume/CV *</label>
      <input type="file" id="resume" name="job_application[resume]" accept=".pdf,.doc,.docx">
    </div>
    <div class="field"><label for="first_name">First Name *</label><input id="first_name" type="text" required></div>
    <div class="field"><label for="last_name">Last Name *</label><input id="last_name" type="text" required></div>
    <div class="field"><label for="email">Email *</label><input id="email" type="email" required></div>
    <div class="field"><label for="phone">Phone</label><input id="phone" type="tel"></div>
    <div class="field"><label for="linkedin">LinkedIn Profile</label><input id="linkedin" type="url"></div>
  </form>
  <script>
    window.__parserRuns = 0;
    document.getElementById('resume').addEventListener('change', (e) => {
      if (!e.target.files || e.target.files.length === 0) return;
      window.__parserRuns++;
      setTimeout(() => {
        document.getElementById('first_name').value = 'Alex';
        document.getElementById('last_name').value = 'Garcia';
        document.getElementById('email').value = 'parsed.wrong@example.invalid';
        document.getElementById('phone').value = '600123456';
        document.getElementById('linkedin').value = 'linkedin.com/in/alex-garcia-example';
      }, 40);
    });
  </script>
</body>
</html>`;

test('Browser regression: ATS core field correction only modifies parser-identified values when Overwrite is off', async (t) => {
  const server = await createFixtureServer({
    '/gh-no-parser': GREENHOUSE_NO_PARSER_HTML,
    '/es-lever-no-parser': ES_LEVER_NO_PARSER_HTML,
    '/gh-with-parser': GREENHOUSE_WITH_ATS_PARSER_HTML
  });
  const browser = await launchExtensionBrowser();

  t.after(async () => {
    await browser.close();
    await server.close();
  });

  await seedStorage(browser);

  await t.test('Case 1 (manual value): preserves manually typed/edited email and pre-existing manual values with Overwrite off', async () => {
    // 1a. Exact Issue 2 repro: fill -> manual edit to edited@example.invalid -> re-fill without Overwrite
    const tab = await openFormTab(browser, `${server.baseUrl}/gh-no-parser`);
    try {
      const run1 = await runPopupOnTab(browser, tab.tabId, {
        selectCvValue: '__skip__',
        overwrite: false,
        correctParsedCoreFields: true
      });
      await run1.closePopup();

      let values = await browser.cdp.evaluate(
        tab.formSession,
        `({
          firstName: document.getElementById('first_name').value,
          lastName: document.getElementById('last_name').value,
          email: document.getElementById('email').value
        })`
      );
      assert.equal(values.firstName, 'Alex');
      assert.equal(values.lastName, 'Garcia Lopez');
      assert.equal(values.email, 'alex.garcia@example.com');

      await typeManualInput(browser, tab.formSession, '#email', 'edited@example.invalid');

      const run2 = await runPopupOnTab(browser, tab.tabId, {
        selectCvValue: '__skip__',
        overwrite: false,
        correctParsedCoreFields: true
      });
      try {
        values = await browser.cdp.evaluate(
          tab.formSession,
          `({
            email: document.getElementById('email').value,
            firstName: document.getElementById('first_name').value
          })`
        );
        assert.equal(values.email, 'edited@example.invalid');
        assert.equal(values.firstName, 'Alex');
        assert.doesNotMatch(run2.popupResult.text, /Corregidos:/);
        assert.match(run2.popupResult.text, /Omitidos:\s*[1-9]\d*/);
      } finally {
        await run2.closePopup();
      }
    } finally {
      await tab.close();
    }

    // 1b. Pre-existing manual value in Spanish form (unknown origin before extension runs)
    const esTab = await openFormTab(browser, `${server.baseUrl}/es-lever-no-parser`);
    try {
      await typeManualInput(browser, esTab.formSession, '#correo', 'manual.es@example.invalid');
      await typeManualInput(browser, esTab.formSession, '#apellidos', 'Apellido Manual');

      const runEs = await runPopupOnTab(browser, esTab.tabId, {
        selectCvValue: '__skip__',
        overwrite: false,
        correctParsedCoreFields: true
      });
      try {
        const esValues = await browser.cdp.evaluate(
          esTab.formSession,
          `({
            nombre: document.getElementById('nombre').value,
            apellidos: document.getElementById('apellidos').value,
            correo: document.getElementById('correo').value
          })`
        );
        assert.equal(esValues.nombre, 'Alex');
        assert.equal(esValues.apellidos, 'Apellido Manual');
        assert.equal(esValues.correo, 'manual.es@example.invalid');
        assert.doesNotMatch(runEs.popupResult.text, /Corregidos:/);
      } finally {
        await runEs.closePopup();
      }
    } finally {
      await esTab.close();
    }
  });

  await t.test('Case 2 (parser-identified value): corrects core fields populated by ATS parser even with Overwrite off', async () => {
    const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/gh-with-parser`, {
      selectCvValue: '__stored__',
      overwrite: false,
      correctParsedCoreFields: true
    });
    try {
      const state = await browser.cdp.evaluate(
        run.formSession,
        `({
          parserRuns: window.__parserRuns,
          firstName: document.getElementById('first_name').value,
          lastName: document.getElementById('last_name').value,
          email: document.getElementById('email').value,
          phone: document.getElementById('phone').value,
          linkedin: document.getElementById('linkedin').value
        })`
      );
      assert.equal(state.parserRuns, 1);
      assert.equal(state.firstName, 'Alex');
      assert.equal(state.lastName, 'Garcia Lopez');
      assert.equal(state.email, 'alex.garcia@example.com');
      assert.equal(state.phone, '+34 600 123 456');
      assert.equal(state.linkedin, 'https://www.linkedin.com/in/alex-garcia-example');

      assert.equal(run.popupResult.cvStatus, 'uploaded');
      assert.match(run.popupResult.text, /Corregidos:\s*4/);
    } finally {
      await run.cleanup();
    }
  });

  await t.test('Case 3 (manually edited after parser): preserves field edited after parser while correcting untouched parser fields', async () => {
    const tab = await openFormTab(browser, `${server.baseUrl}/gh-with-parser`);
    try {
      // Run 1: upload CV and let ATS parser populate fields, with post-ATS correction disabled
      const run1 = await runPopupOnTab(browser, tab.tabId, {
        selectCvValue: '__stored__',
        overwrite: false,
        correctParsedCoreFields: false
      });
      await run1.closePopup();

      let state = await browser.cdp.evaluate(
        tab.formSession,
        `({
          parserRuns: window.__parserRuns,
          lastName: document.getElementById('last_name').value,
          email: document.getElementById('email').value,
          phone: document.getElementById('phone').value,
          linkedin: document.getElementById('linkedin').value
        })`
      );
      assert.equal(state.parserRuns, 1);
      assert.equal(state.lastName, 'Garcia');
      assert.equal(state.email, 'parsed.wrong@example.invalid');

      // User manually edits email after the ATS parser populated it; leaves lastName/phone/linkedin untouched
      await typeManualInput(browser, tab.formSession, '#email', 'edited@example.invalid');

      // Run 2: enable ATS correction with Overwrite still disabled
      const run2 = await runPopupOnTab(browser, tab.tabId, {
        selectCvValue: '__stored__',
        overwrite: false,
        correctParsedCoreFields: true
      });
      try {
        state = await browser.cdp.evaluate(
          tab.formSession,
          `({
            email: document.getElementById('email').value,
            lastName: document.getElementById('last_name').value,
            phone: document.getElementById('phone').value,
            linkedin: document.getElementById('linkedin').value
          })`
        );
        // Email was manually edited after the parser -> MUST be preserved
        assert.equal(state.email, 'edited@example.invalid');
        // Untouched parser-origin fields -> corrected
        assert.equal(state.lastName, 'Garcia Lopez');
        assert.equal(state.phone, '+34 600 123 456');
        assert.equal(state.linkedin, 'https://www.linkedin.com/in/alex-garcia-example');
        assert.match(run2.popupResult.text, /Corregidos:\s*3/);
      } finally {
        await run2.closePopup();
      }

      // User now also manually edits lastName after Run 2 corrected it, and runs Run 3
      await typeManualInput(browser, tab.formSession, '#last_name', 'Apellido Editado');
      const run3 = await runPopupOnTab(browser, tab.tabId, {
        selectCvValue: '__stored__',
        overwrite: false,
        correctParsedCoreFields: true
      });
      try {
        state = await browser.cdp.evaluate(
          tab.formSession,
          `({
            email: document.getElementById('email').value,
            lastName: document.getElementById('last_name').value
          })`
        );
        assert.equal(state.email, 'edited@example.invalid');
        assert.equal(state.lastName, 'Apellido Editado');
        assert.doesNotMatch(run3.popupResult.text, /Corregidos:/);
      } finally {
        await run3.closePopup();
      }
    } finally {
      await tab.close();
    }
  });
});

const WOVEN_LEVER_FORM_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Woven by Toyota (Local Copy)</title></head>
<body>
  <form id="application-form">
    <h1>Software Engineer - Woven</h1>
    <ul>
      <li class="application-question">
        <label>
          <div class="application-label">Full name <span class="required">&#10033;</span></div>
          <div class="application-field"><input id="woven-name" type="text" name="name" required></div>
        </label>
      </li>
      <li class="application-question">
        <label>
          <div class="application-label">Email <span class="required">&#10033;</span></div>
          <div class="application-field"><input id="woven-email" type="email" name="email" required></div>
        </label>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Applicant Declarations <span class="required">&#10033;</span></div>
        <div class="application-field">
          <ul>
            <li>
              <label>
                <input id="woven-bg" type="checkbox" name="cards[woven][field0]" value="bg" required>
                <span>I acknowledge and consent to a pre-employment background check</span>
              </label>
            </li>
            <li>
              <label>
                <input id="woven-nda" type="checkbox" name="cards[woven][field1]" value="nda">
                <span>I have read and agree to the Candidate Non-Disclosure Agreement (NDA)</span>
              </label>
            </li>
            <li>
              <label>
                <input id="woven-privacy" type="checkbox" name="cards[woven][field2]" value="privacy" required>
                <span>I have read and understood the Applicant Privacy Notice</span>
              </label>
            </li>
          </ul>
        </div>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Job Updates</div>
        <div class="application-field">
          <ul>
            <li>
              <label>
                <input id="woven-marketing" type="checkbox" name="cards[woven][field3]" value="mkt">
                <span>Subscribe to marketing emails and future job opportunities</span>
              </label>
            </li>
          </ul>
        </div>
      </li>
    </ul>
    <button type="submit">Submit application</button>
  </form>
</body>
</html>`;

const WAVE_LEVER_FORM_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Wave (Local Copy)</title></head>
<body>
  <form id="application-form">
    <h1>Backend Engineer - Wave</h1>
    <ul>
      <li class="application-question">
        <label>
          <div class="application-label">Full name <span class="required">*</span></div>
          <div class="application-field"><input id="wave-name" type="text" name="name" required></div>
        </label>
      </li>
      <li class="application-question">
        <label>
          <div class="application-label">Email <span class="required">*</span></div>
          <div class="application-field"><input id="wave-email" type="email" name="email" required></div>
        </label>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Background Check Declaration <span class="required">&#10033;</span></div>
        <div class="application-field">
          <ul>
            <li>
              <label>
                <input id="wave-bg" type="checkbox" name="cards[wave][field0]" value="agree" required>
                <span>I understand and agree that an offer of employment is contingent upon a future background check, and I do not foresee any issues with the result</span>
              </label>
            </li>
          </ul>
        </div>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Candidate Privacy Notice</div>
        <div class="application-field">
          <ul>
            <li>
              <label>
                <input id="wave-privacy-opt" type="checkbox" name="cards[wave][field1]" value="privacy">
                <span>I acknowledge that I have read the Candidate Privacy Notice</span>
              </label>
            </li>
          </ul>
        </div>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Talent Community</div>
        <div class="application-field">
          <ul>
            <li>
              <label>
                <input id="wave-marketing" type="checkbox" name="cards[wave][field2]" value="talent">
                <span>Keep me informed about future roles and marketing newsletters</span>
              </label>
            </li>
          </ul>
        </div>
      </li>
    </ul>
    <button type="submit">Submit application</button>
  </form>
</body>
</html>`;

const SYSDIG_LEVER_FORM_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Sysdig (Local Copy)</title></head>
<body>
  <form id="application-form">
    <h1>Security Engineer - Sysdig</h1>
    <ul>
      <li class="application-question">
        <label>
          <div class="application-label">Full name <span class="required">&#10033;</span></div>
          <div class="application-field"><input id="sysdig-name" type="text" name="name" required></div>
        </label>
      </li>
      <li class="application-question">
        <label>
          <div class="application-label">Email <span class="required">&#10033;</span></div>
          <div class="application-field"><input id="sysdig-email" type="email" name="email" required></div>
        </label>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Right to Work Notice <span class="required">&#10033;</span></div>
        <div class="application-field">
          <ul>
            <li>
              <label>
                <input id="sysdig-rtw" type="checkbox" name="cards[sysdig][field0]" value="ack">
                <span>I agree</span>
              </label>
            </li>
          </ul>
        </div>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Background and Identity Verification <span class="required">&#10033;</span></div>
        <div class="application-field">
          <ul>
            <li>
              <label>
                <input id="sysdig-bg-id" type="checkbox" name="cards[sysdig][field1]" value="yes" required>
                <span>I acknowledge and consent to background and identity verification checks</span>
              </label>
            </li>
          </ul>
        </div>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Privacy Notice <span class="required">&#10033;</span></div>
        <div class="application-field">
          <ul>
            <li>
              <label>
                <input id="sysdig-privacy" type="checkbox" name="cards[sysdig][field2]" value="yes" required>
                <span>I have read and understood the Applicant Privacy Notice</span>
              </label>
            </li>
          </ul>
        </div>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Marketing Preferences</div>
        <div class="application-field">
          <ul>
            <li>
              <label>
                <input id="sysdig-marketing" type="checkbox" name="cards[sysdig][field3]" value="mkt">
                <span>Send me promotional communications and job alerts</span>
              </label>
            </li>
          </ul>
        </div>
      </li>
    </ul>
    <button type="submit">Submit application</button>
  </form>
</body>
</html>`;

async function setTestProfileStorage(browser, profilePatch = null) {
  await browser.cdp.evaluate(
    browser.swSession,
    `(async () => {
      const k1 = globalThis.JobAutofillProfile.STORAGE_KEY;
      const k2 = globalThis.JobAutofillProfile.RESUME_STORAGE_KEY;
      await chrome.storage.local.remove([k1, k2]);
      if (${JSON.stringify(Boolean(profilePatch))}) {
        const normalized = globalThis.JobAutofillProfile.normalizeProfile(${JSON.stringify(profilePatch)});
        await chrome.storage.local.set({ [k1]: normalized });
      }
      return true;
    })()`
  );
}

test('Browser regression: declarations on Woven, Wave, and Sysdig forms stay unchecked with default profile and report items for review', async (t) => {
  const server = await createFixtureServer({
    '/woven': WOVEN_LEVER_FORM_HTML,
    '/wave': WAVE_LEVER_FORM_HTML,
    '/sysdig': SYSDIG_LEVER_FORM_HTML
  });
  const browser = await launchExtensionBrowser();

  t.after(async () => {
    await browser.close();
    await server.close();
  });

  await t.test('Fresh default profile leaves all Woven, Wave, and Sysdig declarations unchecked (even when required) and lists them for review', async () => {
    await setTestProfileStorage(browser, null);

    // 1. Woven form
    const wovenRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/woven`, { waitForStoredCv: false });
    try {
      const state = await browser.cdp.evaluate(
        wovenRun.formSession,
        `(() => {
          const markStatus = (id) => {
            const el = document.getElementById(id);
            const lbl = el && el.closest('label');
            return el.getAttribute('data-job-autofill-mark') || (lbl ? lbl.getAttribute('data-job-autofill-mark') : '') || '';
          };
          return {
            bgChecked: document.getElementById('woven-bg').checked,
            ndaChecked: document.getElementById('woven-nda').checked,
            privacyChecked: document.getElementById('woven-privacy').checked,
            mktChecked: document.getElementById('woven-marketing').checked,
            bgStatus: markStatus('woven-bg'),
            ndaStatus: markStatus('woven-nda'),
            privacyStatus: markStatus('woven-privacy'),
            mktStatus: markStatus('woven-marketing')
          };
        })()`
      );
      assert.equal(state.bgChecked, false);
      assert.equal(state.ndaChecked, false);
      assert.equal(state.privacyChecked, false);
      assert.equal(state.mktChecked, false);
      assert.equal(state.bgStatus, 'pending');
      assert.equal(state.ndaStatus, 'pending');
      assert.equal(state.privacyStatus, 'pending');
      assert.equal(state.mktStatus, '');

      assert.ok(wovenRun.popupResult.pendingRequiredItems.some((txt) => /background check/i.test(txt)));
      assert.ok(wovenRun.popupResult.pendingRequiredItems.some((txt) => /Non-Disclosure Agreement|NDA/i.test(txt)));
      assert.ok(wovenRun.popupResult.pendingRequiredItems.some((txt) => /Privacy Notice/i.test(txt)));
    } finally {
      await wovenRun.cleanup();
    }

    // 2. Wave form
    const waveRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/wave`, { waitForStoredCv: false });
    try {
      const state = await browser.cdp.evaluate(
        waveRun.formSession,
        `(() => {
          const markStatus = (id) => {
            const el = document.getElementById(id);
            const lbl = el && el.closest('label');
            return el.getAttribute('data-job-autofill-mark') || (lbl ? lbl.getAttribute('data-job-autofill-mark') : '') || '';
          };
          return {
            bgChecked: document.getElementById('wave-bg').checked,
            privacyOptChecked: document.getElementById('wave-privacy-opt').checked,
            mktChecked: document.getElementById('wave-marketing').checked,
            bgStatus: markStatus('wave-bg'),
            privacyOptStatus: markStatus('wave-privacy-opt'),
            mktStatus: markStatus('wave-marketing')
          };
        })()`
      );
      assert.equal(state.bgChecked, false);
      assert.equal(state.privacyOptChecked, false);
      assert.equal(state.mktChecked, false);
      assert.equal(state.bgStatus, 'pending');
      assert.equal(state.privacyOptStatus, 'review');
      assert.equal(state.mktStatus, '');

      assert.ok(waveRun.popupResult.pendingRequiredItems.some((txt) => /Background Check Declaration/i.test(txt)));
      assert.ok(waveRun.popupResult.pendingReviewItems.some((txt) => /Candidate Privacy Notice/i.test(txt)));
    } finally {
      await waveRun.cleanup();
    }

    // 3. Sysdig form
    const sysdigRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/sysdig`, { waitForStoredCv: false });
    try {
      const state = await browser.cdp.evaluate(
        sysdigRun.formSession,
        `(() => {
          const markStatus = (id) => {
            const el = document.getElementById(id);
            const lbl = el && el.closest('label');
            return el.getAttribute('data-job-autofill-mark') || (lbl ? lbl.getAttribute('data-job-autofill-mark') : '') || '';
          };
          return {
            rtwChecked: document.getElementById('sysdig-rtw').checked,
            bgIdChecked: document.getElementById('sysdig-bg-id').checked,
            privacyChecked: document.getElementById('sysdig-privacy').checked,
            mktChecked: document.getElementById('sysdig-marketing').checked,
            rtwStatus: markStatus('sysdig-rtw'),
            bgIdStatus: markStatus('sysdig-bg-id'),
            privacyStatus: markStatus('sysdig-privacy'),
            mktStatus: markStatus('sysdig-marketing')
          };
        })()`
      );
      assert.equal(state.rtwChecked, false);
      assert.equal(state.bgIdChecked, false);
      assert.equal(state.privacyChecked, false);
      assert.equal(state.mktChecked, false);
      assert.equal(state.rtwStatus, 'pending');
      assert.equal(state.bgIdStatus, 'pending');
      assert.equal(state.privacyStatus, 'pending');
      assert.equal(state.mktStatus, '');

      assert.ok(sysdigRun.popupResult.pendingRequiredItems.some((txt) => /Right to Work Notice/i.test(txt)));
      assert.ok(sysdigRun.popupResult.pendingRequiredItems.some((txt) => /Background and Identity Verification/i.test(txt)));
      assert.ok(sysdigRun.popupResult.pendingRequiredItems.some((txt) => /Privacy Notice/i.test(txt)));
    } finally {
      await sysdigRun.cleanup();
    }
  });

  await t.test('Enabling autoCheckPrivacyConsent only checks pure privacy notices and never checks NDA, background, identity, or right-to-work declarations', async () => {
    await setTestProfileStorage(browser, {
      personal: {
        firstName: 'Alex',
        firstSurname: 'Garcia',
        email: 'alex.garcia@example.com'
      },
      screening: {
        authorizedToWork: 'yes',
        autoCheckPrivacyConsent: true
      }
    });

    const wovenRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/woven`, { waitForStoredCv: false });
    try {
      const state = await browser.cdp.evaluate(
        wovenRun.formSession,
        `({
          name: document.getElementById('woven-name').value,
          email: document.getElementById('woven-email').value,
          bgChecked: document.getElementById('woven-bg').checked,
          ndaChecked: document.getElementById('woven-nda').checked,
          privacyChecked: document.getElementById('woven-privacy').checked,
          mktChecked: document.getElementById('woven-marketing').checked
        })`
      );
      assert.equal(state.name, 'Alex Garcia');
      assert.equal(state.email, 'alex.garcia@example.com');
      assert.equal(state.bgChecked, false);
      assert.equal(state.ndaChecked, false);
      assert.equal(state.privacyChecked, true);
      assert.equal(state.mktChecked, false);
    } finally {
      await wovenRun.cleanup();
    }

    const waveRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/wave`, { waitForStoredCv: false });
    try {
      const state = await browser.cdp.evaluate(
        waveRun.formSession,
        `({
          bgChecked: document.getElementById('wave-bg').checked,
          privacyOptChecked: document.getElementById('wave-privacy-opt').checked,
          mktChecked: document.getElementById('wave-marketing').checked
        })`
      );
      assert.equal(state.bgChecked, false);
      assert.equal(state.privacyOptChecked, true);
      assert.equal(state.mktChecked, false);
    } finally {
      await waveRun.cleanup();
    }

    const sysdigRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/sysdig`, { waitForStoredCv: false });
    try {
      const state = await browser.cdp.evaluate(
        sysdigRun.formSession,
        `({
          rtwChecked: document.getElementById('sysdig-rtw').checked,
          bgIdChecked: document.getElementById('sysdig-bg-id').checked,
          privacyChecked: document.getElementById('sysdig-privacy').checked,
          mktChecked: document.getElementById('sysdig-marketing').checked
        })`
      );
      assert.equal(state.rtwChecked, false);
      assert.equal(state.bgIdChecked, false);
      assert.equal(state.privacyChecked, true);
      assert.equal(state.mktChecked, false);
    } finally {
      await sysdigRun.cleanup();
    }
  });
});

test('Browser regression: non-candidate name fields stay blank and referralSource prefers exact match or stays pending when ambiguous', async () => {
  const affirmHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Affirm</title></head><body>
    <form id="app">
      <label for="first_name">First Name *</label><input id="first_name" type="text" required>
      <label for="last_name">Last Name *</label><input id="last_name" type="text" required>
      <label for="pref">Preferred Name *</label><input id="pref" type="text" required>
      <label for="pron">Name Pronunciation</label><input id="pron" type="text">
    </form></body></html>`;

  const palantirHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Palantir</title></head><body>
    <form id="app">
      <ul>
        <li class="application-question"><label><div class="application-label">Full name <span class="required">*</span></div><div class="application-field"><input id="pal-name" type="text" name="name" required></div></label></li>
        <li class="application-question custom-question"><div class="application-label"><div class="text">Preferred Name | What would you like us to call you?</div></div><div class="application-field"><input id="pal-pref" type="text" name="cards[1][field0]"></div></li>
        <li class="application-question custom-question"><div class="application-label"><div class="text">Name Pronunciation | How do you pronounce your name?</div></div><div class="application-field"><input id="pal-pron" type="text" name="cards[1][field1]"></div></li>
        <li class="application-question custom-question"><div class="application-label"><div class="text">Please tell us how you heard about this opportunity.<span class="required">*</span></div></div><div class="application-field"><select id="pal-hear" name="cards[2][field0]" required><option value="">Select...</option><option value="Indeed">Indeed</option><option value="LinkedIn">LinkedIn</option><option value="Other">Other</option></select></div></li>
      </ul>
    </form></body></html>`;

  const waveRefHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Wave</title></head><body>
    <form id="app">
      <ul>
        <li class="application-question"><label><div class="application-label">Full name <span class="required">*</span></div><div class="application-field"><input id="wave-name" type="text" name="name" required></div></label></li>
        <li class="application-question custom-question"><div class="application-label"><div class="text">If you were referred by a Wave employee, please provide the name of the person who referred you here.</div></div><div class="application-field"><input id="wave-ref" type="text" name="cards[1][field0]"></div></li>
      </ul>
    </form></body></html>`;

  const cloudflareHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Cloudflare</title></head><body>
    <form id="app">
      <label for="first_name">First Name *</label><input id="first_name" type="text" required>
      <label for="last_name">Last Name *</label><input id="last_name" type="text" required>
      <label for="preferred_name">Preferred First Name</label><input id="preferred_name" type="text">
      <label for="legal_q">Legal Name (if different than above)</label><input id="legal_q" type="text">
    </form></body></html>`;

  const wealthfrontHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Wealthfront</title></head><body>
    <form id="app">
      <ul>
        <li class="application-question"><label><div class="application-label">Full name <span class="required">*</span></div><div class="application-field"><input id="wf-name" type="text" name="name" required></div></label></li>
        <li class="application-question custom-question">
          <div class="application-label"><div class="text">How did you hear about us?<span class="required">*</span></div></div>
          <div class="application-field"><ul data-qa="multiple-choice">
            <li><label><input id="wf-li-jobs" type="radio" name="cards[1][field2]" value="LinkedIn Job Postings" required><span>LinkedIn Job Postings</span></label></li>
            <li><label><input id="wf-li-ads" type="radio" name="cards[1][field2]" value="LinkedIn Advertising" required><span>LinkedIn Advertising</span></label></li>
            <li><label><input id="wf-social" type="radio" name="cards[1][field2]" value="Social Media (Facebook, Instagram, Twitter, etc.)" required><span>Social Media (Facebook, Instagram, Twitter, etc.)</span></label></li>
          </ul></div>
        </li>
      </ul>
    </form></body></html>`;

  const sysdigRefHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Sysdig</title></head><body>
    <form id="app">
      <ul>
        <li class="application-question"><label><div class="application-label">Full name <span class="required">*</span></div><div class="application-field"><input id="sd-name" type="text" name="name" required></div></label></li>
        <li class="application-question custom-question"><div class="application-label"><div class="text">How did you hear about this job?<span class="required">*</span></div></div><div class="application-field"><input id="sd-hear" type="text" name="cards[1][field0]" required></div></li>
      </ul>
    </form></body></html>`;

  const aifiLocHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>AiFi</title></head><body>
    <form id="app">
      <ul>
        <li class="application-question" data-qa="opportunity-location-question">
          <div class="application-label">Which location are you applying for?</div>
          <div class="application-field"><div class="application-dropdown">
            <select id="aifi-job-loc" name="opportunityLocationId" class="opportunity-location">
              <option value="">Select...</option>
              <option value="eu">Europe</option>
              <option value="lis">Lisbon</option>
              <option value="mad">Madrid</option>
            </select>
          </div></div>
        </li>
        <li class="application-question"><label><div class="application-label">Full name <span class="required">*</span></div><div class="application-field"><input id="aifi-name" type="text" name="name" required></div></label></li>
        <li class="application-question" data-qa="structured-contact-location-question"><label><div class="application-label">Current location</div><div class="application-field"><input id="aifi-cur-loc" type="text" name="location"></div></label></li>
      </ul>
    </form></body></html>`;

  const sysdigLocHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Sysdig Location</title></head><body>
    <form id="app">
      <ul>
        <li class="application-question" data-qa="opportunity-location-question">
          <div class="application-label">Which location are you applying for?<span class="required">*</span></div>
          <div class="application-field"><div class="application-dropdown">
            <select id="sd-job-loc" name="opportunityLocationId" class="opportunity-location" required>
              <option value="">Select...</option>
              <option value="es">Flexible, Spain</option>
              <option value="rs">Flexible - Serbia</option>
            </select>
          </div></div>
        </li>
        <li class="application-question"><label><div class="application-label">Full name <span class="required">*</span></div><div class="application-field"><input id="sd-loc-name" type="text" name="name" required></div></label></li>
        <li class="application-question" data-qa="structured-contact-location-question"><label><div class="application-label">Current location</div><div class="application-field"><input id="sd-cur-loc" type="text" name="location"></div></label></li>
      </ul>
    </form></body></html>`;

  const server = await createFixtureServer({
    '/affirm': affirmHtml,
    '/palantir': palantirHtml,
    '/wave-ref': waveRefHtml,
    '/cloudflare': cloudflareHtml,
    '/wealthfront': wealthfrontHtml,
    '/sysdig-ref': sysdigRefHtml,
    '/aifi-loc': aifiLocHtml,
    '/sysdig-loc': sysdigLocHtml
  });
  const browser = await launchExtensionBrowser();

  try {
    await setTestProfileStorage(browser, {
      personal: {
        firstName: 'Alex',
        firstSurname: 'García',
        secondSurname: 'López',
        useBothSurnamesInSingleField: true,
        email: 'alex.garcia@example.com'
      },
      location: {
        city: 'Madrid',
        countryEn: 'Spain',
        countryEs: 'España',
        countryIso: 'ES'
      },
      screening: {
        referralSource: 'LinkedIn'
      }
    });

    const affirmRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/affirm`, { waitForStoredCv: false });
    try {
      const s = await browser.cdp.evaluate(
        affirmRun.formSession,
        `({
          first: document.getElementById('first_name').value,
          last: document.getElementById('last_name').value,
          pref: document.getElementById('pref').value,
          pron: document.getElementById('pron').value
        })`
      );
      assert.equal(s.first, 'Alex');
      assert.equal(s.last, 'García López');
      assert.equal(s.pref, 'Alex');
      assert.equal(s.pron, '');
    } finally {
      await affirmRun.cleanup();
    }

    const palantirRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/palantir`, { waitForStoredCv: false });
    try {
      const s = await browser.cdp.evaluate(
        palantirRun.formSession,
        `({
          name: document.getElementById('pal-name').value,
          pref: document.getElementById('pal-pref').value,
          pron: document.getElementById('pal-pron').value,
          hear: document.getElementById('pal-hear').value
        })`
      );
      assert.equal(s.name, 'Alex García López');
      assert.equal(s.pref, 'Alex');
      assert.equal(s.pron, '');
      assert.equal(s.hear, 'LinkedIn');
    } finally {
      await palantirRun.cleanup();
    }

    const waveRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/wave-ref`, { waitForStoredCv: false });
    try {
      const s = await browser.cdp.evaluate(
        waveRun.formSession,
        `({
          name: document.getElementById('wave-name').value,
          ref: document.getElementById('wave-ref').value
        })`
      );
      assert.equal(s.name, 'Alex García López');
      assert.equal(s.ref, '');
    } finally {
      await waveRun.cleanup();
    }

    const cfRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/cloudflare`, { waitForStoredCv: false });
    try {
      const s = await browser.cdp.evaluate(
        cfRun.formSession,
        `({
          first: document.getElementById('first_name').value,
          last: document.getElementById('last_name').value,
          pref: document.getElementById('preferred_name').value,
          legal: document.getElementById('legal_q').value
        })`
      );
      assert.equal(s.first, 'Alex');
      assert.equal(s.last, 'García López');
      assert.equal(s.pref, 'Alex');
      assert.equal(s.legal, '');
    } finally {
      await cfRun.cleanup();
    }

    const wfRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/wealthfront`, { waitForStoredCv: false });
    try {
      const s = await browser.cdp.evaluate(
        wfRun.formSession,
        `({
          name: document.getElementById('wf-name').value,
          jobsChecked: document.getElementById('wf-li-jobs').checked,
          adsChecked: document.getElementById('wf-li-ads').checked,
          socialChecked: document.getElementById('wf-social').checked
        })`
      );
      assert.equal(s.name, 'Alex García López');
      assert.equal(s.jobsChecked, false);
      assert.equal(s.adsChecked, false);
      assert.equal(s.socialChecked, false);
      assert.ok(wfRun.popupResult.pendingRequiredItems.some((txt) => /How did you hear about us/i.test(txt)));
    } finally {
      await wfRun.cleanup();
    }

    const sdRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/sysdig-ref`, { waitForStoredCv: false });
    try {
      const s = await browser.cdp.evaluate(
        sdRun.formSession,
        `({
          name: document.getElementById('sd-name').value,
          hear: document.getElementById('sd-hear').value
        })`
      );
      assert.equal(s.name, 'Alex García López');
      assert.equal(s.hear, 'LinkedIn');
    } finally {
      await sdRun.cleanup();
    }

    const aifiRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/aifi-loc`, { waitForStoredCv: false });
    try {
      const s = await browser.cdp.evaluate(
        aifiRun.formSession,
        `({
          jobLoc: document.getElementById('aifi-job-loc').value,
          jobLocMark: document.getElementById('aifi-job-loc').getAttribute('data-job-autofill-mark') || '',
          name: document.getElementById('aifi-name').value,
          curLoc: document.getElementById('aifi-cur-loc').value
        })`
      );
      assert.equal(s.jobLoc, '');
      assert.equal(s.jobLocMark, '');
      assert.equal(s.name, 'Alex García López');
      assert.equal(s.curLoc, 'Madrid, Spain');
    } finally {
      await aifiRun.cleanup();
    }

    const sdLocRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/sysdig-loc`, { waitForStoredCv: false });
    try {
      const s = await browser.cdp.evaluate(
        sdLocRun.formSession,
        `({
          jobLoc: document.getElementById('sd-job-loc').value,
          jobLocMark: document.getElementById('sd-job-loc').getAttribute('data-job-autofill-mark') || '',
          name: document.getElementById('sd-loc-name').value,
          curLoc: document.getElementById('sd-cur-loc').value
        })`
      );
      assert.equal(s.jobLoc, '');
      assert.equal(s.jobLocMark, 'pending');
      assert.equal(s.name, 'Alex García López');
      assert.equal(s.curLoc, 'Madrid, Spain');
      assert.ok(sdLocRun.popupResult.pendingRequiredItems.some((txt) => /Which location are you applying for/i.test(txt)));
    } finally {
      await sdLocRun.cleanup();
    }
  } finally {
    await browser.close();
    await server.close();
  }
});

const LEVER_DEMOGRAPHIC_EN_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Lever Demographic Regression (EN)</title></head>
<body>
  <form id="application-form">
    <ul>
      <li class="application-question"><label><div class="application-label">Full name *</div><input id="demo-name" type="text" name="name" required></label></li>
      <li class="application-question"><label><div class="application-label">Email *</div><input id="demo-email" type="email" name="email" required></label></li>
      <li class="application-question"><label><div class="application-label">Gender</div>
        <select id="demo-gender" name="eeo[gender]">
          <option value="">Select ...</option>
          <option value="male">Male</option>
          <option value="female">Female</option>
          <option value="decline">Decline to self-identify</option>
        </select>
      </label></li>
      <li class="application-question"><label><div class="application-label">Race</div>
        <select id="demo-race" name="eeo[race]">
          <option value="">Select ...</option>
          <option value="white">White (Not Hispanic or Latino)</option>
          <option value="decline">Decline to self-identify</option>
        </select>
      </label></li>
      <li class="application-question"><label><div class="application-label">Veteran status</div>
        <select id="demo-veteran" name="eeo[veteran]">
          <option value="">Select ...</option>
          <option value="not_veteran">I am not a veteran</option>
          <option value="decline">Decline to self-identify</option>
        </select>
      </label></li>
      <li class="application-question"><label><div class="application-label">Disability Status</div>
        <select id="demo-disability" name="eeo[disability]">
          <option value="">Select ...</option>
          <option value="no">No, I do not have a disability</option>
          <option value="decline">I do not want to answer</option>
        </select>
      </label></li>
      <li class="application-question"><label><div class="application-label">Pronouns</div>
        <select id="demo-pronouns" name="cards[0][field0]">
          <option value="">Select ...</option>
          <option value="he">He/Him</option>
          <option value="decline">I prefer not to disclose</option>
        </select>
      </label></li>
      <li class="application-question"><label><div class="application-label">Do you identify as a member of the LGBTQ+ community? (Lesbian, Gay, Bisexual, Transgender, Queer)</div>
        <select id="demo-lgbtq" name="cards[1][field0]">
          <option value="">Select ...</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
          <option value="decline">I do not wish to answer</option>
        </select>
      </label></li>
      <li class="application-question"><label><div class="application-label">Gender (No Decline Option)</div>
        <select id="demo-gender-strict" name="cards[2][field0]">
          <option value="">Select ...</option>
          <option value="male">Male</option>
          <option value="female">Female</option>
          <option value="nb">Non-binary</option>
        </select>
      </label></li>
    </ul>
  </form>
</body>
</html>`;

const LEVER_DEMOGRAPHIC_ES_HTML = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><title>Solicitud - Regresion Demografica (ES)</title></head>
<body>
  <form id="application-form">
    <ul>
      <li class="application-question"><label><div class="application-label">Nombre completo *</div><input id="es-name" type="text" name="name" required></label></li>
      <li class="application-question"><label><div class="application-label">Correo electronico *</div><input id="es-email" type="email" name="email" required></label></li>
      <li class="application-question"><label><div class="application-label">Genero</div>
        <select id="es-gender" name="gender">
          <option value="">Selecciona...</option>
          <option value="m">Hombre</option>
          <option value="f">Mujer</option>
          <option value="d">Prefiero no responder</option>
        </select>
      </label></li>
      <li class="application-question"><label><div class="application-label">Raza / Etnia</div>
        <select id="es-race" name="ethnicity">
          <option value="">Selecciona...</option>
          <option value="w">Blanco</option>
          <option value="d">Prefiero no contestar</option>
        </select>
      </label></li>
      <li class="application-question"><label><div class="application-label">Perteneces a la comunidad LGBTQ+?</div>
        <select id="es-lgbtq" name="lgbtq">
          <option value="">Selecciona...</option>
          <option value="si">Si</option>
          <option value="no">No</option>
          <option value="d">Prefiero no responder</option>
        </select>
      </label></li>
    </ul>
  </form>
</body>
</html>`;

test('Browser regression: minimal new profile leaves demographic/LGBTQ questions untouched and explicit prefer_not_to_say applies per category', async (t) => {
  const server = await createFixtureServer({
    '/demo-en': LEVER_DEMOGRAPHIC_EN_HTML,
    '/demo-es': LEVER_DEMOGRAPHIC_ES_HTML
  });
  const browser = await launchExtensionBrowser();

  t.after(async () => {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  });

  // 1. Create a brand-new minimal profile through Options UI with ONLY name, surname, and email
  await setTestProfileStorage(browser, null);
  const optTab = await openFormTab(browser, `chrome-extension://${browser.extId}/src/options/options.html`);
  try {
    await waitUntil(async () => {
      return await browser.cdp.evaluate(
        optTab.formSession,
        `Boolean(document.getElementById('firstName') && document.getElementById('useBothSurnamesInSingleField')?.checked)`
      );
    });
    const savedValues = await browser.cdp.evaluate(
      optTab.formSession,
      `(() => {
        document.getElementById('firstName').value = 'Alex';
        document.getElementById('firstSurname').value = 'Garcia';
        document.getElementById('email').value = 'alex.garcia@example.com';
        document.querySelector('#profileForm button[type="submit"]').click();
        return {
          pronouns: document.getElementById('pronouns').value,
          gender: document.getElementById('gender').value,
          veteranStatus: document.getElementById('veteranStatus').value,
          disabilityStatus: document.getElementById('disabilityStatus').value,
          ethnicity: document.getElementById('ethnicity').value
        };
      })()`
    );
    assert.deepEqual(savedValues, {
      pronouns: '',
      gender: '',
      veteranStatus: '',
      disabilityStatus: '',
      ethnicity: ''
    });
    await waitUntil(async () => {
      return await browser.cdp.evaluate(
        optTab.formSession,
        `/Perfil guardado/i.test(document.getElementById('saveStatus')?.textContent || '')`
      );
    });
  } finally {
    await optTab.close();
  }

  // 2. With minimal profile, none of the demographic or LGBTQ answers change on EN or ES forms
  const enMinimal = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/demo-en`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      enMinimal.formSession,
      `({
        name: document.getElementById('demo-name').value,
        email: document.getElementById('demo-email').value,
        gender: document.getElementById('demo-gender').value,
        race: document.getElementById('demo-race').value,
        veteran: document.getElementById('demo-veteran').value,
        disability: document.getElementById('demo-disability').value,
        pronouns: document.getElementById('demo-pronouns').value,
        lgbtq: document.getElementById('demo-lgbtq').value,
        genderStrict: document.getElementById('demo-gender-strict').value
      })`
    );
    assert.equal(s.name, 'Alex Garcia');
    assert.equal(s.email, 'alex.garcia@example.com');
    assert.equal(s.gender, '');
    assert.equal(s.race, '');
    assert.equal(s.veteran, '');
    assert.equal(s.disability, '');
    assert.equal(s.pronouns, '');
    assert.equal(s.lgbtq, '');
    assert.equal(s.genderStrict, '');
  } finally {
    await enMinimal.cleanup();
  }

  const esMinimal = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/demo-es`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      esMinimal.formSession,
      `({
        name: document.getElementById('es-name').value,
        email: document.getElementById('es-email').value,
        gender: document.getElementById('es-gender').value,
        race: document.getElementById('es-race').value,
        lgbtq: document.getElementById('es-lgbtq').value
      })`
    );
    assert.equal(s.name, 'Alex Garcia');
    assert.equal(s.email, 'alex.garcia@example.com');
    assert.equal(s.gender, '');
    assert.equal(s.race, '');
    assert.equal(s.lgbtq, '');
  } finally {
    await esMinimal.cleanup();
  }

  // 3. Explicit prefer_not_to_say saved ONLY for gender and ethnicity applies ONLY to those categories where equivalent option exists
  await setTestProfileStorage(browser, {
    personal: {
      firstName: 'Alex',
      firstSurname: 'Garcia',
      email: 'alex.garcia@example.com'
    },
    screening: {
      gender: 'prefer_not_to_say',
      ethnicity: 'prefer_not_to_say'
    }
  });

  const enDecline = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/demo-en`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      enDecline.formSession,
      `({
        gender: document.getElementById('demo-gender').value,
        race: document.getElementById('demo-race').value,
        veteran: document.getElementById('demo-veteran').value,
        disability: document.getElementById('demo-disability').value,
        pronouns: document.getElementById('demo-pronouns').value,
        lgbtq: document.getElementById('demo-lgbtq').value,
        genderStrict: document.getElementById('demo-gender-strict').value
      })`
    );
    assert.equal(s.gender, 'decline');
    assert.equal(s.race, 'decline');
    assert.equal(s.veteran, '');
    assert.equal(s.disability, '');
    assert.equal(s.pronouns, '');
    assert.equal(s.lgbtq, '');
    assert.equal(s.genderStrict, '');
  } finally {
    await enDecline.cleanup();
  }

  const esDecline = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/demo-es`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      esDecline.formSession,
      `({
        gender: document.getElementById('es-gender').value,
        race: document.getElementById('es-race').value,
        lgbtq: document.getElementById('es-lgbtq').value
      })`
    );
    assert.equal(s.gender, 'd');
    assert.equal(s.race, 'd');
    assert.equal(s.lgbtq, '');
  } finally {
    await esDecline.cleanup();
  }
});

const WAVE_CANADA_WORK_AUTH_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Wave Canada (Local Copy)</title></head>
<body>
  <form id="application-form">
    <ul>
      <li class="application-question"><label><div class="application-label">Full name *</div><input id="wave-ca-name" type="text" name="name" required></label></li>
      <li class="application-question custom-question">
        <div class="application-label">Are you legally authorized to work in Canada without restrictions? <span class="required">*</span></div>
        <div class="application-field">
          <select id="wave-ca-auth" name="cards[wave][field0]" required>
            <option value="">Select ...</option>
            <option value="yes_pr">Yes (PR, open work permit, etc.)</option>
            <option value="no">No</option>
          </select>
        </div>
      </li>
    </ul>
  </form>
</body>
</html>`;

const INCLUDED_HEALTH_US_WORK_AUTH_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Included Health US (Local Copy)</title></head>
<body>
  <form id="application-form">
    <ul>
      <li class="application-question"><label><div class="application-label">Full name *</div><input id="ih-name" type="text" name="name" required></label></li>
      <li class="application-question custom-question">
        <div class="application-label">Are you legally authorized to work in the United States? <span class="required">*</span></div>
        <div class="application-field">
          <label><input id="ih-auth-yes" type="radio" name="cards[ih][field0]" value="Yes" required> Yes</label>
          <label><input id="ih-auth-no" type="radio" name="cards[ih][field0]" value="No" required> No</label>
        </div>
      </li>
      <li class="application-question custom-question">
        <div class="application-label">Will you now or in the future require sponsorship for employment visa status? <span class="required">*</span></div>
        <div class="application-field">
          <label><input id="ih-spon-yes" type="radio" name="cards[ih][field1]" value="Yes" required> Yes</label>
          <label><input id="ih-spon-no" type="radio" name="cards[ih][field1]" value="No" required> No</label>
        </div>
      </li>
    </ul>
  </form>
</body>
</html>`;

const WEALTHFRONT_H1B_SPONSORSHIP_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Wealthfront US (Local Copy)</title></head>
<body>
  <form id="application-form">
    <ul>
      <li class="application-question"><label><div class="application-label">Full name *</div><input id="wf-us-name" type="text" name="name" required></label></li>
      <li class="application-question custom-question">
        <div class="application-label">Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)? <span class="required">*</span></div>
        <div class="application-field">
          <label><input id="wf-spon-yes" type="radio" name="cards[wf][field0]" value="Yes" required> Yes</label>
          <label><input id="wf-spon-no" type="radio" name="cards[wf][field0]" value="No" required> No</label>
        </div>
      </li>
    </ul>
  </form>
</body>
</html>`;

const ES_RESIDENCE_NO_INFERENCE_HTML = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><title>Solicitud - Permiso de trabajo ES</title></head>
<body>
  <form id="application-form">
    <ul>
      <li class="application-question"><label><div class="application-label">Nombre completo *</div><input id="es-auth-name" type="text" name="name" required></label></li>
      <li class="application-question">
        <label><div class="application-label">¿Tienes permiso de trabajo en España? *</div>
          <select id="es-auth-spain" name="auth_es" required>
            <option value="">Selecciona...</option>
            <option value="si">Sí</option>
            <option value="no">No</option>
          </select>
        </label>
      </li>
    </ul>
  </form>
</body>
</html>`;

const GENERIC_SPONSORSHIP_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Generic Sponsorship</title></head>
<body>
  <form id="application-form">
    <ul>
      <li class="application-question"><label><div class="application-label">Full name *</div><input id="gen-name" type="text" name="name" required></label></li>
      <li class="application-question">
        <label><div class="application-label">Will you require us to sponsor you for employment? *</div>
          <select id="gen-spon" name="spon" required>
            <option value="">Select...</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </label>
      </li>
    </ul>
  </form>
</body>
</html>`;

test('Browser regression: generic work auth and sponsorship are not applied to unconfirmed countries or H-1B/PR conditions', async (t) => {
  const server = await createFixtureServer({
    '/wave-ca': WAVE_CANADA_WORK_AUTH_HTML,
    '/ih-us': INCLUDED_HEALTH_US_WORK_AUTH_HTML,
    '/wf-h1b': WEALTHFRONT_H1B_SPONSORSHIP_HTML,
    '/es-spain': ES_RESIDENCE_NO_INFERENCE_HTML,
    '/generic-spon': GENERIC_SPONSORSHIP_HTML
  });
  const browser = await launchExtensionBrowser();

  t.after(async () => {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  });

  await setTestProfileStorage(browser, {
    personal: {
      firstName: 'Alex',
      firstSurname: 'Garcia',
      email: 'alex.garcia@example.com'
    },
    location: {
      countryEn: 'Spain',
      countryEs: 'España',
      countryIso: 'ES',
      nationalityEn: 'Spanish',
      nationalityEs: 'Española'
    },
    screening: {
      authorizedToWork: 'yes',
      requireSponsorship: 'no'
    }
  });

  // 1. Wave (Canada)
  const waveRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/wave-ca`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      waveRun.formSession,
      `({
        name: document.getElementById('wave-ca-name').value,
        auth: document.getElementById('wave-ca-auth').value,
        mark: document.getElementById('wave-ca-auth').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.equal(s.name, 'Alex Garcia');
    assert.equal(s.auth, '');
    assert.equal(s.mark, 'pending');
    assert.ok(waveRun.popupResult.pendingRequiredItems.some((txt) => /Canada/i.test(txt)));
  } finally {
    await waveRun.cleanup();
  }

  // 2. Included Health (US auth + paired sponsorship)
  const ihRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/ih-us`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      ihRun.formSession,
      `({
        name: document.getElementById('ih-name').value,
        authYes: document.getElementById('ih-auth-yes').checked,
        authNo: document.getElementById('ih-auth-no').checked,
        sponYes: document.getElementById('ih-spon-yes').checked,
        sponNo: document.getElementById('ih-spon-no').checked
      })`
    );
    assert.equal(s.name, 'Alex Garcia');
    assert.equal(s.authYes, false);
    assert.equal(s.authNo, false);
    assert.equal(s.sponYes, false);
    assert.equal(s.sponNo, false);
    assert.ok(ihRun.popupResult.pendingRequiredItems.some((txt) => /United States/i.test(txt)));
    assert.ok(ihRun.popupResult.pendingRequiredItems.some((txt) => /sponsorship/i.test(txt)));
  } finally {
    await ihRun.cleanup();
  }

  // 3. Wealthfront (H-1B sponsorship)
  const wfRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/wf-h1b`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      wfRun.formSession,
      `({
        name: document.getElementById('wf-us-name').value,
        sponYes: document.getElementById('wf-spon-yes').checked,
        sponNo: document.getElementById('wf-spon-no').checked
      })`
    );
    assert.equal(s.name, 'Alex Garcia');
    assert.equal(s.sponYes, false);
    assert.equal(s.sponNo, false);
    assert.ok(wfRun.popupResult.pendingRequiredItems.some((txt) => /H-1B/i.test(txt)));
  } finally {
    await wfRun.cleanup();
  }

  // 4. Spain-specific question stays unanswered (no inference from residence/nationality)
  const esRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/es-spain`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      esRun.formSession,
      `({
        name: document.getElementById('es-auth-name').value,
        auth: document.getElementById('es-auth-spain').value,
        mark: document.getElementById('es-auth-spain').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.equal(s.name, 'Alex Garcia');
    assert.equal(s.auth, '');
    assert.equal(s.mark, 'pending');
  } finally {
    await esRun.cleanup();
  }

  // 5. Generic country-neutral question ("require us to sponsor you") still fills "no"
  const genRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/generic-spon`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      genRun.formSession,
      `({
        name: document.getElementById('gen-name').value,
        spon: document.getElementById('gen-spon').value
      })`
    );
    assert.equal(s.name, 'Alex Garcia');
    assert.equal(s.spon, 'no');
  } finally {
    await genRun.cleanup();
  }
});

const GRAFANA_COMPOUND_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Grafana Labs (Local Copy)</title></head>
<body>
  <form id="application-form">
    <div class="field"><label for="gf-first">First Name *</label><input id="gf-first" name="first_name" type="text" required></div>
    <div class="field"><label for="gf-last">Last Name *</label><input id="gf-last" name="last_name" type="text" required></div>
    <div class="field"><label for="gf-email">Email *</label><input id="gf-email" name="email" type="email" required></div>
    <div class="field">
      <label for="gf-country-tz">What country and time zone are you based in? *</label>
      <input id="gf-country-tz" name="question_20963385004" type="text" required>
    </div>
    <div class="field">
      <label for="gf-simple-country">Country *</label>
      <input id="gf-simple-country" name="country" type="text" required>
    </div>
  </form>
</body>
</html>`;

const AFFIRM_CONDITIONAL_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Apply - Affirm (Local Copy)</title></head>
<body>
  <form id="application-form">
    <div class="field"><label for="af-first">First Name *</label><input id="af-first" name="first_name" type="text" required></div>
    <div class="field"><label for="af-last">Last Name *</label><input id="af-last" name="last_name" type="text" required></div>
    <div class="field"><label for="af-email">Email *</label><input id="af-email" name="email" type="email" required></div>
    <div class="field">
      <label for="af-res-country">This role does require someone to work remotely from Spain. What is your current country of residence? *</label>
      <input id="af-res-country" name="question_33252095003" type="text" required>
    </div>
    <div class="field">
      <label for="af-eu-citizen">Are you an EU citizen (a citizen of European Union Member State)? *</label>
      <select id="af-eu-citizen" name="question_33252097003" required>
        <option value="">Select...</option>
        <option value="1">Yes</option>
        <option value="0">No</option>
      </select>
    </div>
    <div class="field">
      <label for="af-cond-citizenship">If you are not an EU citizen, what is your citizenship? (put n/a if you are a EU citizen) *</label>
      <input id="af-cond-citizenship" name="question_33252098003" type="text" required>
    </div>
    <div class="field">
      <label for="af-simple-nationality">Nationality *</label>
      <input id="af-simple-nationality" name="nationality" type="text" required>
    </div>
  </form>
</body>
</html>`;

const ES_SIMPLE_VS_COMPOUND_HTML = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><title>Solicitud - Campos compuestos y simples (ES)</title></head>
<body>
  <form id="application-form">
    <div class="field"><label for="es-c-name">Nombre completo *</label><input id="es-c-name" name="name" type="text" required></div>
    <div class="field"><label for="es-c-tz">¿En qué país y zona horaria te encuentras? *</label><input id="es-c-tz" name="country_tz" type="text" required></div>
    <div class="field"><label for="es-c-cond">Si no eres ciudadano de la UE, ¿cuál es tu nacionalidad? (indica N/A si eres ciudadano de la UE) *</label><input id="es-c-cond" name="cond_nat" type="text" required></div>
    <div class="field"><label for="es-c-country">País de residencia *</label><input id="es-c-country" name="country_es" type="text" required></div>
    <div class="field"><label for="es-c-nat">Nacionalidad *</label><input id="es-c-nat" name="nationality_es" type="text" required></div>
  </form>
</body>
</html>`;

test('Browser regression: compound country+timezone and conditional EU citizenship leave pending without marking filled while simple country/nationality still fill (EN/ES)', async (t) => {
  const server = await createFixtureServer({
    '/grafana-tz': GRAFANA_COMPOUND_HTML,
    '/affirm-eu': AFFIRM_CONDITIONAL_HTML,
    '/es-compound': ES_SIMPLE_VS_COMPOUND_HTML
  });
  const browser = await launchExtensionBrowser();

  t.after(async () => {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  });

  await setTestProfileStorage(browser, {
    personal: {
      firstName: 'Alex',
      firstSurname: 'Garcia',
      email: 'alex.garcia@example.com'
    },
    location: {
      countryEn: 'Spain',
      countryEs: 'España',
      countryIso: 'ES',
      nationalityEn: 'Spanish',
      nationalityEs: 'Española'
    }
  });

  // 1. Grafana Labs: compound "What country and time zone are you based in?" stays empty/pending, simple Country fills "Spain"
  const gfRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/grafana-tz`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      gfRun.formSession,
      `({
        first: document.getElementById('gf-first').value,
        countryTz: document.getElementById('gf-country-tz').value,
        countryTzMark: document.getElementById('gf-country-tz').getAttribute('data-job-autofill-mark') || '',
        simpleCountry: document.getElementById('gf-simple-country').value,
        simpleCountryMark: document.getElementById('gf-simple-country').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.equal(s.first, 'Alex');
    assert.equal(s.countryTz, '');
    assert.equal(s.countryTzMark, 'pending');
    assert.equal(s.simpleCountry, 'Spain');
    assert.equal(s.simpleCountryMark, 'filled');
    assert.ok(gfRun.popupResult.pendingRequiredItems.some((txt) => /country and time zone/i.test(txt)));
  } finally {
    await gfRun.cleanup();
  }

  // 2. Affirm: conditional EU citizenship stays empty/pending, EU citizen stays pending, simple country/nationality fill
  const afRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/affirm-eu`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      afRun.formSession,
      `({
        resCountry: document.getElementById('af-res-country').value,
        resCountryMark: document.getElementById('af-res-country').getAttribute('data-job-autofill-mark') || '',
        euCitizen: document.getElementById('af-eu-citizen').value,
        euCitizenMark: document.getElementById('af-eu-citizen').getAttribute('data-job-autofill-mark') || '',
        condCit: document.getElementById('af-cond-citizenship').value,
        condCitMark: document.getElementById('af-cond-citizenship').getAttribute('data-job-autofill-mark') || '',
        simpleNat: document.getElementById('af-simple-nationality').value,
        simpleNatMark: document.getElementById('af-simple-nationality').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.equal(s.resCountry, 'Spain');
    assert.equal(s.resCountryMark, 'filled');
    assert.equal(s.euCitizen, '');
    assert.equal(s.euCitizenMark, 'pending');
    assert.equal(s.condCit, '');
    assert.equal(s.condCitMark, 'pending');
    assert.equal(s.simpleNat, 'Spanish');
    assert.equal(s.simpleNatMark, 'filled');
    assert.ok(afRun.popupResult.pendingRequiredItems.some((txt) => /not an EU citizen/i.test(txt)));
  } finally {
    await afRun.cleanup();
  }

  // 3. Spanish equivalents: compound & conditional stay pending while País de residencia & Nacionalidad fill
  const esRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/es-compound`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      esRun.formSession,
      `({
        name: document.getElementById('es-c-name').value,
        tz: document.getElementById('es-c-tz').value,
        tzMark: document.getElementById('es-c-tz').getAttribute('data-job-autofill-mark') || '',
        cond: document.getElementById('es-c-cond').value,
        condMark: document.getElementById('es-c-cond').getAttribute('data-job-autofill-mark') || '',
        country: document.getElementById('es-c-country').value,
        countryMark: document.getElementById('es-c-country').getAttribute('data-job-autofill-mark') || '',
        nat: document.getElementById('es-c-nat').value,
        natMark: document.getElementById('es-c-nat').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.equal(s.name, 'Alex Garcia');
    assert.equal(s.tz, '');
    assert.equal(s.tzMark, 'pending');
    assert.equal(s.cond, '');
    assert.equal(s.condMark, 'pending');
    assert.equal(s.country, 'España');
    assert.equal(s.countryMark, 'filled');
    assert.equal(s.nat, 'Española');
    assert.equal(s.natMark, 'filled');
  } finally {
    await esRun.cleanup();
  }
});

test('Browser regression: HiBob Resume > Add file / Uppy modal detection (without Other documents collision) and CSS .label.required radiogroup in pendingRequired (EN/ES)', async (t) => {
  const buildHibobHtml = ({ lang, modalMode }) => {
    const isEs = lang === 'es';
    const L = isEs
      ? {
          first: 'Nombre',
          last: 'Apellidos',
          email: 'Correo electrónico',
          phone: 'Teléfono',
          date: 'Fecha de incorporación',
          resume: 'Currículum',
          resumeSub: 'Sube tu currículum',
          otherDocs: 'Otros documentos',
          addFile: 'Añadir archivo',
          question: '¿Eres ciudadano de la UE o tienes permiso de trabajo para trabajar en Portugal?',
          yes: 'Sí',
          no: 'No',
          consent: 'Al marcar esta casilla, acepto el tratamiento de mis datos personales según las políticas de privacidad anteriores.'
        }
      : {
          first: 'First name',
          last: 'Last name',
          email: 'Email',
          phone: 'Phone',
          date: 'Date available',
          resume: 'Resume',
          resumeSub: 'Upload your resume',
          otherDocs: 'Other documents',
          addFile: 'Add file',
          question: 'Are you an EU citizen or have a work permit to work in Portugal?',
          yes: 'Yes',
          no: 'No',
          consent: 'By checking this box, I agree to the handling of my personal data as detailed in the privacy policies outlined above.'
        };

    const initialDialogHtml = modalMode === 'preopened'
      ? `<div class="cdk-overlay-container">
          <div role="dialog" class="bmu-dialog">
            <div class="uppy-Root">
              <div class="uppy-Dashboard">
                <div class="uppy-Dashboard-AddFiles">
                  <input id="uppy-files" class="uppy-Dashboard-input" hidden aria-hidden="true" tabindex="-1" type="file" name="files[]" accept=".doc,.dot,.pdf,.docx,.jpeg,.jpg,.png,.gif">
                  <input id="uppy-camera" class="uppy-Dashboard-input" hidden aria-hidden="true" tabindex="-1" type="file" name="camera-photo" accept="image/*">
                  <div>Drop files here, browse files</div>
                </div>
              </div>
            </div>
          </div>
        </div>`
      : '';

    const scriptHtml = modalMode === 'dynamic'
      ? `<script>
          window.__clickedButtons = [];
          document.getElementById('btn-resume-add').addEventListener('click', () => {
            window.__clickedButtons.push('resume');
            const overlay = document.createElement('div');
            overlay.className = 'cdk-overlay-container';
            overlay.innerHTML = \`
              <div role="dialog" class="bmu-dialog">
                <div class="uppy-Root">
                  <div class="uppy-Dashboard">
                    <div class="uppy-Dashboard-AddFiles">
                      <input id="uppy-files" class="uppy-Dashboard-input" hidden aria-hidden="true" tabindex="-1" type="file" name="files[]" accept=".doc,.dot,.pdf,.docx,.jpeg,.jpg,.png,.gif">
                      <input id="uppy-camera" class="uppy-Dashboard-input" hidden aria-hidden="true" tabindex="-1" type="file" name="camera-photo" accept="image/*">
                      <div>Drop files here, browse files</div>
                    </div>
                  </div>
                </div>
              </div>\`;
            document.body.appendChild(overlay);
          });
          document.getElementById('btn-other-add').addEventListener('click', () => {
            window.__clickedButtons.push('other');
          });
        </script>`
      : `<script>
          window.__clickedButtons = [];
          document.getElementById('btn-resume-add').addEventListener('click', () => {
            window.__clickedButtons.push('resume');
          });
          document.getElementById('btn-other-add').addEventListener('click', () => {
            window.__clickedButtons.push('other');
          });
        </script>`;

    return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <title>HiBob Careers Fixture (${lang} - ${modalMode})</title>
  <style>
    .label.required::after { content: " *"; color: #e52c51; }
    .brd-input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  </style>
</head>
<body>
  <main>
    <div class="form-element /candidate/firstName">
      <label for="/candidate/firstName">${L.first}</label>
      <input type="text" required id="/candidate/firstName" name="/candidate/firstName">
    </div>
    <div class="form-element /candidate/lastName">
      <label for="/candidate/lastName">${L.last}</label>
      <input type="text" required id="/candidate/lastName" name="/candidate/lastName">
    </div>
    <div class="form-element /candidate/email">
      <label for="/candidate/email">${L.email}</label>
      <input type="text" required id="/candidate/email" name="/candidate/email">
    </div>
    <div class="form-element /candidate/phone">
      <label for="/candidate/phone">${L.phone}</label>
      <input type="text" id="/candidate/phone" name="/candidate/phone">
    </div>
    <div class="form-element /application/dateAvailable">
      <b-datepicker class="required has-label" required>
        <label for="/application/dateAvailable">${L.date}</label>
        <input type="text" required id="/application/dateAvailable" name="/application/dateAvailable" placeholder="mm/dd/yyyy">
      </b-datepicker>
    </div>
    <div id="resume-element" class="form-element /document/72217904">
      <careers-ui-upload-document-control>
        <div class="mrg-b-16 label">${L.resume}</div>
        <div class="clr-grey-600 mrg-b-16">${L.resumeSub}</div>
        <b-button><button id="btn-resume-add" type="button" class="secondary medium">${L.addFile}</button></b-button>
      </careers-ui-upload-document-control>
    </div>
    <div id="other-element" class="form-element /document/72217905">
      <careers-ui-upload-document-control>
        <div class="mrg-b-16 label">${L.otherDocs}</div>
        <b-button><button id="btn-other-add" type="button" class="secondary medium">${L.addFile}</button></b-button>
      </careers-ui-upload-document-control>
    </div>
    <div class="form-element /question/72217910">
      <careers-ui-yes-no-question-control>
        <div class="mrg-b-16 label required">${L.question}</div>
        <b-radio-button>
          <div role="radiogroup" id="bfe-xj6h-13">
            <div>
              <input type="radio" class="brd-input" value="72217908" id="bfe-xj6h-13-72217908" name="bfe-xj6h-13">
              <label for="bfe-xj6h-13-72217908"><span>${L.yes}</span></label>
            </div>
            <div>
              <input type="radio" class="brd-input" value="72217909" id="bfe-xj6h-13-72217909" name="bfe-xj6h-13">
              <label for="bfe-xj6h-13-72217909"><span>${L.no}</span></label>
            </div>
          </div>
        </b-radio-button>
      </careers-ui-yes-no-question-control>
    </div>
    <div class="form-element initialConsent">
      <b-checkbox data-testid="initial-consent-checkbox">
        <input type="checkbox" id="initialConsent" name="initialConsent">
        <label for="initialConsent">${L.consent}</label>
      </b-checkbox>
    </div>
  </main>
  ${initialDialogHtml}
  ${scriptHtml}
</body>
</html>`;
  };

  const server = await createFixtureServer({
    '/hibob-en-dynamic': buildHibobHtml({ lang: 'en', modalMode: 'dynamic' }),
    '/hibob-en-preopened': buildHibobHtml({ lang: 'en', modalMode: 'preopened' }),
    '/hibob-en-manual': buildHibobHtml({ lang: 'en', modalMode: 'manual' }),
    '/hibob-es-manual': buildHibobHtml({ lang: 'es', modalMode: 'manual' })
  });

  const browser = await launchExtensionBrowser();
  t.after(async () => {
    await browser.close();
    await server.close();
  });
  await seedStorage(browser);

  // 1. Dynamic modal: clicks ONLY Resume > Add file, opens Uppy modal, attaches PDF to files[] (ignoring camera-photo & Other documents)
  const dynRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/hibob-en-dynamic`);
  try {
    const s = await browser.cdp.evaluate(
      dynRun.formSession,
      `({
        first: document.getElementById('/candidate/firstName').value,
        last: document.getElementById('/candidate/lastName').value,
        email: document.getElementById('/candidate/email').value,
        phone: document.getElementById('/candidate/phone').value,
        date: document.getElementById('/application/dateAvailable').value,
        yes: document.getElementById('bfe-xj6h-13-72217908').checked,
        no: document.getElementById('bfe-xj6h-13-72217909').checked,
        rgMark: document.getElementById('bfe-xj6h-13').getAttribute('data-job-autofill-mark') || '',
        consent: document.getElementById('initialConsent').checked,
        clicked: window.__clickedButtons,
        uppyFiles: document.getElementById('uppy-files') ? Array.from(document.getElementById('uppy-files').files).map(f => f.name) : [],
        uppyCamFiles: document.getElementById('uppy-camera') ? document.getElementById('uppy-camera').files.length : -1
      })`
    );
    assert.equal(s.first, 'Alex');
    assert.equal(s.last, 'Garcia Lopez');
    assert.equal(s.email, 'alex.garcia@example.com');
    assert.equal(s.phone, '+34 600 123 456');
    assert.equal(s.date, '');
    assert.equal(s.yes, false);
    assert.equal(s.no, false);
    assert.equal(s.rgMark, 'pending');
    assert.equal(s.consent, false);
    assert.deepEqual(s.clicked, ['resume']);
    assert.deepEqual(s.uppyFiles, ['alex_garcia_cv.pdf']);
    assert.equal(s.uppyCamFiles, 0);
    assert.equal(dynRun.popupResult.cvStatus, 'uploaded');
    assert.ok(dynRun.popupResult.pendingRequiredItems.some((txt) => /Date available/i.test(txt)));
    assert.ok(dynRun.popupResult.pendingRequiredItems.some((txt) => /EU citizen.*Portugal/i.test(txt)));
    assert.ok(dynRun.popupResult.pendingReviewItems.some((txt) => /personal data/i.test(txt)));
  } finally {
    await dynRun.cleanup();
  }

  // 2. Preopened Uppy modal (after user already clicked Resume > Add file): attaches PDF to files[]
  const preRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/hibob-en-preopened`);
  try {
    const s = await browser.cdp.evaluate(
      preRun.formSession,
      `({
        uppyFiles: Array.from(document.getElementById('uppy-files').files).map(f => f.name),
        uppyCamFiles: document.getElementById('uppy-camera').files.length,
        clicked: window.__clickedButtons
      })`
    );
    assert.deepEqual(s.uppyFiles, ['alex_garcia_cv.pdf']);
    assert.equal(s.uppyCamFiles, 0);
    assert.deepEqual(s.clicked, []);
    assert.equal(preRun.popupResult.cvStatus, 'uploaded');
    assert.ok(preRun.popupResult.pendingRequiredItems.some((txt) => /EU citizen.*Portugal/i.test(txt)));
  } finally {
    await preRun.cleanup();
  }

  // 3. Static/manual fallback (EN & ES): highlights ONLY Resume control (never Other documents), guides user where to attach, and lists both required fields
  for (const [slug, rxControl, rxBtn, rxDate, rxQuestion] of [
    ['hibob-en-manual', /Resume/i, /Add file/i, /Date available/i, /EU citizen.*Portugal/i],
    ['hibob-es-manual', /Curr[ií]culum/i, /A[ñn]adir archivo/i, /Fecha de incorporaci[óo]n/i, /permiso de trabajo.*Portugal/i]
  ]) {
    const manRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/${slug}`);
    try {
      const s = await browser.cdp.evaluate(
        manRun.formSession,
        `({
          resumeMark: document.getElementById('resume-element').getAttribute('data-job-autofill-mark') || '',
          otherMark: document.getElementById('other-element').getAttribute('data-job-autofill-mark') || '',
          clicked: window.__clickedButtons,
          rgMark: document.getElementById('bfe-xj6h-13').getAttribute('data-job-autofill-mark') || '',
          yes: document.getElementById('bfe-xj6h-13-72217908').checked,
          no: document.getElementById('bfe-xj6h-13-72217909').checked
        })`
      );
      assert.equal(s.resumeMark, 'pending');
      assert.equal(s.otherMark, '');
      assert.deepEqual(s.clicked, ['resume']);
      assert.equal(s.rgMark, 'pending');
      assert.equal(s.yes, false);
      assert.equal(s.no, false);
      assert.equal(manRun.popupResult.cvStatus, 'failed');
      assert.match(manRun.popupResult.cvStatusText, rxControl);
      assert.match(manRun.popupResult.cvStatusText, rxBtn);
      assert.match(manRun.popupResult.cvStatusText, /manualmente/i);
      assert.ok(manRun.popupResult.pendingRequiredItems.some((txt) => rxDate.test(txt)));
      assert.ok(manRun.popupResult.pendingRequiredItems.some((txt) => rxQuestion.test(txt)));
    } finally {
      await manRun.cleanup();
    }
  }
});

test('Browser regression: SAP SuccessFactors Upload a Resume vs Attach a Cover Letter tiles, selection vs confirmed upload, and missing required CV flagging (EN/ES)', async (t) => {
  const buildSuccessFactorsHtml = ({ lang, mode }) => {
    const isEs = lang === 'es';
    const L = isEs
      ? {
          cvLabel: 'Currículum',
          uploadResume: 'Subir un currículum',
          requiredWord: 'Obligatorio',
          opensDialog: 'Abre un cuadro de diálogo',
          coverTitle: 'Carta de presentación',
          attachCover: 'Adjuntar una carta de presentación',
          chooseSource: 'Selecciona un origen para subir tu archivo',
          fromDevice: 'Subir desde el dispositivo',
          uploading: 'Subiendo...',
          uploadedOk: 'Archivo subido correctamente',
          email: 'Correo electrónico:',
          first: 'Nombre:',
          last: 'Apellidos:',
          phone: 'Teléfono',
          city: 'Ciudad',
          password: 'Elige una contraseña:',
          rejectedMsg: 'El servidor rechazó el archivo adjunto.'
        }
      : {
          cvLabel: 'CV',
          uploadResume: 'Upload a Resume',
          requiredWord: 'Required',
          opensDialog: 'Opens a dialog',
          coverTitle: 'Cover Letter',
          attachCover: 'Attach a Cover Letter',
          chooseSource: 'Select a source for your file upload',
          fromDevice: 'Upload from Device',
          uploading: 'Uploading...',
          uploadedOk: 'File is uploaded successfully',
          email: 'Email Address:',
          first: 'First Name:',
          last: 'Last Name:',
          phone: 'Phone',
          city: 'City',
          password: 'Choose Password:',
          rejectedMsg: 'Server rejected the uploaded file.'
        };

    const isAlreadyFilled = mode === 'already-filled';
    const successCss = mode === 'static-sanitized'
      ? ''
      : '<style>.displayNone { display: none; } .hiddenAriaContent { position: absolute; left: -9999px; }</style>';

    const dialogScript = mode === 'static-sanitized'
      ? `<script>
          window.__clickedTiles = [];
          document.getElementById('60:_attachIcon').addEventListener('click', () => { window.__clickedTiles.push('resume'); });
          document.getElementById('62:_attachIcon').addEventListener('click', () => { window.__clickedTiles.push('cover'); });
        </script>`
      : `<script>
          window.__clickedTiles = [];
          window.__dialogEvents = { resumeChanges: 0, coverChanges: 0 };
          function openUploadDialog(kind) {
            const existing = document.getElementById('65:wrapper');
            if (existing) existing.remove();
            const dlg = document.createElement('div');
            dlg.setAttribute('role', 'dialog');
            dlg.id = '65:wrapper';
            dlg.setAttribute('aria-modal', 'true');
            dlg.className = 'globalCallout calloutPopupWrapper calloutPopupArrow';
            dlg.setAttribute('aria-label', ${JSON.stringify(L.chooseSource)});
            const cloudType = kind === 'cover' ? 'COVERLETTER' : 'RESUME';
            dlg.innerHTML = \`
              <div id="61:_attachUploadOptions" class="attachmentUploadOptions">
                <div id="61:_attachOptions" class="attachmentOptions">
                  <span id="61:_attachLabel" class="attachmentLabel chooseUpload">
                    <span id="61:_uploadComputer" tabindex="-1">${L.fromDevice}</span><br>
                    <input tabindex="0" type="file" aria-labelledby="61:_uploadComputer" id="61:_file" class="fileUpload" name="fileData1">
                  </span>
                </div>
                <div id="71:_cloudAttach" class="attachmentOptions" onclick="juic.fire('71:','openCloudChooser','\${cloudType}',event);">
                  <span role="button" tabindex="0">Upload from Dropbox</span>
                </div>
              </div>\`;
            document.body.appendChild(dlg);
            const fileInput = document.getElementById('61:_file');
            fileInput.addEventListener('change', (e) => {
              if (kind === 'cover') {
                window.__dialogEvents.coverChanges++;
                return;
              }
              window.__dialogEvents.resumeChanges++;
              const f = e.target.files && e.target.files[0];
              if (!f) return;
              if (${JSON.stringify(mode)} === 'quickapply-confirmed') {
                document.getElementById('paramResumeFileName').value = f.name;
                document.getElementById('paramResumeContent').value = 'JVBERi0xLjQK';
                document.getElementById('60:_attach').classList.add('successBtn', 'successBG');
                document.getElementById('60:_attachSuccess').classList.remove('displayNone');
                const lbl = document.getElementById('60:_attachLabel');
                if (lbl) lbl.remove();
                const dl = document.getElementById('60:_attachDownloadLabel');
                dl.classList.remove('displayNone');
                dl.setAttribute('aria-hidden', 'true');
                document.getElementById('60:_attachDownloadLabelLink').textContent = f.name;
                dlg.style.display = 'none';
              } else if (${JSON.stringify(mode)} === 'server-rejected') {
                document.getElementById('60:_attachLoading').classList.remove('displayNone');
                setTimeout(() => {
                  document.getElementById('60:_attachLoading').classList.add('displayNone');
                  const msg = document.getElementById('60:_validationMsg');
                  msg.classList.remove('displayNone');
                  msg.textContent = ${JSON.stringify(L.rejectedMsg)};
                }, 90);
              }
              // In 'selection-unconfirmed', the file stays selected on #61:_file with no tile confirmation
            });
          }
          document.getElementById('60:_attachIcon').addEventListener('click', () => {
            window.__clickedTiles.push('resume');
            openUploadDialog('resume');
          });
          document.getElementById('62:_attachIcon').addEventListener('click', () => {
            window.__clickedTiles.push('cover');
            openUploadDialog('cover');
          });
        </script>`;

    return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <title>Career Opportunities: AI Innovation Engineer (${lang} - ${mode})</title>
  ${successCss}
</head>
<body>
  <form id="app">
    <input type="hidden" id="paramResumeFileName" name="paramResumeFileName" value="${isAlreadyFilled ? 'existing_resume.pdf' : ''}">
    <input type="hidden" id="paramResumeContent" name="paramResumeContent" value="">
    <input type="hidden" id="paramCoverLetterFileName" name="paramCoverLetterFileName" value="">
    <input type="hidden" id="paramCoverLetterContent" name="paramCoverLetterContent" value="">

    <div class="attachmentFlexContainer">
      <div class="col-md-3 col-xs-12 col-sm-4">
        <div id="resume-tile" class="RCMFormField rcmFormElement attachmentField">
          <label id="52:" for="" class="rcmFormFieldLabel"><span class="requiredField" aria-hidden="true" role="presentation">*</span>&nbsp;${L.cvLabel}</label>
          <div class="attachmentComponentInput" id="51:_fieldComponentInput">
            <div id="60:_attachWrapper" class="attachWrapper">
              <div id="60:_requiredfieldWrapper" class="requiredFieldWrapper">
                <div id="60:_attach" class="attachmentBtn${isAlreadyFilled ? ' successBtn successBG' : ''}" style="display:inline-block;">
                  <div id="60:_attachLoading" aria-live="polite" role="alert" class="attachLoading displayNone"><strong class="icon_loading">${L.uploading}</strong></div>
                  <div tabindex="-1" id="60:_attachSuccess" role="alert" class="glyphicon glyphicon-ok-circle attachSuccessIcon${isAlreadyFilled ? '' : ' displayNone'}"><span class="hiddenAriaContent">${L.uploadedOk}</span></div>
                  <span role="tooltip" class="hiddenAriaContent" id="60:_ariaAttachLabel">${L.uploadResume}  ${L.requiredWord}</span>
                  ${isAlreadyFilled ? '' : `<div tabindex="-1" id="60:_attachLabel" class="attachmentLabel attachmentText"><span>${L.uploadResume}</span></div>`}
                  <div role="button" aria-labelledby="52: 60:_ariaAttachLabel" tabindex="0" id="60:_attachDownloadLabel" class="attachmentLabel attachmentText${isAlreadyFilled ? '' : ' displayNone'}">
                    <span id="60:_attachDownloadLabelLink">${isAlreadyFilled ? 'existing_resume.pdf' : L.uploadResume}</span>
                  </div>
                  <div class="attachActions">
                    <span tabindex="0" role="button" aria-labelledby="52: 60:_ariaActionLabel" id="60:_attachIcon" class="glyphicon glyphicon-plus-sign addAttachments"></span>
                    <span class="hiddenAriaContent" role="tooltip" id="60:_ariaActionLabel">${L.uploadResume} ${L.opensDialog}</span>
                  </div>
                  <div id="60:_attachForm" class="displayNone"></div>
                </div>
                <div tabindex="-1" id="60:_validationMsg" role="alert" class="rcmValidationMsgArea displayNone qaResume"></div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="col-md-3 col-xs-12 col-sm-4">
        <div id="cover-tile" class="RCMFormField rcmFormElement attachmentField">
          <label id="57:" for="" class="rcmFormFieldLabel">${L.coverTitle}</label>
          <div class="attachmentComponentInput" id="56:_fieldComponentInput">
            <div id="62:_attachWrapper" class="attachWrapper">
              <div id="62:_requiredfieldWrapper" class="requiredFieldWrapper">
                <div id="62:_attach" class="attachmentBtn" style="display:inline-block;">
                  <div id="62:_attachLoading" aria-live="polite" role="alert" class="attachLoading displayNone"><strong class="icon_loading">${L.uploading}</strong></div>
                  <div tabindex="-1" id="62:_attachSuccess" role="alert" class="glyphicon glyphicon-ok-circle attachSuccessIcon displayNone"><span class="hiddenAriaContent">${L.uploadedOk}</span></div>
                  <span role="tooltip" class="hiddenAriaContent" id="62:_ariaAttachLabel">${L.attachCover} </span>
                  <div tabindex="-1" id="62:_attachLabel" class="attachmentLabel attachmentText"><span>${L.attachCover}</span></div>
                  <div role="button" aria-labelledby="57: 62:_ariaAttachLabel" tabindex="0" id="62:_attachDownloadLabel" class="attachmentLabel attachmentText displayNone">
                    <span id="62:_attachDownloadLabelLink">${L.attachCover}</span>
                  </div>
                  <div class="attachActions">
                    <span tabindex="0" role="button" aria-labelledby="57: 62:_ariaActionLabel" id="62:_attachIcon" class="glyphicon glyphicon-plus-sign addAttachments"></span>
                    <span class="hiddenAriaContent" role="tooltip" id="62:_ariaActionLabel">${L.attachCover} ${L.opensDialog}</span>
                  </div>
                </div>
                <div tabindex="-1" id="62:_validationMsg" role="alert" class="rcmValidationMsgArea displayNone qaCoverLetter"></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="RCMFormField"><label for="sf-email">${L.email} <span class="requiredField">*</span></label><input id="sf-email" type="email" required></div>
    <div class="RCMFormField"><label for="sf-pw">${L.password} <span class="requiredField">*</span></label><input id="sf-pw" type="password" required></div>
    <div class="RCMFormField"><label for="sf-first">${L.first} <span class="requiredField">*</span></label><input id="sf-first" type="text" required></div>
    <div class="RCMFormField"><label for="sf-last">${L.last} <span class="requiredField">*</span></label><input id="sf-last" type="text" required></div>
    <div class="RCMFormField"><label for="sf-phone">${L.phone}<span class="requiredField">*</span></label><input id="sf-phone" type="tel" required></div>
    <div class="RCMFormField"><label for="sf-city">${L.city}<span class="requiredField">*</span></label><input id="sf-city" type="text" required></div>
  </form>
  ${dialogScript}
</body>
</html>`;
  };

  const server = await createFixtureServer({
    '/sf-en-confirmed': buildSuccessFactorsHtml({ lang: 'en', mode: 'quickapply-confirmed' }),
    '/sf-es-confirmed': buildSuccessFactorsHtml({ lang: 'es', mode: 'quickapply-confirmed' }),
    '/sf-en-unconfirmed': buildSuccessFactorsHtml({ lang: 'en', mode: 'selection-unconfirmed' }),
    '/sf-en-rejected': buildSuccessFactorsHtml({ lang: 'en', mode: 'server-rejected' }),
    '/sf-en-static': buildSuccessFactorsHtml({ lang: 'en', mode: 'static-sanitized' }),
    '/sf-es-static': buildSuccessFactorsHtml({ lang: 'es', mode: 'static-sanitized' }),
    '/sf-en-filled': buildSuccessFactorsHtml({ lang: 'en', mode: 'already-filled' })
  });

  const browser = await launchExtensionBrowser();
  t.after(async () => {
    await browser.close();
    await server.close();
  });
  await seedStorage(browser);

  // 1. Confirmed QuickApply upload (EN & ES): attaches only to Resume tile, leaves Cover Letter untouched, no missing CV in pendingRequired
  for (const [slug, rxCv] of [
    ['sf-en-confirmed', /Upload a Resume/i],
    ['sf-es-confirmed', /Subir un curr[ií]culum/i]
  ]) {
    const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/${slug}`);
    try {
      const s = await browser.cdp.evaluate(
        run.formSession,
        `({
          clicked: window.__clickedTiles,
          dialogEvents: window.__dialogEvents,
          resumeParam: document.getElementById('paramResumeFileName').value,
          coverParam: document.getElementById('paramCoverLetterFileName').value,
          resumeMark: document.getElementById('resume-tile').getAttribute('data-job-autofill-mark') || '',
          coverMark: document.getElementById('cover-tile').getAttribute('data-job-autofill-mark') || '',
          first: document.getElementById('sf-first').value,
          last: document.getElementById('sf-last').value,
          email: document.getElementById('sf-email').value,
          pw: document.getElementById('sf-pw').value,
          city: document.getElementById('sf-city').value
        })`
      );
      assert.deepEqual(s.clicked, ['resume']);
      assert.equal(s.dialogEvents.resumeChanges, 1);
      assert.equal(s.dialogEvents.coverChanges, 0);
      assert.equal(s.resumeParam, 'alex_garcia_cv.pdf');
      assert.equal(s.coverParam, '');
      assert.equal(s.resumeMark, 'filled');
      assert.equal(s.coverMark, '');
      assert.equal(s.first, 'Alex');
      assert.equal(s.last, 'Garcia Lopez');
      assert.equal(s.email, 'alex.garcia@example.com');
      assert.equal(s.pw, '');
      assert.equal(s.city, 'Madrid');
      assert.equal(run.popupResult.cvStatus, 'uploaded');
      assert.ok(!run.popupResult.pendingRequiredItems.some((txt) => rxCv.test(txt) || /\bCV\b|Curr[ií]culum/i.test(txt)));
    } finally {
      await run.cleanup();
    }
  }

  // 2. Selection-only (dialog opens and selects file, but upload is NOT confirmed on tile): must NOT report uploaded, must flag CV as required
  const unconfRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/sf-en-unconfirmed`);
  try {
    const s = await browser.cdp.evaluate(
      unconfRun.formSession,
      `({
        clicked: window.__clickedTiles,
        dialogEvents: window.__dialogEvents,
        selectedFiles: document.getElementById('61:_file') ? Array.from(document.getElementById('61:_file').files).map(f => f.name) : [],
        resumeMark: document.getElementById('resume-tile').getAttribute('data-job-autofill-mark') || '',
        coverMark: document.getElementById('cover-tile').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.deepEqual(s.clicked, ['resume']);
    assert.equal(s.dialogEvents.resumeChanges, 1);
    assert.equal(s.dialogEvents.coverChanges, 0);
    assert.deepEqual(s.selectedFiles, ['alex_garcia_cv.pdf']);
    assert.equal(s.resumeMark, 'pending');
    assert.equal(s.coverMark, '');
    assert.equal(unconfRun.popupResult.cvStatus, 'failed');
    assert.match(unconfRun.popupResult.cvStatusText, /Upload a Resume/i);
    assert.match(unconfRun.popupResult.cvStatusText, /selecciono|confirmar/i);
    assert.ok(unconfRun.popupResult.pendingRequiredItems.some((txt) => /CV/i.test(txt) && /Upload a Resume/i.test(txt)));
    assert.ok(!unconfRun.popupResult.pendingRequiredItems.some((txt) => /Cover Letter/i.test(txt)));
  } finally {
    await unconfRun.cleanup();
  }

  // 3. Server-rejected upload: flags failed upload, directs to "Upload a Resume", marks resume pending, leaves cover letter untouched
  const rejRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/sf-en-rejected`);
  try {
    const s = await browser.cdp.evaluate(
      rejRun.formSession,
      `({
        clicked: window.__clickedTiles,
        resumeMark: document.getElementById('resume-tile').getAttribute('data-job-autofill-mark') || '',
        coverMark: document.getElementById('cover-tile').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.deepEqual(s.clicked, ['resume']);
    assert.equal(s.resumeMark, 'pending');
    assert.equal(s.coverMark, '');
    assert.equal(rejRun.popupResult.cvStatus, 'failed');
    assert.match(rejRun.popupResult.cvStatusText, /Upload a Resume/i);
    assert.match(rejRun.popupResult.cvStatusText, /Server rejected/i);
    assert.ok(rejRun.popupResult.pendingRequiredItems.some((txt) => /CV/i.test(txt) && /Upload a Resume/i.test(txt)));
  } finally {
    await rejRun.cleanup();
  }

  // 4. Static/sanitized DOM copy without dialog JS or glyphicon CSS (EN & ES): detects tile, flags missing required CV, directs to tile prompt
  for (const [slug, rxControl, rxPrompt, rxCover] of [
    ['sf-en-static', /\bCV\b/i, /Upload a Resume/i, /Cover Letter/i],
    ['sf-es-static', /Curr[ií]culum/i, /Subir un curr[ií]culum/i, /Carta de presentaci[oó]n/i]
  ]) {
    const staticRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/${slug}`);
    try {
      const s = await browser.cdp.evaluate(
        staticRun.formSession,
        `({
          clicked: window.__clickedTiles,
          resumeMark: document.getElementById('resume-tile').getAttribute('data-job-autofill-mark') || '',
          coverMark: document.getElementById('cover-tile').getAttribute('data-job-autofill-mark') || ''
        })`
      );
      assert.deepEqual(s.clicked, ['resume']);
      assert.equal(s.resumeMark, 'pending');
      assert.equal(s.coverMark, '');
      assert.equal(staticRun.popupResult.cvStatus, 'failed');
      assert.match(staticRun.popupResult.cvStatusText, rxPrompt);
      assert.match(staticRun.popupResult.cvStatusText, /manualmente/i);
      assert.ok(staticRun.popupResult.pendingRequiredItems.some((txt) => rxControl.test(txt) && rxPrompt.test(txt)));
      assert.ok(!staticRun.popupResult.pendingRequiredItems.some((txt) => rxCover.test(txt)));
    } finally {
      await staticRun.cleanup();
    }
  }

  // 5. Skipped CV upload on SuccessFactors still flags the required resume tile and leaves cover letter untouched
  const skipRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/sf-en-confirmed`, {
    selectCvValue: '__skip__'
  });
  try {
    const s = await browser.cdp.evaluate(
      skipRun.formSession,
      `({
        clicked: window.__clickedTiles,
        resumeMark: document.getElementById('resume-tile').getAttribute('data-job-autofill-mark') || '',
        coverMark: document.getElementById('cover-tile').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.deepEqual(s.clicked, []);
    assert.equal(s.resumeMark, 'pending');
    assert.equal(s.coverMark, '');
    assert.equal(skipRun.popupResult.cvStatus, '');
    assert.ok(skipRun.popupResult.pendingRequiredItems.some((txt) => /CV/i.test(txt) && /Upload a Resume/i.test(txt)));
    assert.ok(!skipRun.popupResult.pendingRequiredItems.some((txt) => /Cover Letter/i.test(txt)));
  } finally {
    await skipRun.cleanup();
  }

  // 6. Already-uploaded SuccessFactors resume tile is detected as already_filled and omitted from pendingRequired
  const filledRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/sf-en-filled`);
  try {
    const s = await browser.cdp.evaluate(
      filledRun.formSession,
      `({
        clicked: window.__clickedTiles,
        coverMark: document.getElementById('cover-tile').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.deepEqual(s.clicked, []);
    assert.equal(s.coverMark, '');
    assert.equal(filledRun.popupResult.cvStatus, 'already_filled');
    assert.ok(!filledRun.popupResult.pendingRequiredItems.some((txt) => /\bCV\b|Upload a Resume/i.test(txt)));
  } finally {
    await filledRun.cleanup();
  }
});

test('Browser E2E: respects manually attached CV (UI chip & cleared input) and skips already-filled fields on re-invocation after Add', async (t) => {
  const buildManualCvHtml = (lang) => {
    const isEs = lang === 'es';
    return `<!doctype html>
<html lang="${lang}">
<head><meta charset="utf-8"><title>Manual CV Fixture (${lang})</title></head>
<body>
  <form>
    <div class="resume-section">
      <label for="resume-file">${isEs ? 'Currículum / CV *' : 'Resume / CV *'}</label>
      <div class="uploaded-file-chip">
        <span class="file-name">${isEs ? 'mi_cv_manual.pdf' : 'manual_resume_2026.pdf'}</span>
        <button type="button">${isEs ? 'Eliminar archivo' : 'Remove file'}</button>
      </div>
      <input id="resume-file" name="resume" type="file" accept=".pdf,.doc,.docx" required>
    </div>
    <div class="field">
      <label for="first-name">${isEs ? 'Nombre *' : 'First Name *'}</label>
      <input id="first-name" type="text" required>
    </div>
    <div class="field">
      <label for="email">${isEs ? 'Correo electrónico *' : 'Email *'}</label>
      <input id="email" type="email" required>
    </div>
  </form>
  <script>
    window.__resumeChanges = 0;
    document.getElementById('resume-file').addEventListener('change', () => { window.__resumeChanges++; });
  </script>
</body>
</html>`;
  };

  const emptyHintWithCoverHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Empty Resume Hint + Attached Cover</title></head>
<body>
  <form>
    <div class="resume-section">
      <label for="resume-file">Resume / CV *</label>
      <p>Upload your resume (.pdf, .docx, e.g. resume.pdf)</p>
      <input id="resume-file" name="resume" type="file" accept=".pdf,.doc,.docx" required>
    </div>
    <div class="cover-section">
      <label for="cover-file">Cover Letter</label>
      <div class="uploaded-file-chip"><span class="file-name">my_cover_letter.pdf</span><button type="button">Remove</button></div>
      <input id="cover-file" name="cover_letter" type="file" accept=".pdf,.doc,.docx">
    </div>
  </form>
  <script>
    window.__resumeChanges = 0;
    document.getElementById('resume-file').addEventListener('change', () => { window.__resumeChanges++; });
  </script>
</body>
</html>`;

  const reinvokeAfterAddHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Re-invoke After Add Fixture</title>
  <style>
    .hidden-extra { display: none; }
    .choice-btn { padding: 6px 10px; border: 1px solid #999; background: #fff; cursor: pointer; }
    .choice-btn.custom-picked { background: #16a34a; color: #fff; }
    .combo-menu { display: none; border: 1px solid #ccc; padding: 4px; }
    .combo-menu.open { display: block; }
  </style>
</head>
<body>
  <form>
    <div class="field">
      <label for="first-name">First Name *</label>
      <input id="first-name" type="text" required>
    </div>
    <div class="field">
      <label for="email">Email *</label>
      <input id="email" type="email" required>
    </div>
    <div class="field">
      <label for="country-select">Country *</label>
      <select id="country-select" required>
        <option value="">Select country</option>
        <option value="ES">Spain</option>
        <option value="FR">France</option>
      </select>
    </div>
    <div class="field combo-wrap">
      <label for="city-combo">City *</label>
      <input id="city-combo" type="text" role="combobox" aria-autocomplete="list" aria-controls="city-menu" placeholder="Select city" required>
      <div id="city-menu" class="combo-menu" role="listbox">
        <div role="option" data-value="Madrid">Madrid</div>
        <div role="option" data-value="Paris">Paris</div>
      </div>
      <div id="city-opaque-pill" class="opaque-chip"></div>
    </div>
    <fieldset class="field" id="relocate-group">
      <legend>Are you willing to relocate?</legend>
      <div class="choice-row">
        <button type="button" class="choice-btn" id="reloc-yes">Yes</button>
        <button type="button" class="choice-btn" id="reloc-no">No</button>
      </div>
    </fieldset>

    <button type="button" id="add-more-btn">+ Add Links</button>
    <div id="extra-section" class="hidden-extra">
      <div class="field">
        <label for="linkedin-url">LinkedIn URL</label>
        <input id="linkedin-url" type="url">
      </div>
      <div class="field">
        <label for="github-url">GitHub URL</label>
        <input id="github-url" type="url">
      </div>
    </div>
  </form>
  <script>
    window.__events = {
      firstInput: 0,
      emailInput: 0,
      countryChange: 0,
      cityComboOpens: 0,
      cityOptionClicks: 0,
      relocYesClicks: 0,
      linkedinInput: 0,
      githubInput: 0
    };
    document.getElementById('first-name').addEventListener('input', () => { window.__events.firstInput++; });
    document.getElementById('email').addEventListener('input', () => { window.__events.emailInput++; });
    document.getElementById('country-select').addEventListener('change', () => { window.__events.countryChange++; });
    document.getElementById('linkedin-url').addEventListener('input', () => { window.__events.linkedinInput++; });
    document.getElementById('github-url').addEventListener('input', () => { window.__events.githubInput++; });

    const cityInput = document.getElementById('city-combo');
    const cityMenu = document.getElementById('city-menu');
    const cityPill = document.getElementById('city-opaque-pill');
    cityInput.addEventListener('click', () => {
      window.__events.cityComboOpens++;
      cityMenu.classList.add('open');
      cityInput.setAttribute('aria-expanded', 'true');
    });
    cityMenu.querySelectorAll('[role="option"]').forEach((opt) => {
      opt.addEventListener('click', () => {
        window.__events.cityOptionClicks++;
        // Simulate SPA combobox that clears input.value and stores display in an unrecognized opaque element
        cityInput.value = '';
        cityPill.textContent = opt.textContent.trim();
        cityMenu.classList.remove('open');
        cityInput.setAttribute('aria-expanded', 'false');
      });
    });

    const relocYes = document.getElementById('reloc-yes');
    relocYes.addEventListener('click', () => {
      window.__events.relocYesClicks++;
      // Toggle custom class without ARIA selected attributes
      relocYes.classList.toggle('custom-picked');
    });

    document.getElementById('add-more-btn').addEventListener('click', () => {
      document.getElementById('extra-section').classList.remove('hidden-extra');
    });
  </script>
</body>
</html>`;

  const server = await createFixtureServer({
    '/manual-cv-en': buildManualCvHtml('en'),
    '/manual-cv-es': buildManualCvHtml('es'),
    '/empty-hint-cover': emptyHintWithCoverHtml,
    '/reinvoke-after-add': reinvokeAfterAddHtml
  });
  const browser = await launchExtensionBrowser();
  t.after(async () => {
    await browser.close();
    await server.close();
  });

  await seedStorage(browser);

  // 1. Manually attached CV (EN & ES): input.files is empty (SPA cleared it), UI shows chip + remove button -> must NOT upload and must NOT flag as pending required
  for (const [slug, expectedName, expectedFirst] of [
    ['manual-cv-en', 'manual_resume_2026.pdf', 'Alex'],
    ['manual-cv-es', 'mi_cv_manual.pdf', 'Alex Garcia Lopez']
  ]) {
    const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/${slug}`);
    try {
      const s = await browser.cdp.evaluate(
        run.formSession,
        `({
          resumeChanges: window.__resumeChanges,
          resumeFiles: Array.from(document.getElementById('resume-file').files).map(f => f.name),
          first: document.getElementById('first-name').value,
          email: document.getElementById('email').value
        })`
      );
      assert.equal(s.resumeChanges, 0);
      assert.deepEqual(s.resumeFiles, []);
      assert.equal(s.first, expectedFirst);
      assert.equal(s.email, 'alex.garcia@example.com');
      assert.equal(run.popupResult.cvStatus, 'already_filled');
      assert.match(run.popupResult.cvStatusText, new RegExp(expectedName.replace('.', '\\.')));
      assert.ok(!run.popupResult.pendingRequiredItems.some((txt) => /resume|cv|curr[ií]culum/i.test(txt)));
    } finally {
      await run.cleanup();
    }
  }

  // 2. Empty resume with format hint (.pdf, .docx, e.g. resume.pdf) + attached Cover Letter -> MUST still upload Resume
  const hintRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/empty-hint-cover`);
  try {
    const s = await browser.cdp.evaluate(
      hintRun.formSession,
      `({
        resumeChanges: window.__resumeChanges,
        resumeFiles: Array.from(document.getElementById('resume-file').files).map(f => f.name)
      })`
    );
    assert.equal(s.resumeChanges, 1);
    assert.deepEqual(s.resumeFiles, ['alex_garcia_cv.pdf']);
    assert.equal(hintRun.popupResult.cvStatus, 'uploaded');
  } finally {
    await hintRun.cleanup();
  }

  // 3. Re-invocation after clicking "+ Add Links": must skip all previously filled controls (including opaque combobox and non-ARIA button choice) and fill only newly revealed fields
  await browser.cdp.evaluate(
    browser.swSession,
    `(async () => {
      const k1 = globalThis.JobAutofillProfile.STORAGE_KEY;
      const data = await chrome.storage.local.get(k1);
      const prof = data[k1] || {};
      prof.screening = Object.assign({}, prof.screening || {}, { willingToRelocate: 'yes' });
      await chrome.storage.local.set({ [k1]: prof });
      return true;
    })()`
  );

  const formTab = await openFormTab(browser, `${server.baseUrl}/reinvoke-after-add`);
  try {
    const run1 = await runPopupOnTab(browser, formTab.tabId, { selectCvValue: '__skip__' });
    await run1.closePopup();

    const afterRun1 = await browser.cdp.evaluate(
      formTab.formSession,
      `({
        events: Object.assign({}, window.__events),
        first: document.getElementById('first-name').value,
        email: document.getElementById('email').value,
        country: document.getElementById('country-select').value,
        cityPill: document.getElementById('city-opaque-pill').textContent,
        relocPicked: document.getElementById('reloc-yes').classList.contains('custom-picked'),
        linkedin: document.getElementById('linkedin-url').value,
        github: document.getElementById('github-url').value
      })`
    );
    assert.equal(afterRun1.first, 'Alex');
    assert.equal(afterRun1.email, 'alex.garcia@example.com');
    assert.equal(afterRun1.country, 'ES');
    assert.equal(afterRun1.cityPill, 'Madrid');
    assert.equal(afterRun1.relocPicked, true);
    assert.equal(afterRun1.linkedin, '');
    assert.equal(afterRun1.github, '');

    // User clicks "+ Add Links" to reveal LinkedIn & GitHub inputs
    await browser.cdp.evaluate(formTab.formSession, `document.getElementById('add-more-btn').click();`);

    const run2 = await runPopupOnTab(browser, formTab.tabId, { selectCvValue: '__skip__' });
    await run2.closePopup();

    const afterRun2 = await browser.cdp.evaluate(
      formTab.formSession,
      `({
        events: Object.assign({}, window.__events),
        first: document.getElementById('first-name').value,
        email: document.getElementById('email').value,
        country: document.getElementById('country-select').value,
        cityPill: document.getElementById('city-opaque-pill').textContent,
        relocPicked: document.getElementById('reloc-yes').classList.contains('custom-picked'),
        linkedin: document.getElementById('linkedin-url').value,
        github: document.getElementById('github-url').value
      })`
    );

    // Newly revealed fields are filled
    assert.match(run2.popupResult.text, /Rellenados:\s*2(?!\d)/);
    assert.match(run2.popupResult.text, /Omitidos:\s*[5-9](?!\d)/);
    assert.equal(afterRun2.linkedin, 'https://www.linkedin.com/in/alex-garcia-example');
    assert.equal(afterRun2.github, 'https://github.com/alexgarcia-example');

    // Previously filled fields were NOT touched, re-opened, or re-clicked!
    assert.equal(afterRun2.events.firstInput, afterRun1.events.firstInput);
    assert.equal(afterRun2.events.emailInput, afterRun1.events.emailInput);
    assert.equal(afterRun2.events.countryChange, afterRun1.events.countryChange);
    assert.equal(afterRun2.events.cityComboOpens, afterRun1.events.cityComboOpens);
    assert.equal(afterRun2.events.cityOptionClicks, afterRun1.events.cityOptionClicks);
    assert.equal(afterRun2.events.relocYesClicks, afterRun1.events.relocYesClicks);
    assert.equal(afterRun2.relocPicked, true);
  } finally {
    await formTab.close();
  }
});

test('Browser regression: Ashby Yes/No button groups, role=radio, CSS-module _required_* detection, post-click verification, and deduplicated pendingRequired (EN/ES)', async (t) => {
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Ashby Yes/No Regression</title>
</head>
<body>
  <form>
    <!-- 1. Exact Ashby US-scoped button group with CSS-module _required_* (no ::after asterisk) -->
    <div class="_fieldEntry_1jxsh_28 ashby-application-form-field-entry">
      <label class="_heading_f7cvd_52 _required_f7cvd_91 _label_1jxsh_42 ashby-application-form-question-title" for="us-spon">Will you now or in the future require visa sponsorship to work in the United States?</label>
      <div role="group" class="_container_1svni_28 _yesno_1jxsh_149 ashby-application-form-input-yesno" id="ashby-us-group">
        <button id="ashby-us-yes" class="_option_1svni_32 ashby-application-form-input-yesno-option" type="button" aria-pressed="false" data-option="yes">Yes</button>
        <button id="ashby-us-no" class="_option_1svni_32 ashby-application-form-input-yesno-option" type="button" aria-pressed="false" data-option="no">No</button>
      </div>
    </div>

    <!-- 2. Country-neutral EN button group with async aria-pressed update (20ms) -->
    <div class="_fieldEntry_1jxsh_28 ashby-application-form-field-entry">
      <label class="_required_f7cvd_91 ashby-application-form-question-title">Will you now or in the future require visa sponsorship?</label>
      <div role="group" class="ashby-application-form-input-yesno" id="async-en-group">
        <button id="async-en-yes" type="button" aria-pressed="false" data-option="yes">Yes</button>
        <button id="async-en-no" type="button" aria-pressed="false" data-option="no">No</button>
      </div>
    </div>

    <!-- 3. Country-neutral ES role=radio group -->
    <div class="field-entry">
      <label class="Field_required__2xK9p">¿Necesitarás patrocinio de visado en el futuro?</label>
      <div role="radiogroup" id="es-radio-group">
        <div id="es-radio-yes" role="radio" aria-checked="false" tabindex="0">Sí</div>
        <div id="es-radio-no" role="radio" aria-checked="false" tabindex="0">No</div>
      </div>
    </div>

    <!-- 4. Broken required button group whose aria-pressed stays false after click -->
    <div class="field-entry">
      <label class="_required_ab123_9">Are you willing to relocate?</label>
      <div role="group" id="broken-reloc-group">
        <button id="broken-reloc-yes" type="button" aria-pressed="false">Yes</button>
        <button id="broken-reloc-no" type="button" aria-pressed="false">No</button>
      </div>
    </div>

    <!-- 5. Broken optional button group whose aria-pressed stays false after click -->
    <div class="field-entry">
      <label>Have you worked for this company before?</label>
      <div role="group" id="broken-opt-group">
        <button id="broken-opt-yes" type="button" aria-pressed="false">Yes</button>
        <button id="broken-opt-no" type="button" aria-pressed="false">No</button>
      </div>
    </div>
  </form>
  <script>
    for (const [yId, nId] of [['ashby-us-yes', 'ashby-us-no']]) {
      document.getElementById(yId).addEventListener('click', () => {
        document.getElementById(yId).setAttribute('aria-pressed', 'true');
        document.getElementById(nId).setAttribute('aria-pressed', 'false');
      });
      document.getElementById(nId).addEventListener('click', () => {
        document.getElementById(nId).setAttribute('aria-pressed', 'true');
        document.getElementById(yId).setAttribute('aria-pressed', 'false');
      });
    }
    // Async state commit (simulates React batching)
    document.getElementById('async-en-no').addEventListener('click', () => {
      setTimeout(() => {
        document.getElementById('async-en-no').setAttribute('aria-pressed', 'true');
        document.getElementById('async-en-yes').setAttribute('aria-pressed', 'false');
      }, 20);
    });
    document.getElementById('es-radio-no').addEventListener('click', () => {
      document.getElementById('es-radio-no').setAttribute('aria-checked', 'true');
      document.getElementById('es-radio-yes').setAttribute('aria-checked', 'false');
    });
    // broken-reloc-group and broken-opt-group intentionally do NOT update aria-pressed
  </script>
</body>
</html>`;

  const server = await createFixtureServer({ '/ashby-yesno': html });
  const browser = await launchExtensionBrowser();
  t.after(async () => {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  });

  await setTestProfileStorage(browser, {
    personal: { firstName: 'Alex', firstSurname: 'Garcia', email: 'alex.garcia@example.com' },
    location: { countryEn: 'Spain', countryEs: 'España', countryIso: 'ES' },
    screening: {
      authorizedToWork: 'yes',
      requireSponsorship: 'no',
      willingToRelocate: 'yes',
      workedBefore: 'no'
    }
  });

  // Run part A: isolated US-scoped Ashby fixture (form is NOT country-scoped for the generic ones)
  const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/ashby-yesno`, { waitForStoredCv: false });
  try {
    const state = await browser.cdp.evaluate(
      run.formSession,
      `({
        usYes: document.getElementById('ashby-us-yes').getAttribute('aria-pressed'),
        usNo: document.getElementById('ashby-us-no').getAttribute('aria-pressed'),
        usMark: document.getElementById('ashby-us-group').getAttribute('data-job-autofill-mark') || '',
        asyncNo: document.getElementById('async-en-no').getAttribute('aria-pressed'),
        esNo: document.getElementById('es-radio-no').getAttribute('aria-checked'),
        brokenYes: document.getElementById('broken-reloc-yes').getAttribute('aria-pressed'),
        brokenYesMark: document.getElementById('broken-reloc-yes').getAttribute('data-job-autofill-mark') || '',
        brokenGroupMark: document.getElementById('broken-reloc-group').getAttribute('data-job-autofill-mark') || '',
        brokenOptMark: document.getElementById('broken-opt-group').getAttribute('data-job-autofill-mark') || '',
        brokenOptNoMark: document.getElementById('broken-opt-no').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    // Because Q1 has "United States", formCountryScoped=true keeps Q1/Q2/Q3 unanswered safely
    assert.equal(state.usYes, 'false');
    assert.equal(state.usNo, 'false');
    assert.equal(state.usMark, 'pending');
    // Broken required relocation button group did NOT turn green and is flagged pending
    assert.equal(state.brokenYes, 'false');
    assert.equal(state.brokenYesMark, '');
    assert.equal(state.brokenGroupMark, 'pending');
    // Broken optional button group did NOT turn green and is flagged review
    assert.equal(state.brokenOptNoMark, '');
    assert.equal(state.brokenOptMark, 'review');

    // Every pending label is deduplicated and never prefixed with "Yes No:"
    const reqItems = run.popupResult.pendingRequiredItems;
    const revItems = run.popupResult.pendingReviewItems;
    assert.equal(new Set(reqItems.map((s) => s.toLowerCase())).size, reqItems.length);
    assert.ok(reqItems.every((s) => !/^yes\s+no:/i.test(s)));
    const usMatches = reqItems.filter((s) => /United States/i.test(s));
    assert.equal(usMatches.length, 1);
    assert.ok(reqItems.some((s) => /relocate/i.test(s)));
    assert.ok(revItems.some((s) => /worked for this company/i.test(s)));
  } finally {
    await run.cleanup();
  }

  // Run part B: country-neutral EN button group (async 20ms) + ES role=radio group actually click & verify "No"
  const neutralHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Neutral Yes/No</title></head>
<body>
  <form>
    <div class="_fieldEntry_1jxsh_28 ashby-application-form-field-entry">
      <label class="_required_f7cvd_91">Will you now or in the future require visa sponsorship?</label>
      <div role="group" id="async-en-group">
        <button id="async-en-yes" type="button" aria-pressed="false">Yes</button>
        <button id="async-en-no" type="button" aria-pressed="false">No</button>
      </div>
    </div>
    <div class="field-entry">
      <label class="Field_required__2xK9p">¿Necesitarás patrocinio de visado en el futuro?</label>
      <div role="radiogroup" id="es-radio-group">
        <div id="es-radio-yes" role="radio" aria-checked="false" tabindex="0">Sí</div>
        <div id="es-radio-no" role="radio" aria-checked="false" tabindex="0">No</div>
      </div>
    </div>
  </form>
  <script>
    document.getElementById('async-en-no').addEventListener('click', () => {
      setTimeout(() => {
        document.getElementById('async-en-no').setAttribute('aria-pressed', 'true');
        document.getElementById('async-en-yes').setAttribute('aria-pressed', 'false');
      }, 20);
    });
    document.getElementById('es-radio-no').addEventListener('click', () => {
      document.getElementById('es-radio-no').setAttribute('aria-checked', 'true');
      document.getElementById('es-radio-yes').setAttribute('aria-checked', 'false');
    });
  </script>
</body>
</html>`;
  const neutralServer = await createFixtureServer({ '/neutral-yesno': neutralHtml });
  t.after(() => neutralServer.close().catch(() => {}));

  const neutralRun = await runPopupAutofillOnUrl(browser, `${neutralServer.baseUrl}/neutral-yesno`, { waitForStoredCv: false });
  try {
    const s = await browser.cdp.evaluate(
      neutralRun.formSession,
      `({
        enNo: document.getElementById('async-en-no').getAttribute('aria-pressed'),
        enNoMark: document.getElementById('async-en-no').getAttribute('data-job-autofill-mark') || '',
        esNo: document.getElementById('es-radio-no').getAttribute('aria-checked'),
        esNoMark: document.getElementById('es-radio-no').getAttribute('data-job-autofill-mark') || ''
      })`
    );
    assert.equal(s.enNo, 'true');
    assert.equal(s.enNoMark, 'filled');
    assert.equal(s.esNo, 'true');
    assert.equal(s.esNoMark, 'filled');
    assert.match(neutralRun.popupResult.text, /Rellenados:\s*2(?!\d)/);
    assert.equal(neutralRun.popupResult.pendingRequiredItems.length, 0);
  } finally {
    await neutralRun.cleanup();
  }
});

test('Browser regression: Ashby Resume button+Replace attachment not marked pending, SmartRecruiters Shadow DOM dropzone, slotted + Add, required empty section, and async City autocomplete (EN/ES)', async (t) => {
  // Issue 1 fixture: Ashby parser input + required Resume* field displaying filename in <button> + Replace while input.files is empty
  const ashbyResumeHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Ashby Resume</title></head>
<body>
  <form>
    <div class="autofill-box">
      <label for="parser-input">Autofill from resume</label>
      <input id="parser-input" type="file" accept=".pdf,.doc,.docx">
    </div>
    <div class="field-entry">
      <label for="resume-input">Resume *</label>
      <div class="dropzone-card">
        <input id="resume-input" type="file" accept=".pdf,.doc,.docx" required style="opacity:1;width:1px;height:1px;">
        <button type="button" id="attached-name-btn">Sample_CV.pdf</button>
        <button type="button" id="replace-btn">Replace</button>
      </div>
    </div>
    <div class="field-entry">
      <label for="first-name">First Name *</label>
      <input id="first-name" type="text" required>
    </div>
  </form>
</body>
</html>`;

  // Issues 4, 5, 6 fixture: SmartRecruiters-like Web Components with Shadow DOM
  const smartRecruitersHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>SmartRecruiters Fixture</title></head>
<body>
  <form>
    <div class="field-group">
      <label>First name *</label>
      <input id="sr-first" type="text" required>
    </div>

    <div class="field-group">
      <spl-autocomplete id="sr-city" label="City *" required></spl-autocomplete>
    </div>

    <div class="upload-group">
      <label>Resume *</label>
      <spl-dropzone id="sr-resume-dz"></spl-dropzone>
    </div>

    <div class="upload-group">
      <label>Additional documents</label>
      <spl-dropzone id="sr-other-dz"></spl-dropzone>
    </div>

    <section class="experienceSection" id="sr-exp-sec">
      <h3>Experience</h3>
      <div id="sr-exp-list"></div>
      <spl-button id="sr-exp-add">+ Add</spl-button>
    </section>

    <section class="educationSection" id="sr-edu-sec">
      <h3>Education *</h3>
      <div id="sr-edu-list"></div>
      <spl-button id="sr-edu-add">+ Add</spl-button>
    </section>
  </form>

  <script>
    class SplButton extends HTMLElement {
      connectedCallback() {
        const sr = this.attachShadow({ mode: 'open' });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.innerHTML = '<slot></slot>';
        btn.addEventListener('click', () => {
          this.dispatchEvent(new CustomEvent('spl-click', { bubbles: true, composed: true }));
        });
        sr.appendChild(btn);
      }
    }
    customElements.define('spl-button', SplButton);

    class SplDropzone extends HTMLElement {
      connectedCallback() {
        const sr = this.attachShadow({ mode: 'open' });
        sr.innerHTML = '<div class="dz"><span>Choose a file or drop it here</span><input type="file" accept=".pdf,.doc,.docx"></div>';
        this.fileInput = sr.querySelector('input[type="file"]');
        this.fileInput.addEventListener('change', () => {
          this.lastFileName = this.fileInput.files && this.fileInput.files[0] ? this.fileInput.files[0].name : '';
        });
      }
    }
    customElements.define('spl-dropzone', SplDropzone);

    class SplAutocomplete extends HTMLElement {
      connectedCallback() {
        const sr = this.attachShadow({ mode: 'open' });
        sr.innerHTML = '<div class="ac-wrap"><input id="ac-input" type="search" aria-controls="ac-list" placeholder="Search city"><div id="ac-list" role="listbox" style="display:none"></div></div>';
        const inp = sr.getElementById('ac-input');
        const list = sr.getElementById('ac-list');
        this.selectedValue = '';
        let timer = null;
        inp.addEventListener('input', () => {
          clearTimeout(timer);
          const q = (inp.value || '').trim().toLowerCase();
          if (q.length < 2) { list.style.display = 'none'; list.innerHTML = ''; return; }
          list.style.display = 'block';
          list.innerHTML = '<div class="loading">Searching...</div>';
          timer = setTimeout(() => {
            if (q.includes('madrid')) {
              list.innerHTML = '<spl-option role="option" data-value="madrid-es">Madrid, Community of Madrid, Spain</spl-option><spl-option role="option" data-value="barcelona-es">Barcelona, Catalonia, Spain</spl-option>';
              list.querySelectorAll('spl-option').forEach((opt) => {
                opt.addEventListener('click', () => {
                  inp.value = opt.textContent.trim();
                  this.selectedValue = inp.value;
                  list.style.display = 'none';
                });
              });
            } else {
              list.innerHTML = '';
              list.style.display = 'none';
            }
          }, 180);
        });
      }
    }
    customElements.define('spl-autocomplete', SplAutocomplete);

    let expCount = 0;
    document.getElementById('sr-exp-add').addEventListener('click', () => {
      expCount++;
      const block = document.createElement('fieldset');
      block.className = 'experience-item';
      block.innerHTML = '<legend>Experience ' + expCount + '</legend><label>Job Title</label><input type="text" name="exp_title_' + expCount + '"><label>Company</label><input type="text" name="exp_company_' + expCount + '">';
      document.getElementById('sr-exp-list').appendChild(block);
    });
  </script>
</body>
</html>`;

  const server = await createFixtureServer({
    '/ashby-resume': ashbyResumeHtml,
    '/smartrecruiters': smartRecruitersHtml
  });
  const browser = await launchExtensionBrowser();
  t.after(async () => {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  });

  await setTestProfileStorage(browser, {
    personal: { firstName: 'Alex', firstSurname: 'Garcia', email: 'alex.garcia@example.com' },
    location: { city: 'Madrid', province: 'Madrid', state: 'Community of Madrid', countryEn: 'Spain', countryEs: 'Espana', countryIso: 'ES' },
    experience: [
      { title: 'Software Engineer', company: 'Acme Analytics' }
    ],
    education: [],
    automation: {
      autoUploadResume: true,
      correctParsedCoreFields: true,
      atsWaitTimeoutMs: 400,
      atsSettleMs: 150
    }
  });
  const syntheticPdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'ascii').toString('base64');
  await browser.cdp.evaluate(
    browser.swSession,
    `(async () => {
      const k2 = globalThis.JobAutofillProfile.RESUME_STORAGE_KEY;
      await chrome.storage.local.set({
        [k2]: {
          filename: 'alex_garcia_cv.pdf',
          mimeType: 'application/pdf',
          size: 56,
          updatedAt: '2026-12-13T12:00:00.000Z',
          bytesBase64: ${JSON.stringify(syntheticPdfBase64)}
        }
      });
      return true;
    })()`
  );

  // 1. Verify Issue 1 (Ashby attached CV in <button> + Replace is NOT marked pending)
  const ashbyRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/ashby-resume`, { waitForStoredCv: false });
  try {
    const reqItems = ashbyRun.popupResult.pendingRequiredItems;
    assert.ok(
      reqItems.every((s) => !/resume/i.test(s)),
      `Expected Resume NOT to be pending when attached filename+Replace is visible, got: ${JSON.stringify(reqItems)}`
    );
    const resumeMark = await browser.cdp.evaluate(
      ashbyRun.formSession,
      `document.getElementById('resume-input').closest('.field-entry').getAttribute('data-job-autofill-mark') || ''`
    );
    assert.notEqual(resumeMark, 'pending');
  } finally {
    await ashbyRun.cleanup();
  }

  // 2. Verify Issues 4, 5, 6 (SmartRecruiters Shadow DOM)
  const srRun = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/smartrecruiters`, { waitForStoredCv: true });
  try {
    const state = await browser.cdp.evaluate(
      srRun.formSession,
      `({
        first: document.getElementById('sr-first').value,
        citySelected: document.getElementById('sr-city').selectedValue,
        resumeFile: document.getElementById('sr-resume-dz').lastFileName || '',
        otherFile: document.getElementById('sr-other-dz').lastFileName || '',
        expBlocks: document.querySelectorAll('#sr-exp-list fieldset').length,
        expTitle: (document.querySelector('input[name="exp_title_1"]') || {}).value || '',
        expCompany: (document.querySelector('input[name="exp_company_1"]') || {}).value || ''
      })`
    );
    assert.equal(state.first, 'Alex');
    assert.equal(state.resumeFile, 'alex_garcia_cv.pdf');
    assert.equal(state.otherFile, '');
    assert.equal(state.citySelected, 'Madrid, Community of Madrid, Spain');
    assert.equal(state.expBlocks, 1);
    assert.equal(state.expTitle, 'Software Engineer');
    assert.equal(state.expCompany, 'Acme Analytics');

    // Uploaded Resume dropzone must NOT appear in pendingRequired; empty required Education * section MUST appear
    assert.ok(
      srRun.popupResult.pendingRequiredItems.every((s) => !/resume|cv/i.test(s)),
      `Expected attached Resume NOT to be pending, got: ${JSON.stringify(srRun.popupResult.pendingRequiredItems)}`
    );
    assert.ok(
      srRun.popupResult.pendingRequiredItems.some((s) => /education/i.test(s)),
      `Expected empty required Education section in pendingRequired, got: ${JSON.stringify(srRun.popupResult.pendingRequiredItems)}`
    );
  } finally {
    await srRun.cleanup();
  }
});

test('Browser E2E: SmartRecruiters Easy Apply repeatable blocks (2 Experience + 1 Education, allowcustomvalues, Flatpickr MM/YYYY, School location dropdown confirmation)', async (t) => {
  const srRepeatableHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>SmartRecruiters Easy Apply Repeatables</title></head>
<body>
  <form>
    <oc-experience>
      <div data-test="experience" class="form-section">
        <spl-typography-title data-test="section-title" variant="lg"><h3>Experience *</h3></spl-typography-title>
        <div id="exp-list"></div>
        <oc-button type="secondary" data-test="add-experience">
          <spl-button aria-label="Add experience entry" type="secondary">
            <button type="button" id="add-exp-btn">Add</button>
          </spl-button>
        </oc-button>
      </div>
    </oc-experience>

    <oc-education>
      <div data-test="education" class="form-section">
        <spl-typography-title data-test="section-title" variant="lg"><h3>Education *</h3></spl-typography-title>
        <div id="edu-list"></div>
        <oc-button type="secondary" data-test="add-education">
          <spl-button aria-label="Add education entry" type="secondary">
            <button type="button" id="add-edu-btn">Add</button>
          </spl-button>
        </oc-button>
      </div>
    </oc-education>
  </form>

  <script>
    function wireFlatpickr(inp) {
      function parseAndNormalize() {
        const v = (inp.value || '').trim();
        const m = v.match(/^(\\d{1,2})\\/(\\d{4})$/);
        const iso = v.match(/^(\\d{4})-(\\d{2})$/);
        if (m) {
          inp.value = m[2] + '-' + m[1].padStart(2, '0') + '-01';
        } else if (iso) {
          inp.value = iso[1] + '-' + iso[2] + '-01';
        }
      }
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') parseAndNormalize(); });
      inp.addEventListener('blur', parseAndNormalize);
    }

    function wireLocationAutocomplete(input, menu) {
      let timer = null;
      input.addEventListener('input', () => {
        clearTimeout(timer);
        const q = (input.value || '').trim().toLowerCase();
        if (q.length < 3) {
          menu.innerHTML = '';
          menu.style.display = 'none';
          input.setAttribute('aria-expanded', 'false');
          return;
        }
        menu.style.display = 'block';
        input.setAttribute('aria-expanded', 'true');
        timer = setTimeout(() => {
          if (q.includes('madrid')) {
            menu.innerHTML =
              '<spl-select-option value="ES_MD_CITY_madrid">' +
                '<spl-dropdown-item>' +
                  '<div class="c-spl-dropdown-item" role="option" aria-disabled="false" aria-selected="false">' +
                    '<spl-truncate title="Madrid, Community of Madrid, Spain">' +
                      '<spl-tooltip content="Madrid, Community of Madrid, Spain"><div role="tooltip">Tooltip</div></spl-tooltip>' +
                      'Madrid, Community of Madrid, Spain' +
                    '</spl-truncate>' +
                  '</div>' +
                '</spl-dropdown-item>' +
              '</spl-select-option>' +
              '<spl-select-option value="">' +
                '<spl-dropdown-item>' +
                  '<div class="c-spl-dropdown-item" role="option" aria-disabled="false" aria-selected="false">' +
                    '<spl-link-button onclick="return false;" type="default"><a href="">Cannot find your city? Click here to fill in manually</a></spl-link-button>' +
                  '</div>' +
                '</spl-dropdown-item>' +
              '</spl-select-option>';
            menu.querySelectorAll('spl-select-option').forEach((optHost) => {
              const val = optHost.getAttribute('value');
              if (!val) return;
              optHost.addEventListener('click', () => {
                input.value = 'Madrid, Community of Madrid, Spain';
                input.setAttribute('data-selected-code', val);
                input.setAttribute('aria-expanded', 'false');
                menu.style.display = 'none';
              });
            });
          }
        }, 120);
      });
    }

    let expIdx = 0;
    document.getElementById('add-exp-btn').addEventListener('click', () => {
      expIdx++;
      const wrap = document.createElement('div');
      const id = 'exp-' + expIdx;
      wrap.innerHTML =
        '<oc-experience-entry data-test="experience-entry">' +
          '<div data-test="experience-entry" class="entry entry--last">' +
            '<oc-experience-edit-form>' +
              '<div data-test="experience-edit-form" class="experience-edit-form">' +
                '<oc-job-title-autocomplete>' +
                  '<spl-autocomplete allowcustomvalues="" label="Title">' +
                    '<label for="' + id + '-title">Title *</label>' +
                    '<input id="' + id + '-title" type="text" role="combobox" aria-autocomplete="both" aria-haspopup="listbox" aria-expanded="false" aria-required="true">' +
                  '</spl-autocomplete>' +
                '</oc-job-title-autocomplete>' +
                '<oc-company-autocomplete>' +
                  '<spl-autocomplete allowcustomvalues="" label="Company">' +
                    '<label for="' + id + '-company">Company</label>' +
                    '<input id="' + id + '-company" type="text" role="combobox" aria-autocomplete="both" aria-haspopup="listbox" aria-expanded="false">' +
                  '</spl-autocomplete>' +
                '</oc-company-autocomplete>' +
                '<oc-datepicker data-test="experience-date-from">' +
                  '<spl-date-field type="month-year" label="From" required="true">' +
                    '<spl-date-picker><label for="' + id + '-from">From *</label>' +
                    '<input id="' + id + '-from" class="c-spl-input flatpickr-input" type="text" placeholder="Pick a date" aria-haspopup="grid" aria-required="true">' +
                    '</spl-date-picker>' +
                  '</spl-date-field>' +
                '</oc-datepicker>' +
                '<oc-datepicker data-test="experience-date-to">' +
                  '<spl-date-field type="month-year" label="To" required="true">' +
                    '<spl-date-picker><label for="' + id + '-to">To *</label>' +
                    '<input id="' + id + '-to" class="c-spl-input flatpickr-input" type="text" placeholder="Pick a date" aria-haspopup="grid" aria-required="true">' +
                    '</spl-date-picker>' +
                  '</spl-date-field>' +
                '</oc-datepicker>' +
              '</div>' +
            '</oc-experience-edit-form>' +
          '</div>' +
        '</oc-experience-entry>';
      document.getElementById('exp-list').appendChild(wrap);
      wireFlatpickr(document.getElementById(id + '-from'));
      wireFlatpickr(document.getElementById(id + '-to'));
    });

    let eduIdx = 0;
    document.getElementById('add-edu-btn').addEventListener('click', () => {
      eduIdx++;
      const wrap = document.createElement('div');
      const id = 'edu-' + eduIdx;
      // Intentionally mirror SmartRecruiters quirk: <oc-education-entry data-test="experience-entry">
      wrap.innerHTML =
        '<oc-education-entry data-test="experience-entry">' +
          '<div data-test="education-entry" class="entry entry--last">' +
            '<oc-education-edit-form>' +
              '<div data-test="education-edit-form" class="education-edit-form">' +
                '<oc-institution-autocomplete>' +
                  '<spl-autocomplete allowcustomvalues="" label="Institution">' +
                    '<label for="' + id + '-inst">Institution *</label>' +
                    '<input id="' + id + '-inst" type="text" role="combobox" aria-autocomplete="both" aria-haspopup="listbox" aria-expanded="false" aria-required="true">' +
                  '</spl-autocomplete>' +
                '</oc-institution-autocomplete>' +
                '<label for="' + id + '-major">Major</label><input id="' + id + '-major" type="text">' +
                '<label for="' + id + '-degree">Degree</label><input id="' + id + '-degree" type="text">' +
                '<oc-location-autocomplete>' +
                  '<spl-autocomplete label="School location">' +
                    '<label for="' + id + '-loc">School location</label>' +
                    '<input id="' + id + '-loc" type="text" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false" aria-controls="menu-' + id + '-loc">' +
                    '<div id="menu-' + id + '-loc" role="listbox" style="display:none"></div>' +
                  '</spl-autocomplete>' +
                '</oc-location-autocomplete>' +
                '<oc-datepicker data-test="education-date-from">' +
                  '<spl-date-field type="month-year" label="From">' +
                    '<spl-date-picker><label for="' + id + '-from">From</label>' +
                    '<input id="' + id + '-from" class="c-spl-input flatpickr-input" type="text" placeholder="Pick a date" aria-haspopup="grid">' +
                    '</spl-date-picker>' +
                  '</spl-date-field>' +
                '</oc-datepicker>' +
                '<oc-datepicker data-test="education-date-to">' +
                  '<spl-date-field type="month-year" label="To">' +
                    '<spl-date-picker><label for="' + id + '-to">To</label>' +
                    '<input id="' + id + '-to" class="c-spl-input flatpickr-input" type="text" placeholder="Pick a date" aria-haspopup="grid">' +
                    '</spl-date-picker>' +
                  '</spl-date-field>' +
                '</oc-datepicker>' +
              '</div>' +
            '</oc-education-edit-form>' +
          '</div>' +
        '</oc-education-entry>';
      document.getElementById('edu-list').appendChild(wrap);
      wireLocationAutocomplete(document.getElementById(id + '-loc'), document.getElementById('menu-' + id + '-loc'));
      wireFlatpickr(document.getElementById(id + '-from'));
      wireFlatpickr(document.getElementById(id + '-to'));
    });
  </script>
</body>
</html>`;

  const server = await createFixtureServer({ '/sr-repeatables': srRepeatableHtml });
  const browser = await launchExtensionBrowser();
  t.after(async () => {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  });

  await setTestProfileStorage(browser, {
    personal: { firstName: 'Alex', firstSurname: 'Garcia', email: 'alex.garcia@example.com' },
    location: { city: 'Madrid', province: 'Madrid', state: 'Community of Madrid', countryEn: 'Spain', countryEs: 'Espana', countryIso: 'ES' },
    experience: [
      { title: 'Senior Engineer', company: 'Acme Analytics', startMonth: '03', startYear: '2022', endMonth: '09', endYear: '2024' },
      { title: 'Junior Developer', company: 'Northstar Labs', startMonth: '01', startYear: '2020', endMonth: '02', endYear: '2022' }
    ],
    education: [
      { school: 'Universidad Complutense de Madrid', degree: 'Bachelor of Science', fieldOfStudy: 'Computer Science', startYear: '2016', endYear: '2020' }
    ],
    automation: { autoUploadResume: false, atsWaitTimeoutMs: 400, atsSettleMs: 150 }
  });

  const run = await runPopupAutofillOnUrl(browser, `${server.baseUrl}/sr-repeatables`, {
    waitForStoredCv: false,
    popupTimeoutMs: 45000
  });
  try {
    const state = await browser.cdp.evaluate(
      run.formSession,
      `({
        exp1Title: document.getElementById('exp-1-title')?.value || '',
        exp1Company: document.getElementById('exp-1-company')?.value || '',
        exp1From: document.getElementById('exp-1-from')?.value || '',
        exp1To: document.getElementById('exp-1-to')?.value || '',
        exp2Title: document.getElementById('exp-2-title')?.value || '',
        exp2Company: document.getElementById('exp-2-company')?.value || '',
        exp2From: document.getElementById('exp-2-from')?.value || '',
        exp2To: document.getElementById('exp-2-to')?.value || '',
        eduInst: document.getElementById('edu-1-inst')?.value || '',
        eduMajor: document.getElementById('edu-1-major')?.value || '',
        eduDegree: document.getElementById('edu-1-degree')?.value || '',
        eduLoc: document.getElementById('edu-1-loc')?.value || '',
        eduLocCode: document.getElementById('edu-1-loc')?.getAttribute('data-selected-code') || '',
        eduLocExpanded: document.getElementById('edu-1-loc')?.getAttribute('aria-expanded') || '',
        eduFrom: document.getElementById('edu-1-from')?.value || '',
        eduTo: document.getElementById('edu-1-to')?.value || ''
      })`
    );
    assert.equal(state.exp1Title, 'Senior Engineer');
    assert.equal(state.exp1Company, 'Acme Analytics');
    assert.equal(state.exp1From, '2022-03-01');
    assert.equal(state.exp1To, '2024-09-01');
    assert.equal(state.exp2Title, 'Junior Developer');
    assert.equal(state.exp2Company, 'Northstar Labs');
    assert.equal(state.exp2From, '2020-01-01');
    assert.equal(state.exp2To, '2022-02-01');
    assert.equal(state.eduInst, 'Universidad Complutense de Madrid');
    assert.equal(state.eduMajor, 'Computer Science');
    assert.equal(state.eduDegree, 'Bachelor of Science');
    assert.equal(state.eduLoc, 'Madrid, Community of Madrid, Spain');
    assert.equal(state.eduLocCode, 'ES_MD_CITY_madrid');
    assert.equal(state.eduLocExpanded, 'false');
    assert.equal(state.eduFrom, '2016-01-01');
    assert.equal(state.eduTo, '2020-01-01');
    assert.deepEqual(run.popupResult.pendingRequiredItems, []);
  } finally {
    await run.cleanup();
  }
});

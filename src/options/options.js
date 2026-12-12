(async function () {
  'use strict';

  const STORAGE_KEY = globalThis.JobAutofillProfile.STORAGE_KEY;
  const DEFAULT_PROFILE = globalThis.JobAutofillProfile.DEFAULT_PROFILE;
  const normalizeProfile = globalThis.JobAutofillProfile.normalizeProfile;

  const form = document.getElementById('profileForm');
  const rulesContainer = document.getElementById('rulesContainer');
  const addRuleBtn = document.getElementById('addRuleBtn');
  const saveStatus = document.getElementById('saveStatus');
  const resetDefaultsBtn = document.getElementById('resetDefaultsBtn');
  const exportBtn = document.getElementById('exportBtn');
  const importBtn = document.getElementById('importBtn');
  const importFile = document.getElementById('importFile');
  const testBridgeBtn = document.getElementById('testBridgeBtn');
  const bridgeTestStatus = document.getElementById('bridgeTestStatus');

  const FIELD_MAP = {
    personal: [
      'firstName', 'preferredName', 'middleName', 'pronouns',
      'firstSurname', 'secondSurname', 'useBothSurnamesInSingleField',
      'email', 'phoneCountryCode', 'phoneCountryNameEn', 'phoneCountryNameEs',
      'phoneNumber', 'phoneDefaultMode', 'linkedin', 'github', 'portfolio'
    ],
    location: [
      'countryEn', 'countryEs', 'countryIso', 'nationalityEn', 'nationalityEs',
      'autonomousCommunity', 'state', 'province', 'city',
      'postalCode', 'address', 'addressLine2'
    ],
    career: [
      'currentCompany', 'currentTitle', 'yearsOfExperience',
      'highestDegree', 'university', 'fieldOfStudy', 'graduationYear',
      'expectedDegree', 'expectedUniversity', 'expectedFieldOfStudy', 'expectedGraduationYear',
      'gpa', 'englishLevel', 'spanishLevel'
    ],
    screening: [
      'gender', 'authorizedToWork', 'requireSponsorship', 'willingToRelocate',
      'workMode', 'noticePeriod', 'salaryExpectation', 'referralSource',
      'workedBefore', 'over18', 'veteranStatus', 'disabilityStatus',
      'ethnicity', 'drivingLicense', 'nonCompeteAgreement', 'autoCheckPrivacyConsent'
    ],
    automation: [
      'correctParsedCoreFields', 'bridgeUrl', 'bridgeToken',
      'autoUploadResume', 'atsWaitTimeoutMs', 'atsSettleMs', 'enableSubmittedEvent'
    ]
  };

  function addRuleRow(pattern, answer) {
    const row = document.createElement('div');
    row.className = 'rule-row';

    const patInput = document.createElement('input');
    patInput.type = 'text';
    patInput.placeholder = 'palabras clave (ej. desired role|puesto deseado)';
    patInput.value = pattern || '';
    patInput.className = 'rule-pattern';

    const ansInput = document.createElement('input');
    ansInput.type = 'text';
    ansInput.placeholder = 'Respuesta';
    ansInput.value = answer || '';
    ansInput.className = 'rule-answer';

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn-remove';
    removeBtn.textContent = 'Eliminar';
    removeBtn.addEventListener('click', () => row.remove());

    row.appendChild(patInput);
    row.appendChild(ansInput);
    row.appendChild(removeBtn);
    rulesContainer.appendChild(row);
  }

  function populateForm(profile) {
    for (const [section, keys] of Object.entries(FIELD_MAP)) {
      for (const key of keys) {
        const el = document.getElementById(key);
        if (!el) continue;
        const val = profile[section][key];
        if (el.type === 'checkbox') {
          el.checked = Boolean(val);
        } else {
          el.value = val !== undefined && val !== null ? String(val) : '';
        }
      }
    }

    rulesContainer.innerHTML = '';
    const rules = Array.isArray(profile.customRules) ? profile.customRules : [];
    for (const r of rules) {
      addRuleRow(r.pattern, r.answer);
    }
  }

  function collectForm() {
    const result = { personal: {}, location: {}, career: {}, screening: {}, automation: {}, customRules: [] };
    for (const [section, keys] of Object.entries(FIELD_MAP)) {
      for (const key of keys) {
        const el = document.getElementById(key);
        if (!el) continue;
        if (el.type === 'checkbox') {
          result[section][key] = el.checked;
        } else if (el.type === 'number') {
          const parsed = Number(el.value);
          result[section][key] = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_PROFILE[section][key];
        } else {
          result[section][key] = el.value.trim();
        }
      }
    }

    const rows = rulesContainer.querySelectorAll('.rule-row');
    for (const row of rows) {
      const pattern = row.querySelector('.rule-pattern').value.trim();
      const answer = row.querySelector('.rule-answer').value.trim();
      if (pattern && answer) {
        result.customRules.push({ pattern, answer });
      }
    }
    return normalizeProfile(result);
  }

  async function loadProfile() {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    populateForm(normalizeProfile(data[STORAGE_KEY]));
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const profile = collectForm();
    await chrome.storage.local.set({ [STORAGE_KEY]: profile });
    saveStatus.textContent = 'Perfil guardado en el navegador.';
    setTimeout(() => { saveStatus.textContent = ''; }, 2500);
  });

  resetDefaultsBtn.addEventListener('click', async () => {
    const fresh = normalizeProfile(DEFAULT_PROFILE);
    await chrome.storage.local.set({ [STORAGE_KEY]: fresh });
    populateForm(fresh);
    saveStatus.textContent = 'Perfil restablecido por defecto.';
    setTimeout(() => { saveStatus.textContent = ''; }, 2500);
  });

  addRuleBtn.addEventListener('click', () => addRuleRow('', ''));

  if (testBridgeBtn) {
    testBridgeBtn.addEventListener('click', async () => {
      const profile = collectForm();
      await chrome.storage.local.set({ [STORAGE_KEY]: profile });
      bridgeTestStatus.textContent = 'Probando...';
      try {
        const res = await chrome.runtime.sendMessage({ type: 'BRIDGE_HEALTH' });
        if (res && res.ok) {
          bridgeTestStatus.textContent = 'Conectado al bridge local.';
        } else if (res && !res.configured) {
          bridgeTestStatus.textContent = 'Introduce una URL http://127.0.0.1:<puerto> valida.';
        } else {
          bridgeTestStatus.textContent = 'Sin respuesta del bridge local.';
        }
      } catch (err) {
        bridgeTestStatus.textContent = 'Error: ' + String(err && err.message ? err.message : err);
      }
    });
  }

  exportBtn.addEventListener('click', () => {
    const profile = collectForm();
    const blob = new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'job-autofill-profile.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  importBtn.addEventListener('click', () => importFile.click());

  importFile.addEventListener('change', async () => {
    const file = importFile.files && importFile.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = normalizeProfile(JSON.parse(text));
      await chrome.storage.local.set({ [STORAGE_KEY]: parsed });
      populateForm(parsed);
      saveStatus.textContent = 'Perfil importado y guardado.';
      setTimeout(() => { saveStatus.textContent = ''; }, 2500);
    } catch (err) {
      saveStatus.textContent = 'Error al importar JSON: ' + String(err.message || err);
    } finally {
      importFile.value = '';
    }
  });

  await loadProfile();
})();

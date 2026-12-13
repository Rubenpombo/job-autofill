(async function () {
  'use strict';

  const STORAGE_KEY = globalThis.JobAutofillProfile.STORAGE_KEY;
  const DEFAULT_PROFILE = globalThis.JobAutofillProfile.DEFAULT_PROFILE;
  const normalizeProfile = globalThis.JobAutofillProfile.normalizeProfile;

  const form = document.getElementById('profileForm');
  const rulesContainer = document.getElementById('rulesContainer');
  const addRuleBtn = document.getElementById('addRuleBtn');
  const experienceContainer = document.getElementById('experienceContainer');
  const addExpBtn = document.getElementById('addExpBtn');
  const educationContainer = document.getElementById('educationContainer');
  const addEduBtn = document.getElementById('addEduBtn');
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

  function createLabeledInput(labelText, className, placeholder, value, type) {
    const lbl = document.createElement('label');
    lbl.textContent = labelText;
    const inp = document.createElement(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') inp.type = type || 'text';
    else inp.rows = 2;
    inp.className = className;
    inp.placeholder = placeholder || '';
    inp.value = value || '';
    lbl.appendChild(inp);
    return lbl;
  }

  function addExperienceCard(entry) {
    const e = entry || {};
    const card = document.createElement('div');
    card.className = 'entry-card exp-card';

    card.appendChild(createLabeledInput('Puesto (Job Title)', 'exp-title', 'Ej. Software Engineer', e.title));
    card.appendChild(createLabeledInput('Empresa (Company)', 'exp-company', 'Ej. Acme Analytics', e.company));
    card.appendChild(createLabeledInput('Ubicacion (Location)', 'exp-location', 'Ej. Madrid, Spain', e.location));

    const currentLbl = document.createElement('label');
    currentLbl.className = 'checkbox-row';
    const currentCb = document.createElement('input');
    currentCb.type = 'checkbox';
    currentCb.className = 'exp-current';
    currentCb.checked = Boolean(e.current);
    const currentSpan = document.createElement('span');
    currentSpan.textContent = 'Trabajo actual (Currently work here)';
    currentLbl.appendChild(currentCb);
    currentLbl.appendChild(currentSpan);
    card.appendChild(currentLbl);

    card.appendChild(createLabeledInput('Mes inicio (01-12)', 'exp-start-month', 'Ej. 09', e.startMonth));
    card.appendChild(createLabeledInput('Ano inicio (YYYY)', 'exp-start-year', 'Ej. 2024', e.startYear));
    card.appendChild(createLabeledInput('Mes fin (01-12)', 'exp-end-month', 'Ej. 06', e.endMonth));
    card.appendChild(createLabeledInput('Ano fin (YYYY)', 'exp-end-year', 'Ej. 2026', e.endYear));

    const descLbl = createLabeledInput('Descripcion breve', 'exp-description', 'Resumen de responsabilidades', e.description, 'textarea');
    descLbl.classList.add('entry-full');
    card.appendChild(descLbl);

    const actions = document.createElement('div');
    actions.className = 'entry-actions';
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn-remove';
    removeBtn.textContent = 'Eliminar';
    removeBtn.addEventListener('click', () => card.remove());
    actions.appendChild(removeBtn);
    card.appendChild(actions);

    experienceContainer.appendChild(card);
  }

  function addEducationCard(entry) {
    const e = entry || {};
    const card = document.createElement('div');
    card.className = 'entry-card edu-card';

    card.appendChild(createLabeledInput('Universidad / Centro (School)', 'edu-school', 'Ej. University of Example', e.school));
    card.appendChild(createLabeledInput('Titulacion (Degree)', 'edu-degree', 'Ej. bachelors / masters / BSc', e.degree));
    card.appendChild(createLabeledInput('Area de estudio (Field of Study)', 'edu-field', 'Ej. Computer Science', e.fieldOfStudy));
    card.appendChild(createLabeledInput('Nota media (GPA)', 'edu-gpa', 'Ej. 8.5/10', e.gpa));
    card.appendChild(createLabeledInput('Ano inicio (YYYY)', 'edu-start-year', 'Ej. 2021', e.startYear));
    card.appendChild(createLabeledInput('Ano fin (YYYY)', 'edu-end-year', 'Ej. 2025', e.endYear));

    const actions = document.createElement('div');
    actions.className = 'entry-actions';
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn-remove';
    removeBtn.textContent = 'Eliminar';
    removeBtn.addEventListener('click', () => card.remove());
    actions.appendChild(removeBtn);
    card.appendChild(actions);

    educationContainer.appendChild(card);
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

    if (experienceContainer) {
      experienceContainer.innerHTML = '';
      const exps = Array.isArray(profile.experience) ? profile.experience : [];
      for (const exp of exps) addExperienceCard(exp);
    }

    if (educationContainer) {
      educationContainer.innerHTML = '';
      const edus = Array.isArray(profile.education) ? profile.education : [];
      for (const edu of edus) addEducationCard(edu);
    }
  }

  function collectForm() {
    const result = { personal: {}, location: {}, career: {}, screening: {}, automation: {}, experience: [], education: [], customRules: [] };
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

    if (experienceContainer) {
      for (const card of experienceContainer.querySelectorAll('.exp-card')) {
        const entry = {
          title: card.querySelector('.exp-title').value.trim(),
          company: card.querySelector('.exp-company').value.trim(),
          location: card.querySelector('.exp-location').value.trim(),
          startMonth: card.querySelector('.exp-start-month').value.trim(),
          startYear: card.querySelector('.exp-start-year').value.trim(),
          endMonth: card.querySelector('.exp-end-month').value.trim(),
          endYear: card.querySelector('.exp-end-year').value.trim(),
          current: card.querySelector('.exp-current').checked,
          description: card.querySelector('.exp-description').value.trim()
        };
        if (entry.title || entry.company) result.experience.push(entry);
      }
    }

    if (educationContainer) {
      for (const card of educationContainer.querySelectorAll('.edu-card')) {
        const entry = {
          school: card.querySelector('.edu-school').value.trim(),
          degree: card.querySelector('.edu-degree').value.trim(),
          fieldOfStudy: card.querySelector('.edu-field').value.trim(),
          startYear: card.querySelector('.edu-start-year').value.trim(),
          endYear: card.querySelector('.edu-end-year').value.trim(),
          gpa: card.querySelector('.edu-gpa').value.trim()
        };
        if (entry.school || entry.degree || entry.fieldOfStudy) result.education.push(entry);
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
  if (addExpBtn) addExpBtn.addEventListener('click', () => addExperienceCard({}));
  if (addEduBtn) addEduBtn.addEventListener('click', () => addEducationCard({}));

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

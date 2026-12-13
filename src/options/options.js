(async function () {
  'use strict';

  const STORAGE_KEY = globalThis.JobAutofillProfile.STORAGE_KEY;
  const RESUME_STORAGE_KEY = globalThis.JobAutofillProfile.RESUME_STORAGE_KEY;
  const MAX_STORED_RESUME_BYTES = globalThis.JobAutofillProfile.MAX_STORED_RESUME_BYTES || 5 * 1024 * 1024;
  const DEFAULT_PROFILE = globalThis.JobAutofillProfile.DEFAULT_PROFILE;
  const normalizeProfile = globalThis.JobAutofillProfile.normalizeProfile;
  const normalizeStoredResume = globalThis.JobAutofillProfile.normalizeStoredResume;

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
  const bridgeDetails = document.getElementById('bridgeDetails');
  const uploadResumeBtn = document.getElementById('uploadResumeBtn');
  const reparseResumeBtn = document.getElementById('reparseResumeBtn');
  const deleteResumeBtn = document.getElementById('deleteResumeBtn');
  const resumeUploadInput = document.getElementById('resumeUploadInput');
  const storedResumeBox = document.getElementById('storedResumeBox');
  const overwriteFromCvToggle = document.getElementById('overwriteFromCvToggle');
  const cvParseReport = document.getElementById('cvParseReport');

  const FIELD_LABELS = {
    'personal.firstName': 'Nombre',
    'personal.middleName': 'Segundo nombre',
    'personal.firstSurname': 'Primer apellido',
    'personal.secondSurname': 'Segundo apellido',
    'personal.email': 'Email',
    'personal.phoneCountryCode': 'Prefijo telefonico',
    'personal.phoneNumber': 'Telefono',
    'personal.phoneCountryNameEn': 'Pais telefono (EN)',
    'personal.phoneCountryNameEs': 'Pais telefono (ES)',
    'personal.linkedin': 'LinkedIn',
    'personal.github': 'GitHub',
    'personal.portfolio': 'Portfolio / Web',
    'location.city': 'Ciudad',
    'location.state': 'Region / Estado',
    'location.postalCode': 'Codigo postal',
    'location.countryEn': 'Pais (EN)',
    'location.countryEs': 'Pais (ES)',
    'location.countryIso': 'ISO pais',
    'career.currentCompany': 'Empresa actual',
    'career.currentTitle': 'Puesto actual',
    'career.yearsOfExperience': 'Anos de experiencia',
    'career.highestDegree': 'Nivel maximo completado',
    'career.university': 'Universidad',
    'career.fieldOfStudy': 'Especialidad',
    'career.graduationYear': 'Ano graduacion',
    'career.expectedDegree': 'Estudio esperado',
    'career.expectedUniversity': 'Universidad esperada',
    'career.expectedFieldOfStudy': 'Especialidad esperada',
    'career.expectedGraduationYear': 'Ano previsto',
    'career.gpa': 'Nota media / GPA',
    'career.englishLevel': 'Nivel de ingles',
    'career.spanishLevel': 'Nivel de espanol',
    experience: 'Historial laboral',
    education: 'Historial academico'
  };

  let currentStoredResume = null;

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

    if (bridgeDetails && profile.automation && profile.automation.bridgeUrl) {
      bridgeDetails.open = true;
    }
  }

  function bytesToBase64(bytes) {
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToBytes(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function formatBytes(size) {
    if (!Number.isFinite(size) || size <= 0) return '0 KB';
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
    return `${(size / (1024 * 1024)).toFixed(2)} MB`;
  }

  function renderStoredResume(stored) {
    currentStoredResume = stored || null;
    if (!storedResumeBox) return;
    if (!currentStoredResume) {
      storedResumeBox.textContent = 'No hay ningun CV guardado todavia.';
      storedResumeBox.className = 'cv-status-box muted';
      if (uploadResumeBtn) uploadResumeBtn.textContent = 'Subir CV';
      if (reparseResumeBtn) reparseResumeBtn.classList.add('hidden');
      if (deleteResumeBtn) deleteResumeBtn.classList.add('hidden');
      return;
    }
    const dateTxt = currentStoredResume.updatedAt
      ? new Date(currentStoredResume.updatedAt).toLocaleDateString()
      : '';
    storedResumeBox.textContent = `CV guardado: ${currentStoredResume.filename} (${formatBytes(currentStoredResume.size)})${dateTxt ? ' - ' + dateTxt : ''}`;
    storedResumeBox.className = 'cv-status-box has-file';
    if (uploadResumeBtn) uploadResumeBtn.textContent = 'Cambiar CV';
    if (reparseResumeBtn) reparseResumeBtn.classList.remove('hidden');
    if (deleteResumeBtn) deleteResumeBtn.classList.remove('hidden');
  }

  function showCvReport(message, variant) {
    if (!cvParseReport) return;
    cvParseReport.textContent = message;
    cvParseReport.className = 'cv-report' + (variant ? ' ' + variant : '');
  }

  function highlightAppliedFields(appliedFields) {
    for (const el of form.querySelectorAll('.field-autofilled')) {
      el.classList.remove('field-autofilled');
    }
    for (const fieldPath of appliedFields || []) {
      const parts = fieldPath.split('.');
      const id = parts.length === 2 ? parts[1] : '';
      if (!id) continue;
      const el = document.getElementById(id);
      if (el) el.classList.add('field-autofilled');
    }
  }

  async function runCvParseAndApply(bytes, filename, mimeType) {
    const parser = globalThis.JobAutofillCvParser;
    if (!parser || typeof parser.parseResumeFile !== 'function') {
      showCvReport('CV guardado correctamente, pero el analizador local no esta disponible.', 'warn');
      return;
    }

    try {
      const parsed = await parser.parseResumeFile(bytes, filename, mimeType);
      const currentProfile = collectForm();
      const overwrite = Boolean(overwriteFromCvToggle && overwriteFromCvToggle.checked);
      const merged = parser.mergeParsedCvIntoProfile(currentProfile, parsed.patch, { overwrite });

      await chrome.storage.local.set({ [STORAGE_KEY]: merged.profile });
      populateForm(merged.profile);
      highlightAppliedFields(merged.appliedFields);

      if (merged.appliedFields.length > 0) {
        const readable = merged.appliedFields
          .map((k) => FIELD_LABELS[k] || k)
          .slice(0, 14);
        const extra = merged.appliedFields.length > 14 ? ` (+${merged.appliedFields.length - 14} mas)` : '';
        showCvReport(
          `CV guardado y analizado localmente. Campos rellenados con alta certeza (${merged.appliedFields.length}): ${readable.join(', ')}${extra}. Revisa los campos marcados en verde y completa el resto (visado, preferencias, etc.).`,
          ''
        );
      } else if (merged.skippedFields.length > 0) {
        showCvReport(
          `CV guardado (${filename}). Los ${merged.skippedFields.length} campos detectados ya estaban rellenos en tu perfil (activa "Sobrescribir" si quieres reemplazarlos).`,
          'warn'
        );
      } else {
        showCvReport(
          `CV guardado (${filename}) para adjuntarlo en las ofertas, pero no se pudo extraer texto estructurado automaticamente (por ejemplo, si el PDF es una imagen escaneada). Puedes rellenar tus datos manualmente abajo.`,
          'warn'
        );
      }
    } catch (err) {
      showCvReport(
        `CV guardado (${filename}), pero hubo un error al extraer datos automaticamente: ${String(err && err.message ? err.message : err)}`,
        'warn'
      );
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
    const data = await chrome.storage.local.get([STORAGE_KEY, RESUME_STORAGE_KEY]);
    populateForm(normalizeProfile(data[STORAGE_KEY]));
    renderStoredResume(normalizeStoredResume(data[RESUME_STORAGE_KEY]));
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

  if (uploadResumeBtn && resumeUploadInput) {
    uploadResumeBtn.addEventListener('click', () => resumeUploadInput.click());

    resumeUploadInput.addEventListener('change', async () => {
      const file = resumeUploadInput.files && resumeUploadInput.files[0];
      if (!file) return;
      try {
        if (file.size > MAX_STORED_RESUME_BYTES) {
          showCvReport(
            `El archivo supera el limite de ${formatBytes(MAX_STORED_RESUME_BYTES)} para almacenamiento local del navegador. Comprime el PDF e intentalo de nuevo.`,
            'error'
          );
          return;
        }
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const stored = normalizeStoredResume({
          filename: file.name || 'resume.pdf',
          mimeType: file.type || (file.name.toLowerCase().endsWith('.docx')
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : file.name.toLowerCase().endsWith('.txt')
              ? 'text/plain'
              : 'application/pdf'),
          size: bytes.byteLength,
          updatedAt: new Date().toISOString(),
          bytesBase64: bytesToBase64(bytes)
        });
        await chrome.storage.local.set({ [RESUME_STORAGE_KEY]: stored });
        renderStoredResume(stored);
        await runCvParseAndApply(bytes, stored.filename, stored.mimeType);
      } catch (err) {
        showCvReport('Error al guardar el CV: ' + String(err && err.message ? err.message : err), 'error');
      } finally {
        resumeUploadInput.value = '';
      }
    });
  }

  if (reparseResumeBtn) {
    reparseResumeBtn.addEventListener('click', async () => {
      if (!currentStoredResume || !currentStoredResume.bytesBase64) return;
      const bytes = base64ToBytes(currentStoredResume.bytesBase64);
      await runCvParseAndApply(bytes, currentStoredResume.filename, currentStoredResume.mimeType);
    });
  }

  if (deleteResumeBtn) {
    deleteResumeBtn.addEventListener('click', async () => {
      await chrome.storage.local.remove(RESUME_STORAGE_KEY);
      renderStoredResume(null);
      showCvReport('CV guardado eliminado del almacenamiento local.', 'warn');
    });
  }

  await loadProfile();
})();

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { DEFAULT_PROFILE, normalizeProfile, normalizeStoredResume } = require('../src/core/profile.js');
const engine = require('../src/core/engine.js');
const cvParser = require('../src/core/cv_parser.js');

const sampleProfile = normalizeProfile({
  personal: {
    firstName: 'Alex',
    preferredName: 'Alex',
    middleName: '',
    firstSurname: 'García',
    secondSurname: 'López',
    useBothSurnamesInSingleField: true,
    email: 'alex.garcia@example.com',
    phoneCountryCode: '+34',
    phoneCountryNameEn: 'Spain',
    phoneCountryNameEs: 'España',
    phoneNumber: '600123456',
    phoneDefaultMode: 'auto',
    linkedin: 'https://www.linkedin.com/in/alex-garcia-example',
    github: 'https://github.com/alex-example',
    portfolio: 'https://alex-example.dev',
    pronouns: 'he_him'
  },
  location: {
    countryEn: 'Spain',
    countryEs: 'España',
    countryIso: 'ES',
    nationalityEn: 'Spanish',
    nationalityEs: 'Española',
    autonomousCommunity: 'Comunidad de Madrid',
    state: 'Madrid',
    province: 'Madrid',
    city: '',
    postalCode: '',
    address: '',
    addressLine2: ''
  },
  career: {
    currentCompany: 'Acme Analytics',
    currentTitle: 'Software Engineer',
    yearsOfExperience: '2',
    highestDegree: 'bachelors',
    university: 'University of Madrid',
    fieldOfStudy: 'Data Science and Engineering',
    graduationYear: '2025',
    expectedDegree: 'masters',
    expectedUniversity: 'Open University (OU)',
    expectedFieldOfStudy: 'Cybersecurity and Privacy',
    expectedGraduationYear: '2027',
    gpa: '8.0',
    englishLevel: 'C1',
    spanishLevel: 'Native'
  },
  screening: {
    gender: 'male',
    authorizedToWork: 'yes',
    requireSponsorship: 'no',
    willingToRelocate: 'yes',
    workMode: 'hybrid',
    noticePeriod: '2 weeks',
    salaryExpectation: '',
    referralSource: 'LinkedIn',
    workedBefore: 'no',
    over18: 'yes',
    veteranStatus: 'no',
    disabilityStatus: 'no',
    ethnicity: 'prefer_not_to_say',
    drivingLicense: 'yes',
    nonCompeteAgreement: 'no',
    autoCheckPrivacyConsent: true
  },
  customRules: [
    {
      pattern: 'desired role|target role|puesto deseado',
      answer: 'Software Engineer'
    }
  ]
});

test('Default profile has no personal data and leaves sensitive fields empty', () => {
  assert.equal(DEFAULT_PROFILE.personal.firstName, '');
  assert.equal(DEFAULT_PROFILE.personal.firstSurname, '');
  assert.equal(DEFAULT_PROFILE.personal.secondSurname, '');
  assert.equal(DEFAULT_PROFILE.personal.email, '');
  assert.equal(DEFAULT_PROFILE.personal.phoneNumber, '');
  assert.equal(DEFAULT_PROFILE.personal.linkedin, '');
  assert.equal(DEFAULT_PROFILE.personal.github, '');
  assert.equal(DEFAULT_PROFILE.personal.portfolio, '');
  assert.equal(DEFAULT_PROFILE.career.currentCompany, '');
  assert.equal(DEFAULT_PROFILE.career.university, '');
  assert.equal(DEFAULT_PROFILE.career.englishLevel, '');
  assert.equal(DEFAULT_PROFILE.career.spanishLevel, '');
  assert.equal(DEFAULT_PROFILE.personal.pronouns, '');
  assert.equal(DEFAULT_PROFILE.screening.gender, '');
  assert.equal(DEFAULT_PROFILE.screening.authorizedToWork, '');
  assert.equal(DEFAULT_PROFILE.screening.requireSponsorship, '');
  assert.equal(DEFAULT_PROFILE.screening.veteranStatus, '');
  assert.equal(DEFAULT_PROFILE.screening.disabilityStatus, '');
  assert.equal(DEFAULT_PROFILE.screening.ethnicity, '');
  assert.equal(DEFAULT_PROFILE.screening.autoCheckPrivacyConsent, false);

  const emptyProfile = normalizeProfile(DEFAULT_PROFILE);
  assert.equal(engine.resolveFieldValue('pronouns', emptyProfile, { tagName: 'select', label: 'Pronouns' }).value, '');
  assert.deepEqual(engine.resolveFieldValue('pronouns', emptyProfile, { tagName: 'select', label: 'Pronouns' }).optionCandidates, []);
  assert.equal(engine.resolveFieldValue('gender', emptyProfile, { tagName: 'select', label: 'Gender' }).value, '');
  assert.deepEqual(engine.resolveFieldValue('gender', emptyProfile, { tagName: 'select', label: 'Gender' }).optionCandidates, []);
  assert.equal(engine.resolveFieldValue('veteranStatus', emptyProfile, { tagName: 'select', label: 'Veteran status' }).value, '');
  assert.deepEqual(engine.resolveFieldValue('veteranStatus', emptyProfile, { tagName: 'select', label: 'Veteran status' }).optionCandidates, []);
  assert.equal(engine.resolveFieldValue('disabilityStatus', emptyProfile, { tagName: 'select', label: 'Disability status' }).value, '');
  assert.deepEqual(engine.resolveFieldValue('disabilityStatus', emptyProfile, { tagName: 'select', label: 'Disability status' }).optionCandidates, []);
  assert.equal(engine.resolveFieldValue('ethnicity', emptyProfile, { tagName: 'select', label: 'Race / Ethnicity' }).value, '');
  assert.deepEqual(engine.resolveFieldValue('ethnicity', emptyProfile, { tagName: 'select', label: 'Race / Ethnicity' }).optionCandidates, []);
  assert.equal(engine.resolveFieldValue('authorizedToWork', emptyProfile, { tagName: 'select', label: 'Authorized to work?' }).value, '');
  assert.equal(engine.resolveFieldValue('requireSponsorship', emptyProfile, { tagName: 'select', label: 'Require sponsorship?' }).value, '');
  assert.equal(engine.resolveFieldValue('privacyConsent', emptyProfile, { tagName: 'input', type: 'checkbox', label: 'I accept the Privacy Policy' }).checked, false);
  assert.equal(engine.resolveFieldValue('privacyConsent', emptyProfile, { tagName: 'select', label: 'Do you accept our Privacy Policy?' }).value, '');
  assert.equal(engine.resolveFieldValue('englishLevel', emptyProfile, { tagName: 'select', label: 'English' }).value, '');
  assert.equal(engine.resolveFieldValue('spanishLevel', emptyProfile, { tagName: 'select', label: 'Spanish' }).value, '');
  assert.equal(engine.resolveFieldValue('languages', emptyProfile, { tagName: 'select', label: 'Languages' }).value, '');
  assert.equal(engine.resolveFieldValue('nativeLanguage', emptyProfile, { tagName: 'select', label: 'Native Language' }).value, '');
  assert.equal(engine.resolveFieldValue('nativeEnglishCheck', emptyProfile, { tagName: 'select', label: 'Native English Speaker?' }).value, '');
  assert.equal(engine.resolveFieldValue('languageFluentYes', emptyProfile, { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language' }).checked, false);
  assert.equal(engine.resolveFieldValue('phoneCountryCode', emptyProfile, { tagName: 'select', label: 'Country Phone Code' }).value, '');
});

test('Name topology: single full name field', () => {
  const fields = [{ tagName: 'input', type: 'text', label: 'Full Name *' }];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, ['fullName']);
  const res = engine.resolveFieldValue(kinds[0], sampleProfile, fields[0]);
  assert.equal(res.value, 'Alex García López');
});

test('Name topology: lone generic Nombre resolves to fullName', () => {
  const fields = [{ tagName: 'input', type: 'text', label: 'Nombre' }];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, ['fullName']);
  assert.equal(engine.resolveFieldValue(kinds[0], sampleProfile, fields[0]).value, 'Alex García López');
});

test('Name topology: First Name + Middle Name + Last Name (US ATS)', () => {
  const fields = [
    { tagName: 'input', type: 'text', label: 'First Name' },
    { tagName: 'input', type: 'text', label: 'Middle Name' },
    { tagName: 'input', type: 'text', label: 'Last Name' }
  ];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, ['firstName', 'middleName', 'lastName']);
  assert.equal(engine.resolveFieldValue(kinds[0], sampleProfile, fields[0]).value, 'Alex');
  assert.equal(engine.resolveFieldValue(kinds[1], sampleProfile, fields[1]).value, '');
  assert.equal(engine.resolveFieldValue(kinds[2], sampleProfile, fields[2]).value, 'García López');
});

test('Name topology: Nombre + Primer apellido + Segundo apellido (ES ATS)', () => {
  const fields = [
    { tagName: 'input', type: 'text', label: 'Nombre' },
    { tagName: 'input', type: 'text', label: 'Primer apellido' },
    { tagName: 'input', type: 'text', label: 'Segundo apellido' }
  ];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, ['firstName', 'firstSurname', 'secondSurname']);
  assert.equal(engine.resolveFieldValue(kinds[0], sampleProfile, fields[0]).value, 'Alex');
  assert.equal(engine.resolveFieldValue(kinds[1], sampleProfile, fields[1]).value, 'García');
  assert.equal(engine.resolveFieldValue(kinds[2], sampleProfile, fields[2]).value, 'López');
});

test('Phone formatting: auto with adjacent country code strips +34', () => {
  const field = {
    tagName: 'input',
    type: 'tel',
    label: 'Phone Number',
    hasAdjacentCountryCode: true
  };
  assert.equal(engine.formatPhone(sampleProfile, field, {}), '600 123 456');
});

test('Phone formatting: auto with maxlength=9 outputs 9 compact digits', () => {
  const field = {
    tagName: 'input',
    type: 'tel',
    label: 'Telefono movil',
    maxLength: 9,
    hasAdjacentCountryCode: false
  };
  assert.equal(engine.formatPhone(sampleProfile, field, {}), '600123456');
});

test('Phone formatting: auto with + placeholder includes +34', () => {
  const field = {
    tagName: 'input',
    type: 'tel',
    label: 'Mobile Phone',
    placeholder: '+34 600 000 000',
    hasAdjacentCountryCode: false
  };
  assert.equal(engine.formatPhone(sampleProfile, field, {}), '+34 600 123 456');
});

test('Location granularities: single location, community, province, city fallback, nationality', () => {
  const fields = [
    { tagName: 'input', type: 'text', label: 'Current Location' },
    { tagName: 'input', type: 'text', label: 'Ubicacion actual' },
    { tagName: 'select', label: 'Comunidad Autonoma' },
    { tagName: 'input', type: 'text', label: 'Provincia' },
    { tagName: 'input', type: 'text', label: 'City' },
    { tagName: 'input', type: 'text', label: 'Nationality' }
  ];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, ['location', 'location', 'autonomousCommunity', 'province', 'city', 'nationality']);

  assert.equal(engine.resolveFieldValue('location', sampleProfile, fields[0]).value, 'Madrid, Spain');
  assert.equal(engine.resolveFieldValue('location', sampleProfile, fields[1]).value, 'Madrid, España');

  const comRes = engine.resolveFieldValue('autonomousCommunity', sampleProfile, fields[2]);
  const pickedCom = engine.pickBestOption(
    [
      { value: 'vc', text: 'Comunidad Valenciana' },
      { value: 'md', text: 'Comunidad de Madrid' }
    ],
    comRes.optionCandidates
  );
  assert.equal(pickedCom.value, 'md');

  assert.equal(engine.resolveFieldValue('province', sampleProfile, fields[3]).value, 'Madrid');
  assert.equal(engine.resolveFieldValue('city', sampleProfile, fields[4]).value, 'Madrid');
  assert.equal(engine.resolveFieldValue('nationality', sampleProfile, fields[5]).value, 'Spanish');
});

test('Career, education and languages match properly', () => {
  const fields = [
    { tagName: 'input', type: 'text', label: 'Current Company' },
    { tagName: 'input', type: 'text', label: 'Current Title' },
    { tagName: 'input', type: 'text', label: 'University' },
    { tagName: 'select', label: 'Highest Degree' },
    { tagName: 'select', label: 'English Proficiency' }
  ];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, ['currentCompany', 'currentTitle', 'university', 'highestDegree', 'englishLevel']);

  assert.equal(engine.resolveFieldValue('currentCompany', sampleProfile, fields[0]).value, 'Acme Analytics');
  assert.equal(engine.resolveFieldValue('currentTitle', sampleProfile, fields[1]).value, 'Software Engineer');
  assert.equal(engine.resolveFieldValue('university', sampleProfile, fields[2]).value, 'University of Madrid');

  const degRes = engine.resolveFieldValue('highestDegree', sampleProfile, fields[3]);
  const pickedDeg = engine.pickBestOption(
    [
      { value: 'hs', text: 'High School' },
      { value: 'bs', text: "Bachelor's Degree" },
      { value: 'ms', text: "Master's Degree" }
    ],
    degRes.optionCandidates
  );
  assert.equal(pickedDeg.value, 'bs');

  const engRes = engine.resolveFieldValue('englishLevel', sampleProfile, fields[4]);
  const pickedEng = engine.pickBestOption(
    [
      { value: 'b1', text: 'B1 - Intermediate' },
      { value: 'c1', text: 'C1 - Advanced / Fluent' }
    ],
    engRes.optionCandidates
  );
  assert.equal(pickedEng.value, 'c1');
});

test('EEO dropdowns: Gender, Veteran, Disability, Sponsorship, Work Auth', () => {
  const fields = [
    { tagName: 'select', label: 'Gender' },
    { tagName: 'select', label: 'Protected Veteran Status' },
    { tagName: 'select', label: 'Voluntary Self-Identification of Disability' },
    { tagName: 'select', label: 'Are you legally authorized to work in Spain?' },
    { tagName: 'select', label: 'Will you now or in the future require visa sponsorship?' }
  ];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, ['gender', 'veteranStatus', 'disabilityStatus', 'authorizedToWork', 'requireSponsorship']);

  const vetRes = engine.resolveFieldValue('veteranStatus', sampleProfile, fields[1]);
  const pickedVet = engine.pickBestOption(
    [
      { value: 'y', text: 'I identify as one or more of the classifications of protected veteran' },
      { value: 'n', text: 'I am not a protected veteran' }
    ],
    vetRes.optionCandidates
  );
  assert.equal(pickedVet.value, 'n');

  const disRes = engine.resolveFieldValue('disabilityStatus', sampleProfile, fields[2]);
  const pickedDis = engine.pickBestOption(
    [
      { value: 'y', text: 'Yes, I have a disability' },
      { value: 'n', text: 'No, I do not have a disability' }
    ],
    disRes.optionCandidates
  );
  assert.equal(pickedDis.value, 'n');
});

test('Safety: ignores password, captcha, marketing newsletter checkboxes', () => {
  const fields = [
    { tagName: 'input', type: 'password', label: 'Password' },
    { tagName: 'input', type: 'text', label: 'Enter CAPTCHA code' },
    { tagName: 'input', type: 'checkbox', label: 'Subscribe to our marketing newsletter' },
    { tagName: 'input', type: 'checkbox', label: 'I accept the Privacy Policy and GDPR terms' }
  ];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, [null, null, null, 'privacyConsent']);
});

test('Non-compete, non-solicitation, confidentiality agreement screening (EN/ES) and follow-up guard', () => {
  const fields = [
    {
      tagName: 'select',
      label: 'Do you have any non-compete, non-solicitation, confidentiality, or other agreement(s) that may limit your ability to perform the duties of the position for which you are applying?'
    },
    {
      tagName: 'textarea',
      label: 'If yes, please explain your non-compete or confidentiality agreement'
    },
    {
      tagName: 'input',
      type: 'radio',
      label: 'Tienes algun pacto de no competencia o exclusividad laboral?'
    }
  ];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, ['nonCompeteAgreement', 'customCheck', 'nonCompeteAgreement']);

  const res = engine.resolveFieldValue(kinds[0], sampleProfile, fields[0]);
  assert.equal(res.value, 'No');
  const picked = engine.pickBestOption(
    [
      { value: '', text: 'Select Yes or No' },
      { value: 'yes', text: 'Yes' },
      { value: 'no', text: 'No' }
    ],
    res.optionCandidates
  );
  assert.equal(picked.value, 'no');

  // Conditional follow-up textarea has no custom rule -> stays null
  assert.equal(engine.resolveFieldValue(kinds[1], sampleProfile, fields[1]), null);
});

test('Pronouns: text inputs and all dropdown/checkbox option formats (him, He/him, He/Him/His, He-Him, El)', () => {
  const enText = { tagName: 'input', type: 'text', label: 'Pronouns' };
  const esText = { tagName: 'input', type: 'text', label: 'Pronombres' };
  const esWithHint = { tagName: 'input', type: 'text', label: 'Pronombres', placeholder: 'ej. He/Him, She/Her' };
  const followUp = { tagName: 'input', type: 'text', label: 'If you selected Self-describe for pronouns, please specify' };

  const kinds = engine.resolveFormClassifications([enText, esText, esWithHint, followUp]);
  assert.deepEqual(kinds, ['pronouns', 'pronouns', 'pronouns', 'customCheck']);

  assert.equal(engine.resolveFieldValue('pronouns', sampleProfile, enText).value, 'He/Him');
  assert.equal(engine.resolveFieldValue('pronouns', sampleProfile, esText).value, 'Él');
  assert.equal(engine.resolveFieldValue('pronouns', sampleProfile, esWithHint).value, 'He/Him');
  assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, followUp), null);

  const candidates = engine.resolveFieldValue('pronouns', sampleProfile, enText).optionCandidates;

  assert.equal(
    engine.pickBestOption(
      [{ value: '1', text: 'She/Her' }, { value: '2', text: 'him' }, { value: '3', text: 'Them' }],
      candidates
    ).value,
    '2'
  );
  assert.equal(
    engine.pickBestOption(
      [{ value: 'a', text: 'She/her' }, { value: 'b', text: 'He/him' }, { value: 'c', text: 'They/them' }],
      candidates
    ).value,
    'b'
  );
  assert.equal(
    engine.pickBestOption(
      [{ value: 'a', text: 'He / Him / His' }, { value: 'b', text: 'She / Her / Hers' }],
      candidates
    ).value,
    'a'
  );
  assert.equal(
    engine.pickBestOption(
      [{ value: 'a', text: 'He-Him' }, { value: 'b', text: 'She-Her' }],
      candidates
    ).value,
    'a'
  );
  assert.equal(
    engine.pickBestOption(
      [{ value: 'a', text: 'Ella' }, { value: 'b', text: 'Él' }],
      candidates
    ).value,
    'b'
  );

  // Multi-select checkbox groups
  const groupedMatches = engine.pickMatchingOptions(
    [{ value: 'he_him', text: 'He/Him' }, { value: 'he_they', text: 'He/They' }, { value: 'she_her', text: 'She/Her' }],
    candidates
  );
  assert.deepEqual(groupedMatches.map((m) => m.value), ['he_him']);

  const tokenMatches = engine.pickMatchingOptions(
    [{ value: 'he', text: 'He' }, { value: 'him', text: 'Him' }, { value: 'she', text: 'She' }, { value: 'her', text: 'Her' }],
    candidates
  );
  assert.deepEqual(tokenMatches.map((m) => m.value), ['he', 'him']);
});

test('Regression guards: male vs female, without sponsorship, false-positive words, graduation year, phone device type', () => {
  // Gender male must not match "Woman / Female"
  const genderRes = engine.resolveFieldValue('gender', sampleProfile, { tagName: 'select', label: 'Gender' });
  const pickedGender = engine.pickBestOption(
    [
      { value: 'f', text: 'Woman / Female' },
      { value: 'm', text: 'Man / Male' }
    ],
    genderRes.optionCandidates
  );
  assert.equal(pickedGender.value, 'm');

  // She/Her must not match "Other" or "Prefer not to say"
  const sheRes = engine.resolveFieldValue('pronouns', normalizeProfile({ personal: { pronouns: 'she_her' } }), { tagName: 'select', label: 'Pronouns' });
  assert.equal(
    engine.pickBestOption(
      [{ value: 'o', text: 'Other' }, { value: 'p', text: 'Prefer not to say' }, { value: 's', text: 'She/Her' }],
      sheRes.optionCandidates
    ).value,
    's'
  );

  const fields = [
    { tagName: 'select', label: 'Are you legally authorized to work in Spain without visa sponsorship?' },
    { tagName: 'textarea', label: 'Describe your GCP experience' },
    { tagName: 'textarea', label: 'Please state why you want to join our team' },
    { tagName: 'input', type: 'text', label: 'Capacity for weekly hours' },
    { tagName: 'input', type: 'text', label: 'University Graduation Year' },
    { tagName: 'input', type: 'text', label: 'Employee Referrer Name' },
    { tagName: 'select', label: 'Phone Device Type' },
    { tagName: 'select', label: 'Do you accept our Privacy Policy?' }
  ];
  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, [
    'authorizedToWork',
    'customCheck',
    'customCheck',
    'customCheck',
    'graduationYear',
    'customCheck',
    'phoneDeviceType',
    'privacyConsent'
  ]);

  const dateNotice = engine.resolveFieldValue('noticePeriod', sampleProfile, {
    tagName: 'input',
    type: 'date',
    label: 'Available Start Date'
  });
  assert.match(dateNotice.value, /^\d{4}-\d{2}-\d{2}$/);
});

test('Links topology: GitHub URL vs Portfolio URL vs Other website (avoid duplicating portfolio)', () => {
  const fieldsWithPortfolio = [
    { tagName: 'input', type: 'url', label: 'LinkedIn URL' },
    { tagName: 'input', type: 'url', label: 'GitHub URL' },
    { tagName: 'input', type: 'url', label: 'Portfolio URL' },
    { tagName: 'input', type: 'url', label: 'Other website' }
  ];
  const kinds = engine.resolveFormClassifications(fieldsWithPortfolio);
  assert.deepEqual(kinds, ['linkedin', 'github', 'portfolio', 'customCheck']);
  assert.equal(engine.resolveFieldValue(kinds[1], sampleProfile, fieldsWithPortfolio[1]).value, 'https://github.com/alex-example');
  assert.equal(engine.resolveFieldValue(kinds[2], sampleProfile, fieldsWithPortfolio[2]).value, 'https://alex-example.dev');
  assert.equal(engine.resolveFieldValue(kinds[3], sampleProfile, fieldsWithPortfolio[3]), null);

  // If there is no Portfolio/Website field, Other website falls back to portfolio
  const fieldsWithoutPortfolio = [
    { tagName: 'input', type: 'url', label: 'GitHub URL' },
    { tagName: 'input', type: 'url', label: 'Other website' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(fieldsWithoutPortfolio), ['github', 'portfolio']);

  // Employer/Company website must not be filled with personal portfolio
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'input', type: 'url', label: 'Company Website' }),
    'customCheck'
  );
});

test('Combined GitHub or Portfolio field prioritizes portfolio, while separate/single fields keep existing behavior', () => {
  const combinedCases = [
    { tagName: 'input', type: 'url', label: 'Link to the GitHub or Portfolio' },
    { tagName: 'input', type: 'url', label: 'GitHub or Portfolio' },
    { tagName: 'input', type: 'url', label: 'GitHub / Portfolio' },
    { tagName: 'input', type: 'url', label: 'Portfolio or GitHub' },
    { tagName: 'input', type: 'url', label: 'GitHub o Portafolio' },
    { tagName: 'input', type: 'url', label: 'GitHub or Personal Website' },
    { tagName: 'input', type: 'url', label: 'GitHub / Website' }
  ];

  for (const field of combinedCases) {
    const kinds = engine.resolveFormClassifications([field]);
    assert.deepEqual(kinds, ['portfolioOrGithub'], `Expected portfolioOrGithub for ${field.label}`);
    assert.equal(
      engine.resolveFieldValue(kinds[0], sampleProfile, field).value,
      'https://alex-example.dev',
      `Expected portfolio URL for ${field.label}`
    );
  }

  // Fallback to GitHub if portfolio is empty in profile
  const noPortfolioProfile = normalizeProfile(Object.assign({}, sampleProfile, {
    personal: Object.assign({}, sampleProfile.personal, { portfolio: '' })
  }));
  assert.equal(
    engine.resolveFieldValue('portfolioOrGithub', noPortfolioProfile, combinedCases[0]).value,
    'https://github.com/alex-example'
  );

  // Combined field + Other website must not duplicate portfolio
  assert.deepEqual(
    engine.resolveFormClassifications([
      { tagName: 'input', type: 'url', label: 'Link to the GitHub or Portfolio' },
      { tagName: 'input', type: 'url', label: 'Other website' }
    ]),
    ['portfolioOrGithub', 'customCheck']
  );

  // Single GitHub field (including "GitHub Website") and separate GitHub + Portfolio stay unchanged
  const soloGithub = { tagName: 'input', type: 'url', label: 'GitHub Website' };
  assert.equal(engine.classifyFieldRaw(soloGithub), 'github');
  assert.equal(engine.resolveFieldValue('github', sampleProfile, soloGithub).value, 'https://github.com/alex-example');

  const soloPortfolio = { tagName: 'input', type: 'url', label: 'Portfolio URL' };
  assert.equal(engine.classifyFieldRaw(soloPortfolio), 'portfolio');
  assert.equal(engine.resolveFieldValue('portfolio', sampleProfile, soloPortfolio).value, 'https://alex-example.dev');
});

test('Language Skill(s), Languages, Spanish (Native) and English (C1) across inputs, selects, checkboxes, and paired rows', () => {
  // 1. Standalone text / textarea fields for Language Skill(s) / Languages / Idiomas
  const textFields = [
    { tagName: 'input', type: 'text', label: 'Language Skill(s)' },
    { tagName: 'textarea', label: 'Languages spoken' },
    { tagName: 'input', type: 'text', label: 'Idiomas' },
    { tagName: 'input', type: 'text', label: 'Programming Languages' }
  ];
  assert.deepEqual(
    engine.resolveFormClassifications(textFields),
    ['languages', 'languages', 'languages', 'customCheck']
  );
  assert.equal(engine.resolveFieldValue('languages', sampleProfile, textFields[0]).value, 'Spanish (Native), English (C1)');
  assert.equal(engine.resolveFieldValue('languages', sampleProfile, textFields[1]).value, 'Spanish (Native), English (C1)');
  assert.equal(engine.resolveFieldValue('languages', sampleProfile, textFields[2]).value, 'Español (Nativo), Inglés (C1)');
  assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, textFields[3]), null);

  // 2. Checkbox group or <select multiple> for Language Skill(s) (plain languages and level-qualified options)
  const checkboxGroup = { tagName: 'input', type: 'radio', isCheckboxGroup: true, label: 'Language Skill(s)', groupLabel: 'Language Skill(s)' };
  const langMultiRes = engine.resolveFieldValue('languages', sampleProfile, checkboxGroup);

  const plainPicked = engine.pickOptionsFromGroups(
    [
      { value: 'fr', text: 'French' },
      { value: 'es', text: 'Spanish' },
      { value: 'en', text: 'English' },
      { value: 'de', text: 'German' }
    ],
    langMultiRes.optionGroups
  );
  assert.deepEqual(plainPicked.map((o) => o.value), ['es', 'en']);

  const qualifiedPicked = engine.pickOptionsFromGroups(
    [
      { value: 'es_b1', text: 'Spanish - Intermediate' },
      { value: 'es_nat', text: 'Spanish - Native' },
      { value: 'en_b2', text: 'English - B2' },
      { value: 'en_c1', text: 'English - C1' },
      { value: 'en_nat', text: 'English - Native' }
    ],
    langMultiRes.optionGroups
  );
  assert.deepEqual(qualifiedPicked.map((o) => o.value), ['es_nat', 'en_c1']);

  // Must not pick wrong English level if C1/Advanced/Fluent is absent when multiple English levels exist
  const noMatchEngPicked = engine.pickOptionsFromGroups(
    [
      { value: 'es_nat', text: 'Español (Nativo / Bilingüe)' },
      { value: 'en_a2', text: 'Inglés (A2)' },
      { value: 'en_b1', text: 'Inglés (B1)' }
    ],
    langMultiRes.optionGroups
  );
  assert.deepEqual(noMatchEngPicked.map((o) => o.value), ['es_nat']);

  // 3. Explicit Spanish & English dropdowns (including standalone Spanish / English / Castellano labels & Native options)
  const explicitFields = [
    { tagName: 'select', label: 'Spanish' },
    { tagName: 'select', label: 'English' },
    { tagName: 'select', label: 'Nivel de castellano' },
    { tagName: 'select', label: 'Native Language' },
    { tagName: 'select', label: 'Spanish Citizenship' }
  ];
  assert.deepEqual(
    engine.resolveFormClassifications(explicitFields),
    ['spanishLevel', 'englishLevel', 'spanishLevel', 'nativeLanguage', 'nationality']
  );

  const spanRes1 = engine.resolveFieldValue('spanishLevel', sampleProfile, explicitFields[0]);
  assert.equal(
    engine.pickBestOption(
      [
        { value: '1', text: 'Basic' },
        { value: '2', text: 'Intermediate' },
        { value: '3', text: 'Advanced' },
        { value: '4', text: 'Native or Bilingual Proficiency' }
      ],
      spanRes1.optionCandidates
    ).value,
    '4'
  );

  const spanRes2 = engine.resolveFieldValue('spanishLevel', sampleProfile, explicitFields[2]);
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'b', text: 'Básico' },
        { value: 'a', text: 'Avanzado' },
        { value: 'n', text: 'Lengua materna' }
      ],
      spanRes2.optionCandidates
    ).value,
    'n'
  );

  const engRes = engine.resolveFieldValue('englishLevel', sampleProfile, explicitFields[1]);
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'b2', text: 'B2 - Upper Intermediate' },
        { value: 'c1', text: 'C1 - Advanced' },
        { value: 'c2', text: 'C2 - Proficient' }
      ],
      engRes.optionCandidates
    ).value,
    'c1'
  );
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'basic', text: 'Basic' },
        { value: 'inter', text: 'Intermediate' },
        { value: 'adv', text: 'Advanced' },
        { value: 'nat', text: 'Native' }
      ],
      engRes.optionCandidates
    ).value,
    'adv'
  );

  const natLangRes = engine.resolveFieldValue('nativeLanguage', sampleProfile, explicitFields[3]);
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'en', text: 'English' },
        { value: 'es', text: 'Spanish' },
        { value: 'fr', text: 'French' }
      ],
      natLangRes.optionCandidates
    ).value,
    'es'
  );

  // 4. Paired Language + Proficiency rows (Workday / SmartRecruiters style)
  const pairedFields = [
    { tagName: 'select', label: 'Language', groupLabel: 'Languages' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language', groupLabel: 'Languages' },
    { tagName: 'select', label: 'Overall Proficiency', groupLabel: 'Languages' },
    { tagName: 'select', label: 'Language', groupLabel: 'Languages' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language', groupLabel: 'Languages' },
    { tagName: 'select', label: 'Overall Proficiency', groupLabel: 'Languages' }
  ];
  assert.deepEqual(
    engine.resolveFormClassifications(pairedFields, sampleProfile),
    ['languageSlotSpanish', 'languageFluentYes', 'spanishLevel', 'languageSlotEnglish', 'languageFluentYes', 'englishLevel']
  );
  // Without a configured profile, paired language rows never assume default languages or fluency
  assert.deepEqual(
    engine.resolveFormClassifications(pairedFields),
    [null, null, 'customCheck', null, null, 'customCheck']
  );
  assert.deepEqual(
    engine.resolveFormClassifications(pairedFields, normalizeProfile(DEFAULT_PROFILE)),
    [null, null, 'customCheck', null, null, 'customCheck']
  );
  assert.equal(engine.resolveFieldValue('languageSlotSpanish', sampleProfile, pairedFields[0]).value, 'Spanish');
  assert.equal(engine.resolveFieldValue('languageSlotEnglish', sampleProfile, pairedFields[3]).value, 'English');
  assert.equal(engine.resolveFieldValue('languageFluentYes', sampleProfile, pairedFields[1]).checked, true);
});

test('Country of residence across native select, button listbox, searchable combobox, and "Please specify..." prompts', () => {
  const fields = [
    { tagName: 'select', label: 'Please specify the country where you reside*' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Please specify the country where you reside*' },
    { tagName: 'button', type: 'submit', isCustomSelect: true, label: 'Country of residence *' },
    { tagName: 'input', type: 'text', isCustomSelect: true, label: 'Please specify the country where you reside*' },
    { tagName: 'input', type: 'search', isCustomSelect: true, label: 'Country*' },
    { tagName: 'input', type: 'text', isCustomSelect: false, label: 'Please specify the country where you reside*' },
    { tagName: 'input', type: 'text', isCustomSelect: false, label: 'Other (please specify)' }
  ];

  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, [
    'country',
    'country',
    'country',
    'country',
    'country',
    'country',
    'customCheck'
  ]);

  for (let i = 0; i < 6; i++) {
    const res = engine.resolveFieldValue(kinds[i], sampleProfile, fields[i]);
    assert.equal(res.value, 'Spain');
    assert.equal(
      engine.pickBestOption(
        [
          { value: 'FR', text: 'France' },
          { value: 'ES', text: 'Spain' },
          { value: 'US', text: 'United States' }
        ],
        res.optionCandidates
      ).value,
      'ES'
    );
    assert.equal(
      engine.pickBestOption(
        [
          { value: 'FRA', text: 'France' },
          { value: 'ESP', text: 'Reino de España' }
        ],
        res.optionCandidates
      ).value,
      'ESP'
    );
  }
});

test('Stripe / Greenhouse form fields classify and resolve accurately', () => {
  const fields = [
    { tagName: 'input', type: 'text', id: 'first_name', label: 'First Name*' },
    { tagName: 'input', type: 'text', id: 'last_name', label: 'Last Name*' },
    { tagName: 'input', type: 'text', id: 'email', label: 'Email*' },
    { tagName: 'input', type: 'text', id: 'country', isCustomSelect: true, label: 'Country*' },
    { tagName: 'input', type: 'tel', id: 'phone', label: 'Phone*', hasAdjacentCountryCode: false },
    { tagName: 'input', type: 'text', id: 'candidate-location', isCustomSelect: true, label: 'Location (City)*' },
    { tagName: 'input', type: 'text', id: 'school--0', isCustomSelect: true, label: 'School*' },
    { tagName: 'input', type: 'text', id: 'degree--0', isCustomSelect: true, label: 'Degree*' },
    { tagName: 'input', type: 'text', id: 'question_69655000', isCustomSelect: true, label: 'Are you authorized to work in Ireland?*' },
    { tagName: 'input', type: 'text', id: 'question_69655001', isCustomSelect: true, label: 'Will you require Stripe to sponsor you for a work permit now or in the future for working in Ireland?*' },
    { tagName: 'input', type: 'text', id: 'question_70039102', label: 'Who is your current or previous employer?*' },
    { tagName: 'input', type: 'text', id: 'question_70039171', label: 'What is your current or previous job title?*' }
  ];

  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, [
    'firstName',
    'lastName',
    'email',
    'country',
    'phone',
    'city',
    'university',
    'highestDegree',
    'authorizedToWork',
    'requireSponsorship',
    'currentCompany',
    'currentTitle'
  ]);

  // Degree* matches Bachelor's Degree and B.S. options
  const degRes = engine.resolveFieldValue('highestDegree', sampleProfile, fields[7]);
  assert.equal(
    engine.pickBestOption(
      [
        { value: '1', text: "Associate's Degree" },
        { value: '2', text: "Bachelor's Degree" },
        { value: '3', text: "Master's Degree" }
      ],
      degRes.optionCandidates
    ).value,
    '2'
  );

  // Location (City)* prefers Spain over Colombia/US via composite candidate + Tier 4 token match
  const cityRes = engine.resolveFieldValue('city', sampleProfile, fields[5]);
  assert.equal(cityRes.optionCandidates[0], 'Madrid, Spain');
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'co', text: 'Madrid, Cundinamarca, Colombia' },
        { value: 'es', text: 'Madrid, Community of Madrid, Spain' },
        { value: 'us', text: 'Madrid, Iowa, United States' }
      ],
      cityRes.optionCandidates
    ).value,
    'es'
  );

  // Current or previous employer & job title
  assert.equal(engine.resolveFieldValue('currentCompany', sampleProfile, fields[10]).value, 'Acme Analytics');
  assert.equal(engine.resolveFieldValue('currentTitle', sampleProfile, fields[11]).value, 'Software Engineer');
});

test('Alternative phrasings and dropdown synonym fallbacks (EN/ES)', () => {
  const cases = [
    [{ tagName: 'input', type: 'text', label: 'Where do you currently work?' }, 'currentCompany'],
    [{ tagName: 'input', type: 'text', label: 'Current/Previous Role' }, 'currentTitle'],
    [{ tagName: 'select', label: 'Are you legally permitted to work in Spain?' }, 'authorizedToWork'],
    [{ tagName: 'select', label: 'Are you authorized to work without requiring sponsorship?' }, 'authorizedToWork'],
    [{ tagName: 'select', label: 'Do you require immigration sponsorship?' }, 'requireSponsorship'],
    [{ tagName: 'select', label: 'Have you ever been employed by Acme?' }, 'workedBefore'],
    [{ tagName: 'select', label: 'How did you learn about this opportunity?' }, 'referralSource'],
    [{ tagName: 'input', type: 'text', label: 'Earliest start date / availability' }, 'noticePeriod'],
    [{ tagName: 'select', label: 'Open to relocation?' }, 'willingToRelocate'],
    [{ tagName: 'select', label: 'Are you 18 years of age or older?' }, 'over18'],
    [{ tagName: 'select', label: 'How many years of experience do you have?' }, 'yearsOfExperience'],
    [{ tagName: 'input', type: 'url', label: 'Personal URL' }, 'portfolio'],
    [{ tagName: 'select', label: 'Area of study' }, 'fieldOfStudy'],
    [{ tagName: 'select', label: 'End Year', groupLabel: 'Education' }, 'graduationYear'],
    [{ tagName: 'input', type: 'text', label: 'Empresa actual o anterior' }, 'currentCompany'],
    [{ tagName: 'input', type: 'text', label: 'Puesto actual o anterior' }, 'currentTitle']
  ];

  for (const [field, expected] of cases) {
    assert.equal(engine.classifyFieldRaw(field), expected, `Failed for label: ${field.label}`);
  }

  // University bilingual candidates
  const uniRes = engine.resolveFieldValue('university', sampleProfile, { tagName: 'select', label: 'School' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: '1', text: 'Universidad de Valencia' },
        { value: '2', text: 'Universidad de Madrid' }
      ],
      uniRes.optionCandidates
    ).value,
    '2'
  );

  // Field of study fallback to Data Science on closed dropdown
  const fosRes = engine.resolveFieldValue('fieldOfStudy', sampleProfile, { tagName: 'select', label: 'Discipline' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'art', text: 'Fine Arts' },
        { value: 'ds', text: 'Data Science' },
        { value: 'law', text: 'Law' }
      ],
      fosRes.optionCandidates
    ).value,
    'ds'
  );

  // Referral source fallback to Job Board if LinkedIn is not listed
  const refRes = engine.resolveFieldValue('referralSource', sampleProfile, { tagName: 'select', label: 'How did you hear about us?' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'ev', text: 'University Event' },
        { value: 'jb', text: 'Online Job Board' },
        { value: 'ot', text: 'Other' }
      ],
      refRes.optionCandidates
    ).value,
    'jb'
  );

  // Years of experience "1 to 3 years" range
  const yoeRes = engine.resolveFieldValue('yearsOfExperience', sampleProfile, { tagName: 'select', label: 'Years of experience' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'a', text: '0 to 1 years' },
        { value: 'b', text: '1 to 3 years' },
        { value: 'c', text: '5+ years' }
      ],
      yoeRes.optionCandidates
    ).value,
    'b'
  );
});

test('Street type (ES/EN): resolves to Calle or Street according to question language', () => {
  const esCases = [
    { tagName: 'input', type: 'text', label: 'Tipo de vía' },
    { tagName: 'input', type: 'text', label: 'Tipo de la vía *' },
    { tagName: 'input', type: 'text', label: 'Tipo vía' },
    { tagName: 'input', type: 'text', label: 'Clase de vía' },
    { tagName: 'input', type: 'text', label: 'Tipología de vía' },
    { tagName: 'input', type: 'text', label: 'Categoría de vía' },
    { tagName: 'input', type: 'text', label: 'Tipo de calle' },
    { tagName: 'input', type: 'text', label: 'Sigla de vía' },
    { tagName: 'input', type: 'text', label: 'Tipo de vía', name: 'street_type' },
    { tagName: 'input', type: 'text', label: '', id: 'tipo_via' },
    { tagName: 'input', type: 'text', label: '', name: 'tipoVia' }
  ];

  for (const field of esCases) {
    assert.equal(engine.classifyFieldRaw(field), 'streetType', `Expected streetType for ${JSON.stringify(field)}`);
    const res = engine.resolveFieldValue('streetType', sampleProfile, field);
    assert.equal(res.value, 'Calle', `Expected Calle for ${JSON.stringify(field)}`);
  }

  const enCases = [
    { tagName: 'input', type: 'text', label: 'Street Type' },
    { tagName: 'input', type: 'text', label: 'Type of street' },
    { tagName: 'input', type: 'text', label: 'Road Type' },
    { tagName: 'input', type: 'text', label: 'Type of road' },
    { tagName: 'input', type: 'text', label: 'Way Type' },
    { tagName: 'input', type: 'text', label: 'Type of way' },
    { tagName: 'input', type: 'text', label: 'Thoroughfare Type' },
    { tagName: 'input', type: 'text', label: 'Street Prefix' },
    { tagName: 'input', type: 'text', label: 'Street Designator' },
    { tagName: 'input', type: 'text', label: 'Street Type', name: 'tipo_via' },
    { tagName: 'input', type: 'text', label: '', id: 'street_type' },
    { tagName: 'input', type: 'text', label: '', name: 'streetType' }
  ];

  for (const field of enCases) {
    assert.equal(engine.classifyFieldRaw(field), 'streetType', `Expected streetType for ${JSON.stringify(field)}`);
    const res = engine.resolveFieldValue('streetType', sampleProfile, field);
    assert.equal(res.value, 'Street', `Expected Street for ${JSON.stringify(field)}`);
  }

  // Dropdown selection for ES & EN street types (full names & abbreviations)
  const esSelectRes = engine.resolveFieldValue('streetType', sampleProfile, { tagName: 'select', label: 'Tipo de vía' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'av', text: 'Avenida' },
        { value: 'cl', text: 'Calle' },
        { value: 'pz', text: 'Plaza' }
      ],
      esSelectRes.optionCandidates
    ).value,
    'cl'
  );
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'AV', text: 'AV' },
        { value: 'C', text: 'Camino' },
        { value: 'CL', text: 'CL' }
      ],
      esSelectRes.optionCandidates
    ).value,
    'CL'
  );

  const enSelectRes = engine.resolveFieldValue('streetType', sampleProfile, { tagName: 'select', label: 'Street Type' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'ave', text: 'Avenue' },
        { value: 'rd', text: 'Road' },
        { value: 'st', text: 'Street' }
      ],
      enSelectRes.optionCandidates
    ).value,
    'st'
  );

  // "Address Type" / "Tipo de direccion" (Home/Work) must NOT classify as streetType
  assert.notEqual(engine.classifyFieldRaw({ tagName: 'select', label: 'Address Type' }), 'streetType');
  assert.notEqual(engine.classifyFieldRaw({ tagName: 'select', label: 'Tipo de dirección' }), 'streetType');
});

test('Regression guard: Nombre de vía / Street Name never fills firstName/fullName', () => {
  const fields = [
    { tagName: 'input', type: 'text', label: 'Nombre *' },
    { tagName: 'input', type: 'text', label: 'Primer apellido *' },
    { tagName: 'input', type: 'text', label: 'Segundo apellido' },
    { tagName: 'select', label: 'Tipo de vía', groupLabel: 'Dirección' },
    { tagName: 'input', type: 'text', label: 'Nombre de vía' },
    { tagName: 'input', type: 'text', label: 'Nombre de la vía' },
    { tagName: 'input', type: 'text', label: 'Nombre de calle' },
    { tagName: 'input', type: 'text', label: 'Tu nombre de vía' },
    { tagName: 'input', type: 'text', label: 'Nombre', groupLabel: 'Dirección' },
    { tagName: 'input', type: 'text', label: 'Street Name' },
    { tagName: 'input', type: 'text', label: 'Road Name' },
    { tagName: 'input', type: 'text', label: '', name: 'nombreVia' },
    { tagName: 'input', type: 'text', label: '', id: 'street_name' },
    { tagName: 'input', type: 'text', label: 'Número', groupLabel: 'Dirección' },
    { tagName: 'input', type: 'text', label: 'Ciudad', groupLabel: 'Dirección' },
    { tagName: 'input', type: 'text', label: 'Provincia', groupLabel: 'Dirección' },
    { tagName: 'input', type: 'text', label: 'País', groupLabel: 'Dirección' }
  ];

  const kinds = engine.resolveFormClassifications(fields);
  assert.deepEqual(kinds, [
    'firstName',
    'firstSurname',
    'secondSurname',
    'streetType',
    'address',
    'address',
    'address',
    'address',
    'address',
    'address',
    'address',
    'address',
    'address',
    'customCheck',
    'city',
    'province',
    'country'
  ]);

  // With empty address in profile, none of the street name fields resolve to firstName/fullName
  for (let i = 4; i <= 12; i++) {
    const res = engine.resolveFieldValue(kinds[i], sampleProfile, fields[i]);
    assert.equal(res.value, '', `Expected empty address for ${JSON.stringify(fields[i])}`);
  }

  // Also ensure non-person "Nombre de ..." / "... Name" fields never hit genericName
  const nonPersonNames = [
    { tagName: 'input', type: 'text', label: 'Nombre de la ciudad' },
    { tagName: 'input', type: 'text', label: 'City Name' },
    { tagName: 'input', type: 'text', label: 'Country Name' },
    { tagName: 'input', type: 'text', label: 'Nombre del edificio' },
    { tagName: 'input', type: 'text', label: 'Nombre del idioma' },
    { tagName: 'input', type: 'text', label: 'Document Name' }
  ];
  for (const field of nonPersonNames) {
    const kind = engine.classifyFieldRaw(field);
    assert.notEqual(kind, 'genericName', `Should not classify as genericName: ${field.label}`);
    assert.notEqual(kind, 'fullName', `Should not classify as fullName: ${field.label}`);
  }
});

test('Multiple-choice English level test forms: phrasings, option scales, fallbacks, and native-speaker guard', () => {
  const levelOptions = [
    { value: 'basic', text: 'Basic' },
    { value: 'lower_intermediate', text: 'Lower Intermediate' },
    { value: 'upper_intermediate', text: 'Upper Intermediate' },
    { value: 'advanced', text: 'Advanced' },
    { value: 'native_bilingual', text: 'Native/Bilingual' }
  ];

  // Exact user phrasing + diverse ES/EN formulations (including prompts mentioning country/work)
  const englishTestFields = [
    { tagName: 'input', type: 'radio', label: 'What is your current English level?', groupLabel: 'What is your current English level?', options: levelOptions },
    { tagName: 'input', type: 'radio', label: 'How would you describe your English?', groupLabel: 'How would you describe your English?', options: levelOptions },
    { tagName: 'input', type: 'radio', label: 'What is your current English level? (Country CEFR standard)', options: levelOptions },
    { tagName: 'input', type: 'radio', label: 'Dominio actual del inglés', options: levelOptions },
    { tagName: 'input', type: 'radio', label: 'English (spoken and written)', options: levelOptions },
    { tagName: 'input', type: 'radio', label: 'Tell us about your English', options: levelOptions }
  ];

  for (const f of englishTestFields) {
    assert.equal(engine.classifyFieldRaw(f), 'englishLevel', `Failed classifying: ${f.label}`);
    const resolved = engine.resolveFieldValue('englishLevel', sampleProfile, f);
    const picked = engine.pickOptionForResolved(levelOptions, resolved);
    assert.equal(picked.value, 'advanced', `Failed picking Advanced for: ${f.label}`);
  }

  // Option scales with CEFR, descriptions, Spanish labels, LinkedIn ILR, and Proficient/Professional fallbacks
  const engRes = engine.resolveFieldValue('englishLevel', sampleProfile, englishTestFields[0]);

  // Descriptions where lower level mentions "not yet advanced"
  const descPicked = engine.pickOptionForResolved(
    [
      { value: 'upper', text: 'Upper Intermediate - Not yet advanced, comfortable in daily work' },
      { value: 'adv', text: 'Advanced - Expresses ideas fluently and spontaneously' },
      { value: 'nat', text: 'Native/Bilingual - Mother tongue' }
    ],
    engRes
  );
  assert.equal(descPicked.value, 'adv');

  // C1 / Advanced must beat standalone Proficient when both exist
  const advOverProficient = engine.pickOptionForResolved(
    [
      { value: 'basic', text: 'Basic' },
      { value: 'inter', text: 'Intermediate' },
      { value: 'c1', text: 'Advanced (C1)' },
      { value: 'c2', text: 'Proficient' }
    ],
    engRes
  );
  assert.equal(advOverProficient.value, 'c1');

  // When Advanced/C1 is absent, fallback picks Proficient / Professional
  const proficientFallback = engine.pickOptionForResolved(
    [
      { value: 'basic', text: 'Basic' },
      { value: 'inter', text: 'Intermediate' },
      { value: 'prof', text: 'Proficient' },
      { value: 'nat', text: 'Native/Bilingual' }
    ],
    engRes
  );
  assert.equal(proficientFallback.value, 'prof');

  const professionalFallback = engine.pickOptionForResolved(
    [
      { value: 'basic', text: 'Basic' },
      { value: 'conv', text: 'Conversational' },
      { value: 'prof', text: 'Professional' },
      { value: 'nat', text: 'Native' }
    ],
    engRes
  );
  assert.equal(professionalFallback.value, 'prof');

  // Spanish test options
  const esPicked = engine.pickOptionForResolved(
    [
      { value: '1', text: 'Básico' },
      { value: '2', text: 'Intermedio bajo' },
      { value: '3', text: 'Intermedio alto' },
      { value: '4', text: 'Avanzado' },
      { value: '5', text: 'Nativo / Bilingüe' }
    ],
    engRes
  );
  assert.equal(esPicked.value, '4');

  // Essay textarea mentioning English must NOT be filled with "C1"
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'textarea', label: 'Describe your experience teaching English' }),
    'customCheck'
  );

  // Native English speaker question must answer No for C1 profile (never wrongly Yes)
  const nativeEngQ = {
    tagName: 'input',
    type: 'radio',
    label: 'Are you a native English speaker?',
    options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }]
  };
  assert.equal(engine.classifyFieldRaw(nativeEngQ), 'nativeEnglishCheck');
  const nativeEngRes = engine.resolveFieldValue('nativeEnglishCheck', sampleProfile, nativeEngQ);
  assert.equal(
    engine.pickOptionForResolved([{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }], nativeEngRes).value,
    'no'
  );

  // Other configured English levels in user profile (B2, Lower Intermediate, Basic, Native)
  const b2Profile = normalizeProfile({ career: { englishLevel: 'B2' } });
  const b2Picked = engine.pickOptionForResolved(
    levelOptions,
    engine.resolveFieldValue('englishLevel', b2Profile, englishTestFields[0])
  );
  assert.equal(b2Picked.value, 'upper_intermediate');

  const b1Profile = normalizeProfile({ career: { englishLevel: 'Lower Intermediate' } });
  const b1Picked = engine.pickOptionForResolved(
    levelOptions,
    engine.resolveFieldValue('englishLevel', b1Profile, englishTestFields[0])
  );
  assert.equal(b1Picked.value, 'lower_intermediate');

  const a2Profile = normalizeProfile({ career: { englishLevel: 'Basic' } });
  const a2Picked = engine.pickOptionForResolved(
    levelOptions,
    engine.resolveFieldValue('englishLevel', a2Profile, englishTestFields[0])
  );
  assert.equal(a2Picked.value, 'basic');

  const c2Profile = normalizeProfile({ career: { englishLevel: 'Native' } });
  const c2Picked = engine.pickOptionForResolved(
    levelOptions,
    engine.resolveFieldValue('englishLevel', c2Profile, englishTestFields[0])
  );
  assert.equal(c2Picked.value, 'native_bilingual');
});

test('Visa sponsorship and work authorization tipo-test questions (Yes/No and descriptive choices)', () => {
  const yesNoOpts = [
    { value: 'yes', text: 'Yes' },
    { value: 'no', text: 'No' }
  ];

  const sponsorshipQuestions = [
    "Do you need, or will you need in the future, visa sponsorship for working in the country where the role you've applied to is located?",
    'Will you now or in the future require sponsorship for employment visa status?',
    'Do you require a work permit or visa sponsorship?'
  ];

  for (const label of sponsorshipQuestions) {
    const field = { tagName: 'input', type: 'radio', label, groupLabel: label, options: yesNoOpts };
    assert.equal(engine.classifyFieldRaw(field), 'requireSponsorship', `Failed classifying: ${label}`);
    const res = engine.resolveFieldValue('requireSponsorship', sampleProfile, field);
    assert.equal(engine.pickOptionForResolved(yesNoOpts, res).value, 'no');
  }

  // Descriptive Yes/No options without literal "No" prefix
  const descVisaField = {
    tagName: 'input',
    type: 'radio',
    label: sponsorshipQuestions[0],
    options: [
      { value: 'need', text: 'I will need visa sponsorship' },
      { value: 'none', text: "I don't need visa sponsorship" }
    ]
  };
  const descVisaRes = engine.resolveFieldValue('requireSponsorship', sampleProfile, descVisaField);
  assert.equal(engine.pickOptionForResolved(descVisaField.options, descVisaRes).value, 'none');

  // Work authorization tipo-test formulations (generic, country-neutral)
  const authQuestions = [
    'Are you legally authorized to work in the country where the role is located without visa sponsorship?',
    'Do you currently have permission to work?',
    'Can you legally work in the country where this position is located?'
  ];
  for (const label of authQuestions) {
    const field = { tagName: 'input', type: 'radio', label, groupLabel: label, options: yesNoOpts };
    assert.equal(engine.classifyFieldRaw(field), 'authorizedToWork', `Failed classifying: ${label}`);
    const res = engine.resolveFieldValue('authorizedToWork', sampleProfile, field);
    assert.equal(engine.pickOptionForResolved(yesNoOpts, res).value, 'yes');
  }
});

test('Phone country code with flag emojis, separated Workday topology, and Phone Extension guard', () => {
  const fields = [
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Country Phone Code*' },
    { tagName: 'input', type: 'text', label: 'Phone Number*', hasAdjacentCountryCode: true },
    { tagName: 'input', type: 'text', label: 'Phone Extension' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(fields), ['phoneCountryCode', 'phone', null]);

  const codeRes = engine.resolveFieldValue('phoneCountryCode', sampleProfile, fields[0]);
  assert.deepEqual(codeRes.searchTerms, ['+34', 'Spain', 'España']);

  // Flag emoji + prefix only
  assert.equal(
    engine.pickOptionForResolved(
      [
        { value: 'us', text: '🇺🇸 +1' },
        { value: 'es', text: '🇪🇸 +34' },
        { value: 'gb', text: '🇬🇧 +44' }
      ],
      codeRes
    ).value,
    'es'
  );

  // Flag emoji + Country + prefix
  assert.equal(
    engine.pickOptionForResolved(
      [
        { value: 'us', text: '🇺🇸 United States (+1)' },
        { value: 'es', text: '🇪🇸 Spain (+34)' }
      ],
      codeRes
    ).value,
    'es'
  );

  // Canary Islands (ES) +34 must not beat Spain (ES) +34
  assert.equal(
    engine.pickOptionForResolved(
      [
        { value: 'ic', text: 'Canary Islands (ES) +34' },
        { value: 'es', text: 'Spain (ES) +34' }
      ],
      codeRes
    ).value,
    'es'
  );

  // Phone Number strips +34 when adjacent/separated Country Phone Code is present
  assert.equal(engine.resolveFieldValue('phone', sampleProfile, fields[1]).value, '600 123 456');
});

test('Worked before tipo-test questions (Have You Worked For xxx Before? and variants) default to No', () => {
  const yesNoOpts = [
    { value: 'yes', text: 'Yes' },
    { value: 'no', text: 'No' }
  ];
  const workedBeforePrompts = [
    'Have You Worked For Acme Before?',
    'Have you worked for Stripe Inc. previously?',
    'Have you worked at Google in the past?',
    'Have you ever worked for us or any of our subsidiaries?',
    'Were you employed by Meta?',
    'Have you worked for this company?',
    '¿Has trabajado para Acme antes?',
    '¿Has trabajado anteriormente en esta empresa?'
  ];

  for (const label of workedBeforePrompts) {
    const field = { tagName: 'input', type: 'radio', label, groupLabel: label, options: yesNoOpts };
    assert.equal(engine.classifyFieldRaw(field), 'workedBefore', `Failed classifying: ${label}`);
    const res = engine.resolveFieldValue('workedBefore', sampleProfile, field);
    assert.equal(engine.pickOptionForResolved(yesNoOpts, res).value, 'no');
  }

  // "I haven't" / "No, I haven't" variants
  const havenOpts = [
    { value: 'y', text: 'Yes, I have' },
    { value: 'n', text: "No, I haven't" }
  ];
  const res = engine.resolveFieldValue('workedBefore', sampleProfile, {
    tagName: 'input',
    type: 'radio',
    label: 'Have You Worked For Acme Before?'
  });
  assert.equal(engine.pickOptionForResolved(havenOpts, res).value, 'n');

  // Regression guard: experience-duration question must NOT classify as workedBefore
  assert.notEqual(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', label: 'How many years have you worked with Python?' }),
    'workedBefore'
  );
  assert.notEqual(
    engine.classifyFieldRaw({ tagName: 'input', type: 'radio', label: 'Have you worked with React before?' }),
    'workedBefore'
  );
});

test('Highest degree completed vs completed-or-expected (Master 2027) and (Expected) Year of Graduation', () => {
  assert.equal(sampleProfile.career.highestDegree, 'bachelors');
  assert.equal(sampleProfile.career.graduationYear, '2025');
  assert.equal(sampleProfile.career.expectedDegree, 'masters');
  assert.equal(sampleProfile.career.expectedGraduationYear, '2027');

  const degreeOptions = [
    { value: 'hs', text: 'High School / GED' },
    { value: 'bs', text: "Bachelor's Degree" },
    { value: 'ms', text: "Master's Degree" },
    { value: 'mba', text: 'MBA' },
    { value: 'phd', text: 'Doctorate / PhD' }
  ];

  // Exact user-reported questions resolve to Master's and 2027
  const expectedDegreePrompts = [
    'Which is the highest degree you have completed (or expect to complete)?*',
    'What is the highest degree you have completed or expect to complete?',
    'Highest level of education completed or in progress',
    'Highest degree obtained or expected',
    'Which degree are you currently pursuing?',
    'Titulación máxima completada o en curso'
  ];
  for (const label of expectedDegreePrompts) {
    const field = { tagName: 'select', label, options: degreeOptions };
    assert.equal(engine.classifyFieldRaw(field), 'expectedHighestDegree', `Failed classifying: ${label}`);
    const res = engine.resolveFieldValue('expectedHighestDegree', sampleProfile, field);
    assert.equal(res.value, /titulaci/i.test(label) ? 'Máster universitario' : "Master's Degree");
    assert.equal(engine.pickOptionForResolved(degreeOptions, res).value, 'ms', `Failed picking Master's for: ${label}`);
  }

  // Master's (M.Sc., M.A.) beats standalone MBA when both appear
  const msOverMba = engine.pickOptionForResolved(
    [
      { value: 'bs', text: "Bachelor's Degree" },
      { value: 'mba', text: 'MBA' },
      { value: 'ms', text: "Master's Degree (M.Sc., M.A.)" }
    ],
    engine.resolveFieldValue('expectedHighestDegree', sampleProfile, { tagName: 'select', label: expectedDegreePrompts[0] })
  );
  assert.equal(msOverMba.value, 'ms');

  // Completed-only prompts continue to resolve to Bachelor's and 2025
  const completedDegreePrompts = [
    'What is the highest degree you have completed?',
    'Highest degree completed',
    'Highest level of education completed'
  ];
  for (const label of completedDegreePrompts) {
    const field = { tagName: 'select', label, options: degreeOptions };
    assert.equal(engine.classifyFieldRaw(field), 'highestDegree', `Failed classifying: ${label}`);
    const res = engine.resolveFieldValue('highestDegree', sampleProfile, field);
    assert.equal(engine.pickOptionForResolved(degreeOptions, res).value, 'bs');
  }

  // (Expected) Year of Graduation across text, select, month, and date inputs
  const expectedYearPrompts = [
    '(Expected) Year of Graduation*',
    'Expected Year of Graduation',
    'Expected Graduation Year',
    'Anticipated Graduation Year',
    'When do you expect to graduate?',
    'Año previsto de graduación'
  ];
  for (const label of expectedYearPrompts) {
    const textField = { tagName: 'input', type: 'text', label };
    assert.equal(engine.classifyFieldRaw(textField), 'expectedGraduationYear', `Failed classifying: ${label}`);
    assert.equal(engine.resolveFieldValue('expectedGraduationYear', sampleProfile, textField).value, '2027');
  }

  const yearSelect = {
    tagName: 'select',
    label: '(Expected) Year of Graduation*',
    options: [
      { value: '2025', text: '2025' },
      { value: '2026', text: '2026' },
      { value: '2027', text: '2027' },
      { value: '2028+', text: '2028+' }
    ]
  };
  const yearRes = engine.resolveFieldValue('expectedGraduationYear', sampleProfile, yearSelect);
  assert.equal(engine.pickOptionForResolved(yearSelect.options, yearRes).value, '2027');
  assert.equal(
    engine.resolveFieldValue('expectedGraduationYear', sampleProfile, { tagName: 'input', type: 'month', label: 'Expected Graduation Date' }).value,
    '2027-06'
  );

  // Form-level alignment: standalone expected-degree form aligns plain Year/University/Field of Study,
  // while Greenhouse form with both School*/Degree* and custom expected questions keeps each accurate.
  const standaloneForm = [
    { tagName: 'select', label: 'Which is the highest degree you have completed (or expect to complete)?*' },
    { tagName: 'input', type: 'text', label: 'University*' },
    { tagName: 'input', type: 'text', label: 'Field of study*' },
    { tagName: 'input', type: 'text', label: 'Year of Graduation*' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(standaloneForm), [
    'expectedHighestDegree',
    'expectedUniversity',
    'expectedFieldOfStudy',
    'expectedGraduationYear'
  ]);
  assert.equal(engine.resolveFieldValue('expectedUniversity', sampleProfile, standaloneForm[1]).value, 'Open University (OU)');
  assert.equal(engine.resolveFieldValue('expectedFieldOfStudy', sampleProfile, standaloneForm[2]).value, 'Cybersecurity and Privacy');
  assert.equal(engine.resolveFieldValue('expectedGraduationYear', sampleProfile, standaloneForm[3]).value, '2027');

  const mixedForm = [
    { tagName: 'input', type: 'text', label: 'School*' },
    { tagName: 'select', label: 'Degree*' },
    { tagName: 'select', label: 'End Year', groupLabel: 'Education' },
    { tagName: 'select', label: 'Which is the highest degree you have completed (or expect to complete)?*' },
    { tagName: 'input', type: 'text', label: '(Expected) Year of Graduation*' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(mixedForm), [
    'university',
    'highestDegree',
    'graduationYear',
    'expectedHighestDegree',
    'expectedGraduationYear'
  ]);

  // If user clears expectedDegree / expectedGraduationYear, falls back cleanly to completed education
  const noExpectedProfile = normalizeProfile(Object.assign({}, sampleProfile, {
    career: Object.assign({}, sampleProfile.career, {
      expectedDegree: '',
      expectedUniversity: '',
      expectedFieldOfStudy: '',
      expectedGraduationYear: ''
    })
  }));
  const fallbackDegRes = engine.resolveFieldValue('expectedHighestDegree', noExpectedProfile, standaloneForm[0]);
  assert.equal(engine.pickOptionForResolved(degreeOptions, fallbackDegRes).value, 'bs');
  assert.equal(engine.resolveFieldValue('expectedGraduationYear', noExpectedProfile, standaloneForm[3]).value, '2025');
});

test('Workday language blocks: I am fluent + Comprehension/Overall/Reading/Speaking/Writing ONLY under a language', () => {
  const wdProfOpts = [
    { value: '1', text: '1 - Beginner' },
    { value: '2', text: '2 - Intermediate' },
    { value: '3', text: '3 - Advanced' },
    { value: '4', text: '4 - Fluent' },
    { value: '5', text: '5 - Native' }
  ];

  // 1. Workday two-row language section with customSelect buttons (no groupLabel!)
  const workdayTwoLangs = [
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Language*', ariaLabel: 'Language* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Comprehension*', ariaLabel: 'Comprehension* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Overall*', ariaLabel: 'Overall* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Reading*', ariaLabel: 'Reading* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Speaking*', ariaLabel: 'Speaking* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Writing*', ariaLabel: 'Writing* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Language*', ariaLabel: 'Language* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Comprehension*', ariaLabel: 'Comprehension* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Overall*', ariaLabel: 'Overall* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Reading*', ariaLabel: 'Reading* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Speaking*', ariaLabel: 'Speaking* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Writing*', ariaLabel: 'Writing* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    // Extra 3rd empty row must stay unfilled
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Language*', ariaLabel: 'Language* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Overall*', ariaLabel: 'Overall* Select One', sectionHeader: 'Languages', sectionKey: 'sec:1|languages' },
    // Same labels in a DIFFERENT section of the form must NOT be filled!
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Comprehension*', sectionHeader: 'Application Questions', sectionKey: 'sec:2|application questions' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Overall*', sectionHeader: 'Application Questions', sectionKey: 'sec:2|application questions' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Reading*', sectionHeader: 'Application Questions', sectionKey: 'sec:2|application questions' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Speaking*', sectionHeader: 'Application Questions', sectionKey: 'sec:2|application questions' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Writing*', sectionHeader: 'Application Questions', sectionKey: 'sec:2|application questions' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.', sectionHeader: 'Application Questions', sectionKey: 'sec:2|application questions' }
  ];

  const kinds = engine.resolveFormClassifications(workdayTwoLangs, sampleProfile);
  assert.deepEqual(kinds, [
    'languageSlotSpanish', 'languageFluentYes', 'spanishLevel', 'spanishLevel', 'spanishLevel', 'spanishLevel', 'spanishLevel',
    'languageSlotEnglish', 'languageFluentYes', 'englishLevel', 'englishLevel', 'englishLevel', 'englishLevel', 'englishLevel',
    null, null, 'customCheck',
    'customCheck', 'customCheck', 'customCheck', 'customCheck', 'customCheck', null
  ]);

  const spanLevelRes = engine.resolveFieldValue('spanishLevel', sampleProfile, workdayTwoLangs[2]);
  assert.equal(engine.pickOptionForResolved(wdProfOpts, spanLevelRes).value, '5');
  // Spanish fallback when "Native" option is absent on a Workday scale
  assert.equal(
    engine.pickOptionForResolved(
      [{ value: '1', text: 'Basic' }, { value: '2', text: 'Intermediate' }, { value: '3', text: 'Fluent' }],
      spanLevelRes
    ).value,
    '3'
  );

  const engLevelRes = engine.resolveFieldValue('englishLevel', sampleProfile, workdayTwoLangs[9]);
  assert.equal(engine.pickOptionForResolved(wdProfOpts, engLevelRes).value, '3');

  // 2. Standalone Comprehension/Overall/Reading/Speaking/Writing outside a language (without any Language field)
  const nonLangForm = [
    { tagName: 'input', type: 'text', label: 'First Name*' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.' },
    { tagName: 'select', label: 'Comprehension*' },
    { tagName: 'select', label: 'Overall*' },
    { tagName: 'select', label: 'Reading*' },
    { tagName: 'select', label: 'Speaking*' },
    { tagName: 'select', label: 'Writing*' }
  ];
  assert.deepEqual(
    engine.resolveFormClassifications(nonLangForm, sampleProfile),
    ['firstName', null, 'customCheck', 'customCheck', 'customCheck', 'customCheck', 'customCheck']
  );
  for (let i = 2; i < nonLangForm.length; i++) {
    assert.equal(engine.classifyFieldRaw(nonLangForm[i]), 'customCheck');
    assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, nonLangForm[i]), null);
  }

  // 3. Flat form without sectionKeys: non-language field or duplicate subrole closes the language block
  const flatMixedForm = [
    { tagName: 'select', label: 'Language*' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.' },
    { tagName: 'select', label: 'Overall*' },
    { tagName: 'select', label: 'Overall*' }, // duplicate Overall -> closes block
    { tagName: 'select', label: 'Writing*' },
    { tagName: 'select', label: 'Language*' },
    { tagName: 'select', label: 'Reading*' },
    { tagName: 'input', type: 'text', label: 'University*' }, // non-language field -> closes block
    { tagName: 'select', label: 'Speaking*' },
    { tagName: 'select', label: 'Writing*' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(flatMixedForm, sampleProfile), [
    'languageSlotSpanish', 'languageFluentYes', 'spanishLevel',
    'customCheck', 'customCheck',
    'languageSlotEnglish', 'englishLevel',
    'university', 'customCheck', 'customCheck'
  ]);

  // 4. Pre-filled Language slots (e.g. row 1 already has English, row 2 is empty -> picks Spanish; French row is untouched)
  const prefilledForm = [
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Language*', currentValue: 'French' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Overall*' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Language*', currentValue: 'English' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Comprehension*' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Language*', currentValue: '' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.' },
    { tagName: 'button', type: 'button', isCustomSelect: true, label: 'Writing*' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(prefilledForm, sampleProfile), [
    null, null, 'customCheck',
    'languageSlotEnglish', 'languageFluentYes', 'englishLevel',
    'languageSlotSpanish', 'languageFluentYes', 'spanishLevel'
  ]);

  // 5. Explicit language heading (e.g. <h3>English</h3>) without Language dropdown, and non-fluent profile guard
  const headingForm = [
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language.', sectionHeader: 'English', sectionKey: 'sec:en' },
    { tagName: 'select', label: 'Comprehension*', sectionHeader: 'English', sectionKey: 'sec:en' },
    { tagName: 'select', label: 'Overall*', sectionHeader: 'English', sectionKey: 'sec:en' },
    { tagName: 'select', label: 'Writing*', sectionHeader: 'French', sectionKey: 'sec:fr' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(headingForm, sampleProfile), [
    'languageFluentYes', 'englishLevel', 'englishLevel', 'customCheck'
  ]);

  const b1Profile = normalizeProfile({ career: { englishLevel: 'B1' } });
  assert.deepEqual(engine.resolveFormClassifications(headingForm, b1Profile), [
    null, 'englishLevel', 'englishLevel', 'customCheck'
  ]);
});

test('Semantic generalization for immigration/sponsorship and worked-before across rephrasings, tone, and ES/EN', () => {
  const yesNoOpts = [
    { value: 'yes', text: 'Yes' },
    { value: 'no', text: 'No' }
  ];

  const sponsorshipVariants = [
    'Do you need, or will you need in the future, any immigration-related support or sponsorship from xxx in order to begin the employment at the work location? *',
    'Do you need, or will you need in the future, any immigration-related support from Acme in order to begin employment?',
    'Will you require immigration assistance or relocation permit support now or later?',
    'Will you need the company to petition for your work authorization?',
    'Does your employment require a work permit?',
    'Necesitaras apoyo o gestion migratoria por parte de la empresa para empezar a trabajar?',
    'Requeriras que la compania tramite tu permiso de trabajo o visado?'
  ];

  for (const label of sponsorshipVariants) {
    const field = { tagName: 'input', type: 'radio', label, groupLabel: label, options: yesNoOpts };
    assert.equal(engine.classifyFieldRaw(field), 'requireSponsorship', `Expected requireSponsorship for: ${label}`);
    const res = engine.resolveFieldValue('requireSponsorship', sampleProfile, field);
    assert.equal(engine.pickOptionForResolved(yesNoOpts, res).value, 'no');
  }

  const authorizedVariants = [
    'Are you legally authorized to work without needing any immigration-related support or sponsorship?',
    'Can you begin employment here without requiring employer visa support?',
    'Are you legally permitted to work in the country and do not require visa sponsorship?',
    'Do you currently hold a valid work permit?',
    'Estas habilitado para trabajar sin necesidad de apoyo migratorio o patrocinio?'
  ];

  for (const label of authorizedVariants) {
    const field = { tagName: 'input', type: 'radio', label, groupLabel: label, options: yesNoOpts };
    assert.equal(engine.classifyFieldRaw(field), 'authorizedToWork', `Expected authorizedToWork for: ${label}`);
    const res = engine.resolveFieldValue('authorizedToWork', sampleProfile, field);
    assert.equal(engine.pickOptionForResolved(yesNoOpts, res).value, 'yes');
  }

  // Non-sponsorship status prompt must NOT blindly answer "No"
  assert.notEqual(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', label: 'What is your current immigration status?' }),
    'requireSponsorship'
  );

  const workedBeforeVariants = [
    'Have you been previously employed at xxxxx? *',
    'Did you previously work at Acme?',
    'Are you a current or former employee of Acme (or any of its affiliates)?',
    'Are you a previous employee of our organization?',
    'Have you ever been an employee, intern, or contractor at Acme?',
    'Have you ever worked in any capacity for our company or its subsidiaries?',
    'Were you employed with Acme at any point in the past?',
    'Has trabajado alguna vez para nuestra compania o alguna de sus filiales?',
    'Has sido empleado o colaborador de Acme anteriormente?',
    'Has tenido alguna relacion laboral previa con Acme?',
    'Trabajaste antes en esta empresa?'
  ];

  for (const label of workedBeforeVariants) {
    const field = { tagName: 'input', type: 'radio', label, groupLabel: label, options: yesNoOpts };
    assert.equal(engine.classifyFieldRaw(field), 'workedBefore', `Expected workedBefore for: ${label}`);
    const res = engine.resolveFieldValue('workedBefore', sampleProfile, field);
    assert.equal(engine.pickOptionForResolved(yesNoOpts, res).value, 'no');
  }

  // Guards against false positives for workedBefore
  const workedBeforeNegatives = [
    { tagName: 'input', type: 'text', label: 'How many years have you worked with Python?' },
    { tagName: 'input', type: 'radio', label: 'Have you worked with React before?' },
    { tagName: 'input', type: 'radio', label: 'Have you worked for 3 years with Kubernetes?' },
    { tagName: 'input', type: 'radio', label: 'Have you worked at a startup before?' },
    { tagName: 'input', type: 'radio', label: 'Have you worked for a consulting firm previously?' },
    { tagName: 'textarea', label: 'Why do you want to work for this company?' },
    { tagName: 'input', type: 'radio', label: 'Why do you want to work here?' },
    { tagName: 'input', type: 'radio', label: 'Is this your first time working at Acme?' }
  ];
  for (const field of workedBeforeNegatives) {
    assert.notEqual(
      engine.classifyFieldRaw(field),
      'workedBefore',
      `Should NOT classify as workedBefore: ${field.label}`
    );
  }
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', label: 'Who is your current or former employer?' }),
    'currentCompany'
  );

  // Alternative Yes/No option phrasings
  const wasNotRes = engine.resolveFieldValue('workedBefore', sampleProfile, {
    tagName: 'input',
    type: 'radio',
    label: 'Were you previously employed at Acme?'
  });
  assert.equal(
    engine.pickOptionForResolved(
      [{ value: 'y', text: 'Yes, I was' }, { value: 'n', text: 'No, I was not' }],
      wasNotRes
    ).value,
    'n'
  );

  const supportRes = engine.resolveFieldValue('requireSponsorship', sampleProfile, {
    tagName: 'input',
    type: 'radio',
    label: sponsorshipVariants[1]
  });
  assert.equal(
    engine.pickOptionForResolved(
      [{ value: 'need', text: 'I will need immigration support' }, { value: 'none', text: 'I do not need immigration support' }],
      supportRes
    ).value,
    'none'
  );
  assert.equal(
    engine.pickOptionForResolved(
      [{ value: 'req', text: 'Support required' }, { value: 'noreq', text: 'No support required' }],
      supportRes
    ).value,
    'noreq'
  );
});

test('No hardcoded language defaults: profile-driven levels, single-select languages, and generic bilingual region/university/field aliases', () => {
  // 1. Profile with B2 English and C1 Spanish must NOT default to C1/Native in single-select or paired rows
  const customLangProfile = normalizeProfile({
    career: { englishLevel: 'B2', spanishLevel: 'C1' }
  });
  const langEnSelect = engine.resolveFieldValue('languages', customLangProfile, { tagName: 'select', label: 'Languages' });
  const langEsSelect = engine.resolveFieldValue('languages', customLangProfile, { tagName: 'select', label: 'Idiomas' });
  assert.equal(langEnSelect.value, 'Spanish (C1), English (B2)');
  assert.equal(langEsSelect.value, 'Español (C1), Inglés (B2)');
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'en_b2', text: 'English B2' },
        { value: 'en_c1', text: 'English C1' }
      ],
      langEnSelect.optionCandidates
    ).value,
    'en_b2'
  );
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'es_nat', text: 'Español Nativo' },
        { value: 'es_c1', text: 'Español C1' }
      ],
      langEsSelect.optionCandidates
    ).value,
    'es_c1'
  );

  // 2. Profile with ONLY English (B2) and empty Spanish: paired slot 1 resolves to English (not Spanish) and non-fluent
  const englishOnlyB2 = normalizeProfile({ career: { englishLevel: 'B2', spanishLevel: '' } });
  const oneRowPaired = [
    { tagName: 'select', label: 'Language', groupLabel: 'Languages' },
    { tagName: 'input', type: 'checkbox', label: 'I am fluent in this language', groupLabel: 'Languages' },
    { tagName: 'select', label: 'Overall Proficiency', groupLabel: 'Languages' }
  ];
  assert.deepEqual(
    engine.resolveFormClassifications(oneRowPaired, englishOnlyB2),
    ['languageSlotEnglish', null, 'englishLevel']
  );

  // 3. Generalized bilingual autonomous community / region prefixes (EN/ES)
  const regionProfile = normalizeProfile({
    location: { autonomousCommunity: 'Region de Murcia', state: 'Murcia', province: 'Murcia' }
  });
  const comRes = engine.resolveFieldValue('autonomousCommunity', regionProfile, { tagName: 'select', label: 'Autonomous Community' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'cat', text: 'Catalonia' },
        { value: 'mur', text: 'Region of Murcia' }
      ],
      comRes.optionCandidates
    ).value,
    'mur'
  );
  const bareRegionProfile = normalizeProfile({
    location: { autonomousCommunity: 'Valencia', state: 'Valencia', province: 'Valencia' }
  });
  const bareComRes = engine.resolveFieldValue('autonomousCommunity', bareRegionProfile, { tagName: 'select', label: 'Comunidad Autonoma' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'mad', text: 'Comunidad de Madrid' },
        { value: 'val', text: 'Comunidad de Valencia' }
      ],
      bareComRes.optionCandidates
    ).value,
    'val'
  );

  // 4. Generalized bilingual university prefixes & parenthetical acronyms (EN/ES)
  const polyProfile = normalizeProfile({ career: { university: 'Polytechnic University of Madrid (UPM)' } });
  const polyRes = engine.resolveFieldValue('university', polyProfile, { tagName: 'select', label: 'Universidad' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'uab', text: 'Universidad Autónoma de Barcelona' },
        { value: 'upm', text: 'UPM (Polytechnic University of Madrid)' }
      ],
      polyRes.optionCandidates
    ).value,
    'upm'
  );
  const autoProfile = normalizeProfile({ career: { university: 'Universidad Autónoma de Barcelona' } });
  const autoRes = engine.resolveFieldValue('university', autoProfile, { tagName: 'select', label: 'University' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'uam', text: 'Autonomous University of Madrid' },
        { value: 'uab', text: 'Autonomous University of Barcelona' }
      ],
      autoRes.optionCandidates
    ).value,
    'uab'
  );

  // 5. Generalized bilingual field-of-study synonyms (EN/ES)
  const esFosProfile = normalizeProfile({ career: { fieldOfStudy: 'Ciencia de Datos' } });
  const esFosRes = engine.resolveFieldValue('fieldOfStudy', esFosProfile, { tagName: 'select', label: 'Discipline' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'law', text: 'Law' },
        { value: 'ds', text: 'Data Science' }
      ],
      esFosRes.optionCandidates
    ).value,
    'ds'
  );
  const enCyberProfile = normalizeProfile({ career: { fieldOfStudy: 'Cybersecurity' } });
  const enCyberRes = engine.resolveFieldValue('fieldOfStudy', enCyberProfile, { tagName: 'select', label: 'Especialidad' });
  assert.equal(
    engine.pickBestOption(
      [
        { value: 'bio', text: 'Biología' },
        { value: 'sec', text: 'Ciberseguridad' }
      ],
      enCyberRes.optionCandidates
    ).value,
    'sec'
  );
});

test('Right-to-work basis/type/status prompts (EN/ES), negation polarity guard, and Ashby location/consent guards', () => {
  // 1. Non-boolean right-to-work / visa-basis / status prompts (EN/ES) must NOT classify as authorizedToWork, requireSponsorship, or country
  const basisOptions = [
    { value: 'cit', text: 'Citizenship' },
    { value: 'pr', text: 'Permanent Residence' },
    { value: 'eus', text: 'EU Settlement' },
    { value: 'dep', text: 'Dependent Visa' },
    { value: 'wp', text: 'Work permit/visa' },
    { value: 'stu', text: 'Student Visa' },
    { value: 'dnv', text: 'Digital nomad visa' },
    { value: 'ebc', text: 'EU Blue Card' },
    { value: 'none', text: 'I do not currently have the right to work without employer sponsorship' },
    { value: 'other', text: 'Other' }
  ];

  const nonBooleanPrompts = [
    {
      tagName: 'input',
      type: 'text',
      isCustomSelect: true,
      label: 'What is the basis of your right to work in the country where you are applying for this position?*'
    },
    { tagName: 'select', label: 'On what basis are you authorized to work in this country?' },
    { tagName: 'select', label: 'What type of visa or work permit do you hold?' },
    { tagName: 'select', label: 'Right to work status' },
    { tagName: 'select', label: 'Work authorization type' },
    { tagName: 'input', type: 'text', label: 'Visa expiry date' },
    { tagName: 'select', label: '¿Cuál es la base de tu derecho a trabajar en el país al que aplicas?' },
    { tagName: 'select', label: '¿Qué tipo de permiso de trabajo o visado tienes?' },
    { tagName: 'select', label: '¿Cuál es tu situación migratoria actual?' },
    { tagName: 'input', type: 'text', label: 'Fecha de caducidad del permiso de trabajo' },
    { tagName: 'select', label: 'Right to work', options: basisOptions },
    {
      tagName: 'select',
      label: 'Autorización de trabajo',
      options: [
        { value: 'c', text: 'Ciudadanía' },
        { value: 'rp', text: 'Residencia permanente' },
        { value: 'ta', text: 'Tarjeta Azul UE' }
      ]
    }
  ];

  for (const field of nonBooleanPrompts) {
    const kind = engine.classifyFieldRaw(field);
    assert.equal(kind, 'customCheck', `Expected customCheck (unfilled unless customRule) for: ${field.label}`);
  }

  // 2. Affirmative boolean candidates must NEVER pick a negated option (EN/ES, Tier 2 & Tier 3)
  const authYesRes = engine.resolveFieldValue('authorizedToWork', sampleProfile, {
    tagName: 'select',
    label: 'Do you have the right to work?'
  });
  assert.equal(engine.pickOptionForResolved(basisOptions, authYesRes), null);

  assert.equal(
    engine.pickOptionForResolved(
      [
        { value: 'other', text: 'Other' },
        { value: 'neg1', text: 'I am not authorized to work' },
        { value: 'neg2', text: "I don't have work authorization" },
        { value: 'neg3', text: 'No estoy autorizado para trabajar' }
      ],
      authYesRes
    ),
    null
  );

  // When authorizedToWork is explicitly "no", the negated option IS matched
  const authNoProfile = normalizeProfile({ screening: { authorizedToWork: 'no' } });
  const authNoRes = engine.resolveFieldValue('authorizedToWork', authNoProfile, {
    tagName: 'select',
    label: 'Do you have the right to work?'
  });
  assert.equal(engine.pickOptionForResolved(basisOptions, authNoRes).value, 'none');

  // Worked-before affirmative ("I have") must not match "I have never worked here"
  const workedYesProfile = normalizeProfile({ screening: { workedBefore: 'yes' } });
  const workedYesRes = engine.resolveFieldValue('workedBefore', workedYesProfile, {
    tagName: 'select',
    label: 'Have you worked here before?'
  });
  assert.equal(
    engine.pickOptionForResolved(
      [
        { value: 'never', text: 'I have never worked here' },
        { value: 'not', text: 'I did not work there' }
      ],
      workedYesRes
    ),
    null
  );

  // 3. Paired Ashby Yes/No question above the basis dropdown still classifies and matches properly
  const ashbyYesNoField = {
    tagName: 'input',
    type: 'radio',
    label: 'Do you currently have the legal right to work in the country where you are applying for this position, without requiring employer sponsorship?*',
    groupLabel: 'Do you currently have the legal right to work in the country where you are applying for this position, without requiring employer sponsorship?*',
    options: [
      { value: 'yes', text: 'Yes, I do not require sponsorship now or in the future.' },
      { value: 'no_now', text: 'No, I require sponsorship now.' },
      { value: 'no_future', text: 'No, I will require sponsorship in the future.' },
      { value: 'unsure', text: 'Unsure.' }
    ]
  };
  assert.equal(engine.classifyFieldRaw(ashbyYesNoField), 'authorizedToWork');
  const ashbyYesNoRes = engine.resolveFieldValue('authorizedToWork', sampleProfile, ashbyYesNoField);
  assert.equal(engine.pickOptionForResolved(ashbyYesNoField.options, ashbyYesNoRes).value, 'yes');

  // 4. Ashby location, conditional "Selected 'Other'?" follow-up, and future-job-opportunities consent checkbox (EN/ES)
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', isCustomSelect: true, label: 'Where are you currently located?*' }),
    'location'
  );
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', isCustomSelect: true, label: '¿Dónde te encuentras ubicado actualmente?' }),
    'location'
  );
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', isCustomSelect: true, label: "Selected 'Other'? Please enter your location below." }),
    'customCheck'
  );
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', isCustomSelect: true, label: "Si seleccionaste 'Otro', indica tu ubicación." }),
    'customCheck'
  );
  assert.equal(
    engine.classifyFieldRaw({
      tagName: 'input',
      type: 'checkbox',
      label: 'I agree',
      groupLabel: 'Do you agree to allow Pleo to contact you about future job opportunities?'
    }),
    null
  );
  assert.equal(
    engine.classifyFieldRaw({
      tagName: 'input',
      type: 'checkbox',
      label: 'Acepto',
      groupLabel: '¿Aceptas que te contactemos sobre futuras ofertas de empleo?'
    }),
    null
  );
});

test('Bilingual resume file input classification, ATS parsing indicators, and post-ATS core correction', () => {
  // 1. Resume / CV file inputs (EN & ES)
  assert.equal(
    engine.classifyFileInput({ label: 'Upload Resume / CV', accept: '.pdf,.doc,.docx' }, 2),
    'resume'
  );
  assert.equal(
    engine.classifyFileInput({ label: 'Adjuntar curriculum vitae (PDF)', accept: 'application/pdf' }, 2),
    'resume'
  );
  assert.equal(
    engine.classifyFileInput({ nearbyText: 'Hoja de vida', name: 'document' }, 2),
    'resume'
  );
  // Single unlabeled PDF input falls back to resume
  assert.equal(
    engine.classifyFileInput({ accept: '.pdf' }, 1),
    'resume'
  );
  // Single image input must NOT be treated as resume
  assert.equal(
    engine.classifyFileInput({ accept: 'image/png,image/jpeg' }, 1),
    'ignore'
  );

  // 2. Negative guards and attribute/section disambiguation (EN & ES)
  assert.equal(
    engine.classifyFileInput({ label: 'Cover Letter' }, 2),
    'cover_letter'
  );
  assert.equal(
    engine.classifyFileInput({ id: 'cover-letter', name: 'job_application[cover_letter]' }, 2),
    'cover_letter'
  );
  assert.equal(
    engine.classifyFileInput({ id: 'coverLetterInput', dataTestId: 'coverLetter' }, 2),
    'cover_letter'
  );
  assert.equal(
    engine.classifyFileInput({ label: 'Carta de presentacion' }, 2),
    'cover_letter'
  );
  assert.equal(
    engine.classifyFileInput({ label: 'Carta de motivacion', id: 'carta-motivacion' }, 2),
    'cover_letter'
  );
  // Shared section header mentioning both Resume and Cover Letter must NOT hijack explicit Resume input
  assert.equal(
    engine.classifyFileInput(
      { label: 'Resume/CV *', id: 'resume', sectionHeader: 'Resume and Cover Letter' },
      2
    ),
    'resume'
  );
  assert.equal(
    engine.classifyFileInput(
      { label: 'Adjuntar CV *', id: 'cvUpload', sectionHeader: 'CV y Carta de presentacion' },
      2
    ),
    'resume'
  );
  assert.equal(
    engine.classifyFileInput(
      { label: 'Cover Letter', id: 'cover_letter', sectionHeader: 'Resume and Cover Letter' },
      2
    ),
    'cover_letter'
  );
  assert.equal(
    engine.classifyFileInput({ label: 'Recommendation letter / Carta de recomendacion' }, 2),
    'ignore'
  );
  assert.equal(
    engine.classifyFileInput({ label: 'Academic Transcript / Expediente academico' }, 2),
    'ignore'
  );
  assert.equal(
    engine.classifyFileInput({ label: 'Foto de perfil / Headshot' }, 2),
    'ignore'
  );
  assert.equal(
    engine.classifyFileInput({ label: 'Additional documents / Otros documentos' }, 2),
    'ignore'
  );

  // 3. ATS parsing text indicators (EN & ES)
  assert.equal(engine.isAtsParsingText('Parsing your resume...'), true);
  assert.equal(engine.isAtsParsingText('Analizando tu curriculum, espera un momento...'), true);
  assert.equal(engine.isAtsParsingText('Uploading CV file'), true);
  assert.equal(engine.isAtsParsingText('Submit application'), false);
  assert.equal(engine.isAtsParsingText('Enviar candidatura'), false);

  // 4. Smart post-ATS core field correction (requires identified ATS parser provenance)
  const corrOpts = { correctParsedCoreFields: true };
  assert.equal(
    engine.shouldCorrectParsedValue('lastName', 'Garcia', { value: 'Garcia Lopez' }, corrOpts, { fromAtsParser: true, parsedValue: 'Garcia' }),
    true
  );
  assert.equal(
    engine.shouldCorrectParsedValue('lastName', 'García López', { value: 'Garcia Lopez' }, corrOpts, { fromAtsParser: true, parsedValue: 'García López' }),
    false
  );
  assert.equal(
    engine.shouldCorrectParsedValue('phone', '600123456', { value: '+34 600 123 456' }, corrOpts, { fromAtsParser: true, parsedValue: '600123456' }),
    true
  );
  assert.equal(
    engine.shouldCorrectParsedValue('linkedin', 'linkedin.com/in/alex', { value: 'https://linkedin.com/in/alex' }, corrOpts, { fromAtsParser: true, parsedValue: 'linkedin.com/in/alex' }),
    true
  );
  assert.equal(
    engine.shouldCorrectParsedValue('email', 'parsed.wrong@example.invalid', { value: 'alicia@example.invalid' }, corrOpts, { fromAtsParser: true, parsedValue: 'parsed.wrong@example.invalid' }),
    true
  );
  assert.equal(
    engine.shouldCorrectParsedValue('firstSurname', 'Garca', { value: 'Garcia' }, corrOpts, { fromAtsParser: true, parsedValue: 'Garca' }),
    true
  );
  assert.equal(
    engine.shouldCorrectParsedValue('city', 'Madri', { value: 'Madrid' }, corrOpts, { fromAtsParser: true, parsedValue: 'Madri' }),
    true
  );
  // Negative guards: unknown, manual, extension-filled, user-touched, or edited-after-parser values must NOT be corrected
  assert.equal(
    engine.shouldCorrectParsedValue('email', 'edited@example.invalid', { value: 'alicia@example.invalid' }, corrOpts),
    false
  );
  assert.equal(
    engine.shouldCorrectParsedValue('email', 'edited@example.invalid', { value: 'alicia@example.invalid' }, corrOpts, { fromAtsParser: false, origin: 'user', userTouched: true }),
    false
  );
  assert.equal(
    engine.shouldCorrectParsedValue('email', 'edited@example.invalid', { value: 'alicia@example.invalid' }, corrOpts, { fromAtsParser: false, origin: 'extension' }),
    false
  );
  assert.equal(
    engine.shouldCorrectParsedValue('email', 'edited@example.invalid', { value: 'alicia@example.invalid' }, corrOpts, { fromAtsParser: true, parsedValue: 'parsed.wrong@example.invalid' }),
    false
  );
  assert.equal(
    engine.shouldCorrectParsedValue('lastName', 'Edited Surname', { value: 'Garcia Lopez' }, corrOpts, { fromAtsParser: true, parsedValue: 'Garcia', userTouched: true }),
    false
  );
  // Non-core fields (e.g. currentCompany / customRule) must NOT be overwritten by post-ATS correction
  assert.equal(
    engine.shouldCorrectParsedValue('currentCompany', 'Parsed Corp', { value: 'Acme Analytics' }, corrOpts, { fromAtsParser: true, parsedValue: 'Parsed Corp' }),
    false
  );
  assert.equal(
    engine.shouldCorrectParsedValue('lastName', 'Garcia', { value: 'Garcia Lopez' }, { correctParsedCoreFields: false }, { fromAtsParser: true, parsedValue: 'Garcia' }),
    false
  );

  // 5. Automation profile defaults remain empty/off for shareable privacy
  const clean = normalizeProfile({});
  assert.equal(clean.automation.bridgeUrl, '');
  assert.equal(clean.automation.bridgeToken, '');
  assert.equal(clean.automation.enableSubmittedEvent, false);
  assert.equal(clean.automation.correctParsedCoreFields, true);
});

test('Repeatable experience[] and education[] classification and resolution (EN/ES)', () => {
  const repProfile = normalizeProfile({
    experience: [
      {
        title: 'AI Engineer',
        company: 'Acme Analytics',
        location: 'Madrid, Spain',
        startMonth: '09',
        startYear: '2025',
        endMonth: '',
        endYear: '',
        current: true,
        description: 'Built internal ML pipelines.'
      },
      {
        title: 'Data Science Intern',
        company: 'Globex Labs',
        location: 'Remote',
        startMonth: '06',
        startYear: '2024',
        endMonth: '12',
        endYear: '2024',
        current: false,
        description: 'Evaluated retrieval benchmarks.'
      }
    ],
    education: [
      {
        school: 'Polytechnic University of Madrid (UPM)',
        degree: 'masters',
        fieldOfStudy: 'Artificial Intelligence',
        startYear: '2024',
        endYear: '2026',
        gpa: '8.9/10'
      },
      {
        school: 'University of Example',
        degree: 'bachelors',
        fieldOfStudy: 'Computer Science',
        startYear: '2020',
        endYear: '2024',
        gpa: '8.4/10'
      }
    ]
  });

  // 1. Indexed Workday/Greenhouse-style experience fields (EN)
  const expFields = [
    { tagName: 'input', type: 'text', name: 'workExperience[0].jobTitle', label: 'Job Title' },
    { tagName: 'input', type: 'text', name: 'workExperience[0].company', label: 'Company' },
    { tagName: 'input', type: 'checkbox', name: 'workExperience[0].current', label: 'I currently work here' },
    { tagName: 'input', type: 'text', name: 'workExperience[0].endDate', label: 'To' },
    { tagName: 'input', type: 'text', name: 'workExperience[1].jobTitle', label: 'Job Title' },
    { tagName: 'select', name: 'workExperience[1].startMonth', label: 'Start Month' },
    { tagName: 'textarea', name: 'workExperience[1].description', label: 'Role Description' }
  ];
  const expKinds = engine.resolveFormClassifications(expFields, repProfile);
  assert.deepEqual(expKinds, [
    'expJobTitle',
    'expCompany',
    'expCurrent',
    'expEndDate',
    'expJobTitle',
    'expStartMonth',
    'expDescription'
  ]);
  assert.equal(engine.resolveFieldValue('expJobTitle', repProfile, expFields[0]).value, 'AI Engineer');
  assert.equal(engine.resolveFieldValue('expCompany', repProfile, expFields[1]).value, 'Acme Analytics');
  assert.equal(engine.resolveFieldValue('expCurrent', repProfile, expFields[2]).checked, true);
  // Current job must NOT fill end date
  assert.equal(engine.resolveFieldValue('expEndDate', repProfile, expFields[3]), null);
  assert.equal(engine.resolveFieldValue('expJobTitle', repProfile, expFields[4]).value, 'Data Science Intern');
  const startMonthRes = engine.resolveFieldValue('expStartMonth', repProfile, expFields[5]);
  assert.equal(startMonthRes.value, 'June');
  assert.ok(startMonthRes.optionCandidates.includes('06'));
  assert.equal(engine.resolveFieldValue('expDescription', repProfile, expFields[6]).value, 'Evaluated retrieval benchmarks.');

  // 2. Spanish numbered section headers for Education
  const eduFieldsEs = [
    { tagName: 'input', type: 'text', sectionHeader: 'Formación académica 1', label: 'Universidad' },
    { tagName: 'select', sectionHeader: 'Formación académica 1', label: 'Titulación' },
    { tagName: 'input', type: 'text', sectionHeader: 'Formación académica 2', label: 'Centro / Universidad' },
    { tagName: 'input', type: 'text', sectionHeader: 'Formación académica 2', label: 'Año de graduación' }
  ];
  const eduKindsEs = engine.resolveFormClassifications(eduFieldsEs, repProfile);
  assert.deepEqual(eduKindsEs, ['eduSchool', 'eduDegree', 'eduSchool', 'eduEndYear']);
  assert.equal(engine.resolveFieldValue('eduSchool', repProfile, eduFieldsEs[0]).value, 'Polytechnic University of Madrid (UPM)');
  assert.equal(engine.resolveFieldValue('eduSchool', repProfile, eduFieldsEs[2]).value, 'University of Example');
  assert.equal(engine.resolveFieldValue('eduEndYear', repProfile, eduFieldsEs[3]).value, '2024');

  // 3. Negative guard: open motivation textarea outside experience block must NOT classify as expDescription
  const nonExpFields = [
    { tagName: 'textarea', label: 'Why do you want to join our company?' },
    { tagName: 'textarea', label: '¿Por qué quieres trabajar con nosotros?' }
  ];
  const nonExpKinds = engine.resolveFormClassifications(nonExpFields, repProfile);
  assert.ok(!nonExpKinds.includes('expDescription'));

  // 4. Empty defaults in DEFAULT_PROFILE
  const clean = normalizeProfile({});
  assert.deepEqual(clean.experience, []);
  assert.deepEqual(clean.education, []);
});

function buildMinimalZip(files) {
  // Pure JS ZIP builder (deflate-raw) for testing DOCX extraction
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const rawBuf = Buffer.from(f.content, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    localChunks.push(lh, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt32LE(offset, 42);

    centralChunks.push(cd, nameBuf);
    offset += lh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...localChunks, cdBuf, eocd]));
}

test('Stored resume normalization and local CV parser (EN/ES text, PDF FlateDecode + URI, DOCX, safe merge)', async () => {
  // 1. normalizeStoredResume
  assert.equal(normalizeStoredResume(null), null);
  assert.equal(normalizeStoredResume({ filename: 'cv.pdf' }), null);
  const stored = normalizeStoredResume({
    filename: 'CV_Alex_Garcia.pdf',
    mimeType: 'application/pdf',
    size: 4096,
    updatedAt: '2026-12-13T10:00:00.000Z',
    bytesBase64: 'JVBERi0xLjQ='
  });
  assert.equal(stored.filename, 'CV_Alex_Garcia.pdf');
  assert.equal(stored.size, 4096);

  // 2. Bilingual English CV text extraction
  const enCvText = [
    'Alex M. Carter',
    'Senior Software Engineer',
    'London, United Kingdom | +44 7700 900123 | alex.carter@example.org',
    'linkedin.com/in/alex-carter-dev | github.com/alexcarter | https://alexcarter.dev',
    '',
    'Experience',
    'Senior Software Engineer | Acme Cloud | Sep 2023 - Present',
    '- Built distributed backend APIs.',
    'Software Engineer | Beta Systems | Jan 2021 - Aug 2023',
    '- Delivered analytics pipelines.',
    '',
    'Education',
    'MSc in Artificial Intelligence - University of Example | 2025 - 2027 (Expected)',
    'BSc in Computer Science - Polytechnic University of Example | 2017 - 2021',
    '- GPA: 3.9/4.0',
    '',
    'Languages',
    'English: Native | Spanish: B2'
  ].join('\n');

  const enPatch = cvParser.parseCvTextToProfilePatch(enCvText, []);
  assert.equal(enPatch.personal.firstName, 'Alex');
  assert.equal(enPatch.personal.middleName, 'M');
  assert.equal(enPatch.personal.firstSurname, 'Carter');
  assert.equal(enPatch.personal.email, 'alex.carter@example.org');
  assert.equal(enPatch.personal.phoneCountryCode, '+44');
  assert.equal(enPatch.personal.phoneNumber, '7700900123');
  assert.equal(enPatch.personal.phoneCountryNameEn, 'United Kingdom');
  assert.equal(enPatch.personal.linkedin, 'https://www.linkedin.com/in/alex-carter-dev');
  assert.equal(enPatch.personal.github, 'https://github.com/alexcarter');
  assert.equal(enPatch.personal.portfolio, 'https://alexcarter.dev');
  assert.equal(enPatch.location.city, 'London');
  assert.equal(enPatch.location.countryEn, 'United Kingdom');
  assert.equal(enPatch.location.countryIso, 'GB');
  assert.equal(enPatch.career.englishLevel, 'Native');
  assert.equal(enPatch.career.spanishLevel, 'B2');
  assert.equal(enPatch.career.highestDegree, 'bachelors');
  assert.equal(enPatch.career.graduationYear, '2021');
  assert.equal(enPatch.career.gpa, '3.9/4.0');
  assert.equal(enPatch.career.expectedDegree, 'masters');
  assert.equal(enPatch.career.expectedGraduationYear, '2027');
  assert.equal(enPatch.career.currentCompany, 'Acme Cloud');
  assert.equal(enPatch.career.currentTitle, 'Senior Software Engineer');
  assert.equal(enPatch.experience.length, 2);
  assert.equal(enPatch.experience[0].current, true);
  assert.equal(enPatch.education.length, 2);

  // 3. Bilingual Spanish CV text extraction (ALL CAPS two surnames + postal code)
  const esCvText = [
    'Curriculum Vitae',
    'ALEX GARCIA LOPEZ',
    '28001 Madrid, Espana | +34 600 123 456 | alex.garcia@example.es',
    '',
    'Experiencia Laboral',
    'Ingeniero de Datos - Acme Analytics | Ene 2024 - Actualidad',
    '',
    'Formacion Academica',
    'Grado en Ingenieria Informatica - Universidad de Ejemplo | 2020 - 2024',
    'Nota media: 8.7/10',
    '',
    'Idiomas',
    'Espanol: Nativo',
    'Ingles: Avanzado (C1)'
  ].join('\n');

  const esPatch = cvParser.parseCvTextToProfilePatch(esCvText, []);
  assert.equal(esPatch.personal.firstName, 'Alex');
  assert.equal(esPatch.personal.firstSurname, 'Garcia');
  assert.equal(esPatch.personal.secondSurname, 'Lopez');
  assert.equal(esPatch.personal.phoneCountryCode, '+34');
  assert.equal(esPatch.personal.phoneNumber, '600123456');
  assert.equal(esPatch.personal.phoneCountryNameEs, 'Espana');
  assert.equal(esPatch.location.postalCode, '28001');
  assert.equal(esPatch.location.city, 'Madrid');
  assert.equal(esPatch.location.countryIso, 'ES');
  assert.equal(esPatch.career.spanishLevel, 'Native');
  assert.equal(esPatch.career.englishLevel, 'C1');
  assert.equal(esPatch.career.highestDegree, 'bachelors');
  assert.equal(esPatch.career.graduationYear, '2024');
  assert.equal(esPatch.career.currentCompany, 'Acme Analytics');

  // 4. Negative guards: job title header is not a name, Remote is not a city, sensitive screening untouched
  const guardedPatch = cvParser.parseCvTextToProfilePatch(
    'Software Engineer\nRemote, Spain\nalex@example.com',
    []
  );
  assert.equal(guardedPatch.personal.firstName, undefined);
  assert.equal(guardedPatch.location.city, undefined);
  assert.equal(guardedPatch.location.countryIso, 'ES');
  assert.equal(guardedPatch.screening, undefined);

  // 5. Real compressed PDF (FlateDecode + /URI link annotations)
  const pdfContent = 'BT /F1 12 Tf 72 720 Td (Alex Garcia Lopez) Tj 0 -16 Td (Madrid, Spain | +34 611 222 333) Tj 0 -16 Td (LinkedIn | GitHub) Tj ET';
  const compressedPdfStream = zlib.deflateSync(Buffer.from(pdfContent, 'latin1'));
  const pdfBuf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Annot /A << /URI (mailto:alex.pdf@example.com) >> >>\nendobj\n', 'latin1'),
    Buffer.from('2 0 obj\n<< /Type /Annot /A << /URI (https://www.linkedin.com/in/alex-pdf) >> >>\nendobj\n', 'latin1'),
    Buffer.from('3 0 obj\n<< /Type /Annot /A << /URI (https://github.com/alexpdf) >> >>\nendobj\n', 'latin1'),
    Buffer.from(`4 0 obj\n<< /Length ${compressedPdfStream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
    compressedPdfStream,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1')
  ]);

  const parsedPdf = await cvParser.parseResumeFile(new Uint8Array(pdfBuf), 'resume.pdf', 'application/pdf');
  assert.equal(parsedPdf.patch.personal.firstName, 'Alex');
  assert.equal(parsedPdf.patch.personal.firstSurname, 'Garcia');
  assert.equal(parsedPdf.patch.personal.secondSurname, 'Lopez');
  assert.equal(parsedPdf.patch.personal.email, 'alex.pdf@example.com');
  assert.equal(parsedPdf.patch.personal.linkedin, 'https://www.linkedin.com/in/alex-pdf');
  assert.equal(parsedPdf.patch.personal.github, 'https://github.com/alexpdf');
  assert.equal(parsedPdf.patch.location.city, 'Madrid');

  // 6. Real DOCX (ZIP + deflated word/document.xml + rels hyperlinks)
  const docxBytes = buildMinimalZip([
    {
      name: 'word/document.xml',
      content:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<w:document><w:body>' +
        '<w:p><w:r><w:t>Alex Rivera</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>Berlin, Germany | +49 151 23456789 | alex.rivera@example.de</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>Languages</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>English: C1</w:t></w:r></w:p>' +
        '</w:body></w:document>'
    },
    {
      name: 'word/_rels/document.xml.rels',
      content:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships><Relationship Id="rId1" Target="https://github.com/alexrivera"/></Relationships>'
    }
  ]);

  const parsedDocx = await cvParser.parseResumeFile(
    docxBytes,
    'resume.docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
  assert.equal(parsedDocx.patch.personal.firstName, 'Alex');
  assert.equal(parsedDocx.patch.personal.firstSurname, 'Rivera');
  assert.equal(parsedDocx.patch.personal.email, 'alex.rivera@example.de');
  assert.equal(parsedDocx.patch.personal.phoneCountryCode, '+49');
  assert.equal(parsedDocx.patch.personal.github, 'https://github.com/alexrivera');
  assert.equal(parsedDocx.patch.location.city, 'Berlin');
  assert.equal(parsedDocx.patch.location.countryIso, 'DE');
  assert.equal(parsedDocx.patch.career.englishLevel, 'C1');

  // 7. Safe merge preserves existing values + bridge config when overwrite=false, updates when overwrite=true
  const existing = normalizeProfile({
    personal: { firstName: 'ManualName' },
    screening: { authorizedToWork: 'yes', requireSponsorship: 'no' },
    automation: { bridgeUrl: 'http://127.0.0.1:48123' }
  });
  const mergedNoOverwrite = cvParser.mergeParsedCvIntoProfile(existing, esPatch, { overwrite: false });
  assert.equal(mergedNoOverwrite.profile.personal.firstName, 'ManualName');
  assert.equal(mergedNoOverwrite.profile.personal.firstSurname, 'Garcia');
  assert.equal(mergedNoOverwrite.profile.screening.authorizedToWork, 'yes');
  assert.equal(mergedNoOverwrite.profile.automation.bridgeUrl, 'http://127.0.0.1:48123');
  assert.ok(mergedNoOverwrite.skippedFields.includes('personal.firstName'));
  assert.ok(mergedNoOverwrite.appliedFields.includes('personal.firstSurname'));

  const mergedOverwrite = cvParser.mergeParsedCvIntoProfile(existing, esPatch, { overwrite: true });
  assert.equal(mergedOverwrite.profile.personal.firstName, 'Alex');
  assert.equal(mergedOverwrite.profile.screening.authorizedToWork, 'yes');
  assert.equal(mergedOverwrite.profile.automation.bridgeUrl, 'http://127.0.0.1:48123');
});

test('Declaration and privacy consent guards (EN/ES): NDA, background checks, identity verification, right-to-work notices, and default off', () => {
  const defaultProf = normalizeProfile({});
  const privacyEnabledProf = normalizeProfile({
    screening: {
      autoCheckPrivacyConsent: true,
      authorizedToWork: 'yes',
      nonCompeteAgreement: 'no'
    }
  });

  // 1. Pure privacy/GDPR notices classify as privacyConsent, stay unchecked on default profile, and check only when opted in
  const privacyFields = [
    { tagName: 'input', type: 'checkbox', label: 'I have read and agree to the Applicant Privacy Notice' },
    { tagName: 'input', type: 'checkbox', label: 'He leido y acepto la Politica de Privacidad y proteccion de datos (RGPD)' },
    { tagName: 'input', type: 'checkbox', label: 'I consent to the processing of my personal data for recruitment' },
    { tagName: 'input', type: 'checkbox', label: 'Consiento el tratamiento de mis datos personales conforme a la LOPDGDD' },
    { tagName: 'select', label: 'Do you accept our Privacy Policy?' }
  ];
  for (const field of privacyFields) {
    assert.equal(engine.classifyFieldRaw(field), 'privacyConsent', `Expected privacyConsent for: ${field.label}`);
    assert.equal(engine.isDeclarationField(field), true, `Expected declaration flag for: ${field.label}`);
    const defaultRes = engine.resolveFieldValue('privacyConsent', defaultProf, field);
    assert.equal(defaultRes.checked, false);
    assert.equal(defaultRes.value, '');
    const optedInRes = engine.resolveFieldValue('privacyConsent', privacyEnabledProf, field);
    assert.equal(optedInRes.checked, true);
  }

  // 2. Non-privacy declarations (Woven/Wave/Sysdig patterns + EN/ES siblings) must NEVER classify as privacyConsent or auto-fill
  const protectedDeclarations = [
    // Woven-style NDA & background check
    { tagName: 'input', type: 'checkbox', label: 'I have read and agree to the Candidate Non-Disclosure Agreement (NDA)' },
    { tagName: 'input', type: 'checkbox', label: 'I agree', groupLabel: 'Applicant N.D.A. Acknowledgement' },
    { tagName: 'input', type: 'checkbox', label: 'He leido y acepto el acuerdo de confidencialidad (NDA) y no divulgacion' },
    { tagName: 'input', type: 'checkbox', label: 'I acknowledge and consent to a pre-employment background check' },
    { tagName: 'input', type: 'checkbox', label: 'Consiento la comprobacion de antecedentes penales y laborales' },
    // Wave-style future background check + no-issues declaration
    {
      tagName: 'input',
      type: 'checkbox',
      label: 'I understand and agree that an offer of employment is contingent upon a future background check and I foresee no issues with the result'
    },
    {
      tagName: 'input',
      type: 'checkbox',
      label: 'Acepto que la contratacion quede supeditada a una futura verificacion de antecedentes y no preveo ningun problema con el resultado'
    },
    {
      tagName: 'input',
      type: 'radio',
      label: 'Do you agree to a future background check and anticipate no issues with the result?',
      options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }]
    },
    // Sysdig-style right-to-work, background & identity verification notices (standalone & combined)
    {
      tagName: 'input',
      type: 'checkbox',
      label: 'I acknowledge that I must hold the legal right to work in the country of employment'
    },
    {
      tagName: 'input',
      type: 'checkbox',
      label: 'Reconozco el aviso sobre el derecho legal a trabajar y autorizacion laboral'
    },
    {
      tagName: 'input',
      type: 'checkbox',
      label: 'I acknowledge and consent to background and identity verification checks'
    },
    {
      tagName: 'input',
      type: 'checkbox',
      label: 'Acepto el aviso de verificacion de identidad y comprobacion de antecedentes'
    },
    {
      tagName: 'select',
      label: 'Right to work and background/identity verification notice: I acknowledge the notice',
      options: [{ value: 'yes', text: 'Yes, I acknowledge' }, { value: 'no', text: 'No' }]
    },
    {
      tagName: 'input',
      type: 'radio',
      label: 'Aviso sobre derecho a trabajar: reconozco que debo acreditar mi permiso de trabajo',
      options: [{ value: 'si', text: 'Si' }, { value: 'no', text: 'No' }]
    },
    // Combined privacy + protected declarations must also stay excluded from privacyConsent
    {
      tagName: 'input',
      type: 'checkbox',
      label: 'I have read the Privacy Policy and consent to a background check and NDA'
    },
    {
      tagName: 'input',
      type: 'checkbox',
      label: 'Acepto la politica de privacidad, la verificacion de identidad y el derecho a trabajar'
    },
    // Generic terms / truthfulness attestations without privacy context
    { tagName: 'input', type: 'checkbox', label: 'I agree to the terms and conditions' },
    { tagName: 'input', type: 'checkbox', label: 'I certify that all information provided is true and accurate' },
    { tagName: 'input', type: 'checkbox', label: 'Certifico que la informacion proporcionada es veraz y completa' }
  ];

  for (const field of protectedDeclarations) {
    assert.equal(engine.classifyFieldRaw(field), null, `Expected null classification for declaration: ${field.label}`);
    assert.equal(engine.isDeclarationField(field), true, `Expected isDeclarationField=true for: ${field.label}`);
  }

  // 3. Marketing / future-opportunities checkboxes (Veepee/AiFi/Lodgify) stay null and are NOT flagged as declarations
  const marketingBoxes = [
    { tagName: 'input', type: 'checkbox', label: 'Subscribe to our marketing newsletter and job alerts' },
    { tagName: 'input', type: 'checkbox', label: 'Acepto recibir comunicaciones comerciales y futuras oportunidades' },
    { tagName: 'input', type: 'checkbox', label: 'I agree', groupLabel: 'Join our talent community for future job opportunities' },
    { tagName: 'input', type: 'checkbox', label: 'Quiero recibir alertas de empleo y novedades promocionales' }
  ];
  for (const box of marketingBoxes) {
    assert.equal(engine.classifyFieldRaw(box), null, `Expected null for marketing box: ${box.label}`);
    assert.equal(engine.isDeclarationField(box), false, `Expected isDeclarationField=false for marketing box: ${box.label}`);
  }

  // 4. Genuine authorizedToWork and nonCompeteAgreement questions still classify properly
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'select', label: 'Are you legally authorized to work in Spain?' }),
    'authorizedToWork'
  );
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'select', label: 'Tienes derecho a trabajar en Espana?' }),
    'authorizedToWork'
  );
  assert.equal(
    engine.classifyFieldRaw({
      tagName: 'select',
      label: 'Do you have any non-compete, non-solicitation, confidentiality, or other agreement(s) that may limit your ability to perform this role?'
    }),
    'nonCompeteAgreement'
  );
});

test('Name field guards (EN/ES): pronunciation, referrer/third-party, and conditional legal/alternate names stay blank', () => {
  // 1. Affirm-style Greenhouse form: First Name, Last Name, Preferred Name, Name Pronunciation, Pronouns
  const affirmFields = [
    { tagName: 'input', type: 'text', id: 'first_name', label: 'First Name *' },
    { tagName: 'input', type: 'text', id: 'last_name', label: 'Last Name *' },
    { tagName: 'input', type: 'text', id: 'question_33220215003', label: 'Preferred Name *' },
    { tagName: 'input', type: 'text', id: 'question_33220216003', label: 'Name Pronunciation' },
    { tagName: 'select', id: 'question_33220217003', label: 'Pronouns *' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(affirmFields), [
    'firstName',
    'lastName',
    'preferredName',
    'customCheck',
    'pronouns'
  ]);
  assert.equal(engine.resolveFieldValue('firstName', sampleProfile, affirmFields[0]).value, 'Alex');
  assert.equal(engine.resolveFieldValue('preferredName', sampleProfile, affirmFields[2]).value, 'Alex');
  assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, affirmFields[3]), null);

  // 2. Palantir-style Lever form: Full name, Preferred Name, Name Pronunciation | How do you pronounce your name?
  const palantirFields = [
    { tagName: 'input', type: 'text', name: 'name', label: 'Full name *' },
    {
      tagName: 'input',
      type: 'text',
      name: 'cards[1][field0]',
      label: 'Preferred Name | What would you like us to call you?'
    },
    {
      tagName: 'input',
      type: 'text',
      name: 'cards[1][field1]',
      label: 'Name Pronunciation | How do you pronounce your name?'
    }
  ];
  assert.deepEqual(engine.resolveFormClassifications(palantirFields), [
    'fullName',
    'preferredName',
    'customCheck'
  ]);
  assert.equal(engine.resolveFieldValue('fullName', sampleProfile, palantirFields[0]).value, 'Alex García López');
  assert.equal(engine.resolveFieldValue('preferredName', sampleProfile, palantirFields[1]).value, 'Alex');
  assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, palantirFields[2]), null);

  // 3. Wave-style Lever form: Full name + employee referral name question
  const waveFields = [
    { tagName: 'input', type: 'text', name: 'name', label: 'Full name *' },
    {
      tagName: 'input',
      type: 'text',
      name: 'cards[2][field0]',
      label: 'If you were referred by a Wave employee, please provide the name of the person who referred you here.'
    }
  ];
  assert.deepEqual(engine.resolveFormClassifications(waveFields), ['fullName', 'customCheck']);
  assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, waveFields[1]), null);

  // 4. Cloudflare-style Greenhouse form: First Name, Last Name, Preferred First Name, Legal Name (if different than above)
  const cloudflareFields = [
    { tagName: 'input', type: 'text', id: 'first_name', label: 'First Name *' },
    { tagName: 'input', type: 'text', id: 'last_name', label: 'Last Name *' },
    { tagName: 'input', type: 'text', id: 'preferred_name', label: 'Preferred First Name' },
    { tagName: 'input', type: 'text', id: 'question_69040511', label: 'Legal Name (if different than above)' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(cloudflareFields), [
    'firstName',
    'lastName',
    'preferredName',
    'customCheck'
  ]);
  assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, cloudflareFields[3]), null);

  // 5. Standalone Legal Name / Full Legal Name / Legal Full Name alongside First Name or Full Name also stays blank
  assert.deepEqual(
    engine.resolveFormClassifications([
      { tagName: 'input', type: 'text', label: 'First Name' },
      { tagName: 'input', type: 'text', label: 'Last Name' },
      { tagName: 'input', type: 'text', label: 'Legal Name' },
      { tagName: 'input', type: 'text', label: 'Full Legal Name' },
      { tagName: 'input', type: 'text', label: 'Legal Full Name' }
    ]),
    ['firstName', 'lastName', 'customCheck', 'customCheck', 'customCheck']
  );
  assert.deepEqual(
    engine.resolveFormClassifications([
      { tagName: 'input', type: 'text', label: 'Nombre completo' },
      { tagName: 'input', type: 'text', label: 'Nombre legal' }
    ]),
    ['fullName', 'customCheck']
  );

  // 6. Bilingual (EN/ES) siblings for pronunciation, referrer/3rd-party, conditional/former/meta name questions
  const nonCandidateNameFields = [
    // Pronunciation / phonetics (EN & ES)
    { tagName: 'input', type: 'text', label: 'How do you pronounce your name?' },
    { tagName: 'input', type: 'text', label: 'How is your name pronounced?' },
    { tagName: 'input', type: 'text', label: 'Preferred Name Pronunciation' },
    { tagName: 'input', type: 'text', label: 'First Name Pronunciation' },
    { tagName: 'input', type: 'text', label: 'Phonetic Spelling' },
    { tagName: 'input', type: 'text', label: 'Name (Phonetic)' },
    { tagName: 'input', type: 'text', id: 'namePronunciation', label: '' },
    { tagName: 'input', type: 'text', label: 'Pronunciacion del nombre' },
    { tagName: 'input', type: 'text', label: 'Como se pronuncia tu nombre?' },
    { tagName: 'input', type: 'text', label: 'Como pronuncias tu nombre?' },
    { tagName: 'input', type: 'text', label: 'Nombre fonetico' },
    { tagName: 'input', type: 'text', label: 'Transcripcion fonetica del nombre' },
    // Referrer / recommender / 3rd party (EN & ES)
    { tagName: 'input', type: 'text', label: 'Who referred you?' },
    { tagName: 'input', type: 'text', label: 'Referred by (Full Name)' },
    { tagName: 'input', type: 'text', label: "Referrer's First Name" },
    { tagName: 'input', type: 'text', label: 'Employee Referral Name' },
    { tagName: 'input', type: 'text', label: 'Name of person who recommended you' },
    { tagName: 'input', type: 'text', label: 'Did someone refer you? Enter their name' },
    { tagName: 'input', type: 'text', label: 'If you know someone at Acme, share their name' },
    { tagName: 'input', type: 'text', label: 'Emergency Contact Full Name' },
    { tagName: 'input', type: 'text', label: "Manager's First Name" },
    { tagName: 'input', type: 'text', label: 'Nombre de la persona que te recomendo' },
    { tagName: 'input', type: 'text', label: 'Nombre de quien te refirio' },
    { tagName: 'input', type: 'text', label: 'Si fuiste referido por alguien, indica su nombre' },
    { tagName: 'input', type: 'text', label: 'Nombre completo del recomendador' },
    { tagName: 'input', type: 'text', label: 'Nombre del referente' },
    { tagName: 'input', type: 'text', label: 'Nombre completo del reclutador' },
    { tagName: 'input', type: 'text', label: 'Nombre de contacto de emergencia' },
    // Conditional / alternate / former / meta questions (EN & ES)
    { tagName: 'input', type: 'text', label: 'Legal Name (if different from above)' },
    { tagName: 'input', type: 'text', label: 'Legal Name (if different from preferred name)' },
    { tagName: 'input', type: 'text', label: 'Legal First Name (if different)' },
    { tagName: 'input', type: 'text', label: 'Full Legal Name (only if different)' },
    { tagName: 'input', type: 'text', label: 'Nombre legal (si es diferente al anterior)' },
    { tagName: 'input', type: 'text', label: 'Nombre legal (si es distinto del anterior)' },
    { tagName: 'input', type: 'text', label: 'Nombre legal completo (solo si es diferente)' },
    { tagName: 'input', type: 'text', label: 'Former Last Name' },
    { tagName: 'input', type: 'text', label: 'Maiden Name' },
    { tagName: 'input', type: 'text', label: 'Other Names Used' },
    { tagName: 'input', type: 'text', label: 'Nombre anterior' },
    { tagName: 'input', type: 'text', label: 'Apellido de soltera' },
    { tagName: 'input', type: 'text', label: 'Has your name changed?' },
    { tagName: 'select', label: 'Does your name match your passport?' },
    { tagName: 'textarea', label: 'Your name details or explanation' }
  ];

  for (const field of nonCandidateNameFields) {
    const kind = engine.classifyFieldRaw(field);
    assert.equal(kind, 'customCheck', `Expected customCheck for non-candidate name field: ${field.label || field.id}`);
    assert.equal(
      engine.resolveFieldValue(kind, sampleProfile, field),
      null,
      `Expected null resolved value for: ${field.label || field.id}`
    );
  }

  // 7. Positive guards: legitimate First Name, Full Name, Preferred Name, Workday Legal Name section, Pronouns
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', id: 'q1', label: 'Preferred First Name' }),
    'preferredName'
  );
  assert.equal(
    engine.classifyFieldRaw({
      tagName: 'input',
      type: 'text',
      label: 'Preferred Name (if different from legal name)'
    }),
    'preferredName'
  );
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', label: 'Nombre preferido' }),
    'preferredName'
  );
  assert.equal(
    engine.classifyFieldRaw({
      tagName: 'input',
      type: 'text',
      label: 'First Name',
      groupLabel: 'Name and Address'
    }),
    'firstName'
  );
  assert.deepEqual(
    engine.resolveFormClassifications([
      {
        tagName: 'input',
        type: 'text',
        dataAutomationId: 'legalNameSection_firstName',
        groupLabel: 'Legal Name',
        label: 'First Name *'
      },
      {
        tagName: 'input',
        type: 'text',
        dataAutomationId: 'legalNameSection_lastName',
        groupLabel: 'Legal Name',
        label: 'Last Name *'
      }
    ]),
    ['firstName', 'lastName']
  );
  assert.equal(
    engine.classifyFieldRaw({ tagName: 'input', type: 'text', id: 'preferredPronoun', label: '' }),
    'pronouns'
  );
  const noPreferredProfile = normalizeProfile({
    personal: { firstName: 'Alex', firstSurname: 'García', secondSurname: 'López' }
  });
  assert.equal(
    engine.resolveFieldValue('preferredName', noPreferredProfile, { tagName: 'input', label: 'Preferred Name' }).value,
    'Alex'
  );
});

test('Referral source (EN/ES): recognizes past-tense/alt phrasings, prefers exact match, and leaves ambiguous variants pending', () => {
  // 1. Palantir: "Please tell us how you heard about this opportunity." select with exact "LinkedIn"
  const palantirSelect = {
    tagName: 'select',
    label: 'Please tell us how you heard about this opportunity.',
    options: [
      { value: '', text: 'Select...' },
      { value: '1', text: 'Agency or Non-Palantir Recruiter' },
      { value: '2', text: 'Glassdoor' },
      { value: '3', text: 'Job Board (Indeed, Monster, etc.)' },
      { value: '4', text: 'LinkedIn' },
      { value: '5', text: 'Palantir Website' },
      { value: '6', text: 'Other' }
    ]
  };
  assert.equal(engine.classifyFieldRaw(palantirSelect), 'referralSource');
  const palantirRes = engine.resolveFieldValue('referralSource', sampleProfile, palantirSelect);
  assert.equal(engine.pickOptionForResolved(palantirSelect.options, palantirRes).value, '4');

  // 2. Wealthfront: "How did you hear about us?" radio with "LinkedIn Job Postings" vs "LinkedIn Advertising" -> null (pending)
  const wealthfrontRadio = {
    tagName: 'input',
    type: 'radio',
    label: 'How did you hear about us?',
    options: [
      { value: 'LinkedIn Job Postings', text: 'LinkedIn Job Postings' },
      { value: 'LinkedIn Advertising', text: 'LinkedIn Advertising' },
      { value: 'Glassdoor', text: 'Glassdoor' },
      { value: 'Indeed', text: 'Indeed' },
      { value: 'Social Media (Facebook, Instagram, Twitter, etc.)', text: 'Social Media (Facebook, Instagram, Twitter, etc.)' },
      { value: 'Other', text: 'Other' }
    ]
  };
  assert.equal(engine.classifyFieldRaw(wealthfrontRadio), 'referralSource');
  const wealthfrontRes = engine.resolveFieldValue('referralSource', sampleProfile, wealthfrontRadio);
  assert.equal(engine.pickOptionForResolved(wealthfrontRadio.options, wealthfrontRes), null);

  // 3. Sysdig (control): "How did you hear about this job?" free-text input fills "LinkedIn"
  const sysdigInput = { tagName: 'input', type: 'text', label: 'How did you hear about this job?' };
  assert.equal(engine.classifyFieldRaw(sysdigInput), 'referralSource');
  assert.equal(engine.resolveFieldValue('referralSource', sampleProfile, sysdigInput).value, 'LinkedIn');

  // 4. Exact match wins even when distinct LinkedIn variants are also present
  const exactWithVariants = [
    { value: 'ads', text: 'LinkedIn Advertising' },
    { value: 'exact', text: 'LinkedIn' },
    { value: 'jobs', text: 'LinkedIn Job Postings' }
  ];
  assert.equal(engine.pickOptionForResolved(exactWithVariants, wealthfrontRes).value, 'exact');

  // 5. Explicit specific source in profile resolves unambiguously on Wealthfront and falls back on Palantir
  const adsProfile = normalizeProfile({ screening: { referralSource: 'LinkedIn Advertising' } });
  const adsRes = engine.resolveFieldValue('referralSource', adsProfile, wealthfrontRadio);
  assert.equal(engine.pickOptionForResolved(wealthfrontRadio.options, adsRes).value, 'LinkedIn Advertising');
  assert.equal(engine.pickOptionForResolved(palantirSelect.options, adsRes).value, '4');

  // 6. Single unambiguous LinkedIn variant is allowed, and non-LinkedIn fallback still works when no LinkedIn exists
  const singleVariant = [
    { value: 'li', text: 'LinkedIn (Job Board)' },
    { value: 'gd', text: 'Glassdoor' }
  ];
  assert.equal(engine.pickOptionForResolved(singleVariant, wealthfrontRes).value, 'li');

  const noLinkedInOptions = [
    { value: 'ev', text: 'University Event' },
    { value: 'jb', text: 'Online Job Board' },
    { value: 'ot', text: 'Other' }
  ];
  assert.equal(engine.pickOptionForResolved(noLinkedInOptions, wealthfrontRes).value, 'jb');

  // 7. Bilingual (EN/ES) ambiguity guards across sources
  const esAmbiguousLinkedIn = [
    { value: 'jobs', text: 'LinkedIn (Ofertas de empleo)' },
    { value: 'ads', text: 'LinkedIn (Publicidad)' },
    { value: 'sm', text: 'Redes sociales' }
  ];
  assert.equal(engine.pickOptionForResolved(esAmbiguousLinkedIn, wealthfrontRes), null);

  const indeedRes = engine.resolveFieldValue(
    'referralSource',
    normalizeProfile({ screening: { referralSource: 'Indeed' } }),
    wealthfrontRadio
  );
  assert.equal(
    engine.pickOptionForResolved(
      [
        { value: 'jobs', text: 'Indeed Job Postings' },
        { value: 'ads', text: 'Indeed Sponsored Ads' }
      ],
      indeedRes
    ),
    null
  );

  const referralRes = engine.resolveFieldValue(
    'referralSource',
    normalizeProfile({ screening: { referralSource: 'Referral' } }),
    wealthfrontRadio
  );
  assert.equal(
    engine.pickOptionForResolved(
      [
        { value: 'emp', text: 'Employee Referral' },
        { value: 'ext', text: 'External Referral' }
      ],
      referralRes
    ),
    null
  );

  // 8. Bilingual (EN/ES) question phrasings & negative guard
  const referralQuestions = [
    'Please tell us how you heard about this opportunity.',
    'How you heard about this role',
    'Where did you see this opening?',
    'How did you come across this position?',
    'What brought you to apply?',
    'Cuentanos como te enteraste de esta oferta',
    'Como nos has conocido?',
    'Donde viste la oferta?',
    'Por que medio supiste de esta vacante?',
    'Fuente de la candidatura'
  ];
  for (const label of referralQuestions) {
    assert.equal(
      engine.classifyFieldRaw({ tagName: 'select', label }),
      'referralSource',
      `Expected referralSource for: ${label}`
    );
  }
  assert.notEqual(
    engine.classifyFieldRaw({ tagName: 'select', label: 'Have you heard of our company before?' }),
    'referralSource'
  );
});

test('Target job location vs residence (EN/ES): AiFi/Sysdig applying-for location stays blank while Current location fills', () => {
  // 1. AiFi Lever topology: opportunityLocationId select + Current location input
  const aifiFields = [
    {
      tagName: 'select',
      name: 'opportunityLocationId',
      label: 'Which location are you applying for?',
      options: [
        { value: '', text: 'Select...' },
        { value: 'eu', text: 'Europe' },
        { value: 'lis', text: 'Lisbon' },
        { value: 'mad', text: 'Madrid' }
      ]
    },
    { tagName: 'input', type: 'text', name: 'location', id: 'location-input', label: 'Current location' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(aifiFields), ['customCheck', 'location']);
  assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, aifiFields[0]), null);
  assert.equal(engine.resolveFieldValue('location', sampleProfile, aifiFields[1]).value, 'Madrid, Spain');

  // 2. Sysdig Lever topology: required opportunityLocationId select ("Flexible, Spain" vs "Flexible - Serbia") + Current location
  const sysdigFields = [
    {
      tagName: 'select',
      name: 'opportunityLocationId',
      label: 'Which location are you applying for? *',
      options: [
        { value: '', text: 'Select...' },
        { value: 'es', text: 'Flexible, Spain' },
        { value: 'rs', text: 'Flexible - Serbia' }
      ]
    },
    { tagName: 'input', type: 'text', name: 'location', id: 'location-input', label: 'Current location' }
  ];
  assert.deepEqual(engine.resolveFormClassifications(sysdigFields), ['customCheck', 'location']);
  assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, sysdigFields[0]), null);
  assert.equal(engine.resolveFieldValue('location', sampleProfile, sysdigFields[1]).value, 'Madrid, Spain');

  // 3. Bilingual (EN/ES) target job/office location prompts must NOT infer from residence
  const targetLocationPrompts = [
    { tagName: 'select', label: 'What location are you applying to?' },
    { tagName: 'select', label: 'Which office are you applying for?' },
    { tagName: 'select', label: 'Preferred work location' },
    { tagName: 'select', label: 'Desired job location' },
    { tagName: 'select', label: 'Office location' },
    { tagName: 'select', label: 'Which city would you like to work in?' },
    { tagName: 'select', label: 'Which country are you applying to?' },
    { tagName: 'select', label: 'Location preference' },
    { tagName: 'input', type: 'text', id: 'jobLocation', label: 'Location' },
    { tagName: 'select', label: 'Para que ubicacion estas aplicando?' },
    { tagName: 'select', label: 'A que ubicacion presentas tu candidatura?' },
    { tagName: 'select', label: 'Ubicacion del puesto' },
    { tagName: 'select', label: 'Ubicacion deseada' },
    { tagName: 'select', label: 'Oficina preferida' },
    { tagName: 'select', label: 'En que ciudad te gustaria trabajar?' },
    { tagName: 'select', label: 'Para que pais solicitas el puesto?' },
    { tagName: 'select', label: 'Preferencia de ubicacion' }
  ];
  for (const field of targetLocationPrompts) {
    assert.equal(
      engine.classifyFieldRaw(field),
      'customCheck',
      `Expected customCheck for target job location field: ${field.label || field.id}`
    );
    assert.equal(engine.resolveFieldValue('customCheck', sampleProfile, field), null);
  }

  // 4. Positive guards: candidate residence/location fields still classify and fill normally (EN/ES)
  const residenceFields = [
    [{ tagName: 'input', type: 'text', label: 'Current location' }, 'location'],
    [{ tagName: 'input', type: 'text', label: 'Ubicacion actual' }, 'location'],
    [{ tagName: 'input', type: 'text', label: 'Where are you currently located?' }, 'location'],
    [{ tagName: 'input', type: 'text', label: 'Donde resides?' }, 'location'],
    [{ tagName: 'input', type: 'text', label: 'Lugar de residencia' }, 'location'],
    [{ tagName: 'input', type: 'text', label: 'Location (City)*' }, 'city'],
    [{ tagName: 'select', label: 'Country of residence *' }, 'country'],
    [{ tagName: 'select', label: 'Pais de residencia' }, 'country']
  ];
  for (const [field, expected] of residenceFields) {
    assert.equal(engine.classifyFieldRaw(field), expected, `Expected ${expected} for residence field: ${field.label}`);
  }
});

test('Demographic unconfigured vs explicit prefer_not_to_say (EN/ES) and LGBTQ/sexual orientation isolation', () => {
  // 1. Minimal profile with only name, surname, email leaves all demographic fields unconfigured
  const minimalProfile = normalizeProfile({
    personal: {
      firstName: 'Alex',
      firstSurname: 'García',
      email: 'alex.garcia@example.com'
    }
  });

  const demographicFields = [
    {
      kind: 'gender',
      field: {
        tagName: 'select',
        name: 'eeo[gender]',
        label: 'Gender',
        options: [
          { value: '', text: 'Select...' },
          { value: 'm', text: 'Male' },
          { value: 'f', text: 'Female' },
          { value: 'd', text: 'Decline to self-identify' }
        ]
      }
    },
    {
      kind: 'ethnicity',
      field: {
        tagName: 'select',
        name: 'eeo[race]',
        label: 'Race / Ethnicity',
        options: [
          { value: '', text: 'Select...' },
          { value: 'w', text: 'White' },
          { value: 'd', text: 'I prefer not to disclose' }
        ]
      }
    },
    {
      kind: 'veteranStatus',
      field: {
        tagName: 'select',
        name: 'eeo[veteran]',
        label: 'Veteran Status',
        options: [
          { value: '', text: 'Select...' },
          { value: 'n', text: 'I am not a protected veteran' },
          { value: 'd', text: 'I do not wish to answer' }
        ]
      }
    },
    {
      kind: 'disabilityStatus',
      field: {
        tagName: 'select',
        label: 'Voluntary Self-Identification of Disability',
        options: [
          { value: '', text: 'Select...' },
          { value: 'n', text: 'No, I do not have a disability' },
          { value: 'd', text: 'I do not want to answer' }
        ]
      }
    },
    {
      kind: 'pronouns',
      field: {
        tagName: 'select',
        label: 'Pronombres',
        options: [
          { value: '', text: 'Selecciona...' },
          { value: 'he', text: 'Él' },
          { value: 'd', text: 'Prefiero no responder' }
        ]
      }
    }
  ];

  for (const { kind, field } of demographicFields) {
    assert.equal(engine.classifyFieldRaw(field), kind);
    const res = engine.resolveFieldValue(kind, minimalProfile, field);
    assert.equal(res.value, '', `Expected empty value for unconfigured ${kind}`);
    assert.deepEqual(res.optionCandidates, [], `Expected empty candidates for unconfigured ${kind}`);
    assert.equal(engine.pickOptionForResolved(field.options, res), null, `Must not select any option for unconfigured ${kind}`);
  }

  // 2. LGBTQ+ / sexual orientation / transgender prompts must never classify as gender
  const lgbtqPrompts = [
    {
      tagName: 'select',
      label: 'Do you identify as a member of the LGBTQ+ community? (Lesbian, Gay, Bisexual, Transgender, Queer)',
      options: [
        { value: '', text: 'Select...' },
        { value: 'yes', text: 'Yes' },
        { value: 'no', text: 'No' },
        { value: 'decline', text: 'I do not wish to answer' }
      ]
    },
    {
      tagName: 'input',
      type: 'radio',
      label: 'Do you identify as transgender?',
      options: [
        { value: 'yes', text: 'Yes' },
        { value: 'no', text: 'No' },
        { value: 'decline', text: 'I do not wish to answer' }
      ]
    },
    {
      tagName: 'select',
      label: 'Gender or Transgender Status',
      options: [
        { value: '', text: 'Select...' },
        { value: 'yes', text: 'Yes' },
        { value: 'no', text: 'No' },
        { value: 'decline', text: 'Decline to self-identify' }
      ]
    },
    {
      tagName: 'select',
      label: 'Sexual Orientation or Gender Identity',
      options: [
        { value: '', text: 'Select...' },
        { value: 'decline', text: 'Prefer not to disclose' }
      ]
    },
    { tagName: 'select', label: '¿Perteneces a la comunidad LGTBI+ / LGBTQ+?' },
    { tagName: 'select', label: 'Orientación sexual' },
    { tagName: 'select', label: '¿Te identificas como persona transgénero?' }
  ];

  const genderDeclineProfile = normalizeProfile({
    screening: { gender: 'prefer_not_to_say' }
  });
  for (const field of lgbtqPrompts) {
    const kind = engine.classifyFieldRaw(field);
    assert.notEqual(kind, 'gender', `LGBTQ/orientation prompt must not classify as gender: ${field.label}`);
    assert.equal(kind, 'customCheck');
    assert.equal(engine.resolveFieldValue(kind, genderDeclineProfile, field), null);
  }

  // 3. Positive bilingual guards: standard Gender/Race/Veteran/Disability/Pronouns still classify
  const bilingualDemographicFields = [
    [{ tagName: 'select', label: 'Género' }, 'gender'],
    [{ tagName: 'select', label: 'Identidad de género' }, 'gender'],
    [{ tagName: 'select', label: 'Gender Identity', options: [{ value: 'w', text: 'Woman' }, { value: 'm', text: 'Man' }, { value: 'd', text: 'Decline to self-identify' }] }, 'gender'],
    [{ tagName: 'select', label: 'Raza / Etnia' }, 'ethnicity'],
    [{ tagName: 'select', label: 'Ethnic background' }, 'ethnicity'],
    [{ tagName: 'select', label: 'Estado de veterano' }, 'veteranStatus'],
    [{ tagName: 'select', label: 'Discapacidad' }, 'disabilityStatus'],
    [{ tagName: 'select', label: 'Pronombres' }, 'pronouns']
  ];
  for (const [field, expected] of bilingualDemographicFields) {
    assert.equal(engine.classifyFieldRaw(field), expected, `Expected ${expected} for ${field.label}`);
  }

  // 4. Explicit prefer_not_to_say applies ONLY to configured category and only where equivalent option exists
  const genderOnlyDecline = normalizeProfile({
    personal: { firstName: 'Alex', firstSurname: 'García', email: 'alex.garcia@example.com' },
    screening: { gender: 'prefer_not_to_say' }
  });

  const declineOptionSets = [
    { value: 'd', text: 'Decline to self-identify' },
    { value: 'd', text: 'I prefer not to disclose' },
    { value: 'd', text: 'I do not wish to answer' },
    { value: 'd', text: "I don't wish to answer" },
    { value: 'd', text: 'I do not want to answer' },
    { value: 'd', text: 'Prefer not to say' },
    { value: 'd', text: 'Prefiero no responder' },
    { value: 'd', text: 'Prefiero no contestar' },
    { value: 'd', text: 'No deseo responder' }
  ];
  for (const declineOpt of declineOptionSets) {
    const opts = [{ value: 'm', text: 'Male' }, { value: 'f', text: 'Female' }, declineOpt];
    const res = engine.resolveFieldValue('gender', genderOnlyDecline, { tagName: 'select', label: 'Gender', options: opts });
    assert.equal(engine.pickOptionForResolved(opts, res).value, 'd', `Failed to pick equivalent decline option: ${declineOpt.text}`);
  }

  // Other unconfigured categories stay empty when only gender is prefer_not_to_say
  assert.deepEqual(engine.resolveFieldValue('ethnicity', genderOnlyDecline, demographicFields[1].field).optionCandidates, []);
  assert.deepEqual(engine.resolveFieldValue('veteranStatus', genderOnlyDecline, demographicFields[2].field).optionCandidates, []);
  assert.deepEqual(engine.resolveFieldValue('disabilityStatus', genderOnlyDecline, demographicFields[3].field).optionCandidates, []);
  assert.deepEqual(engine.resolveFieldValue('pronouns', genderOnlyDecline, demographicFields[4].field).optionCandidates, []);

  // No equivalent option -> leaves untouched (must not pick "Non-binary", "Other", or "Not listed")
  const genderNoDecline = [
    { value: '', text: 'Select...' },
    { value: 'm', text: 'Male' },
    { value: 'f', text: 'Female' },
    { value: 'nb', text: 'Non-binary' }
  ];
  assert.equal(
    engine.pickOptionForResolved(genderNoDecline, engine.resolveFieldValue('gender', genderOnlyDecline, { tagName: 'select', label: 'Gender' })),
    null
  );

  const pronounsDecline = normalizeProfile({ personal: { pronouns: 'prefer_not_to_say' } });
  const pronounsNoDecline = [
    { value: '', text: 'Select...' },
    { value: 'he', text: 'He/Him' },
    { value: 'she', text: 'She/Her' },
    { value: 'nl', text: 'Not listed' }
  ];
  assert.equal(
    engine.pickOptionForResolved(pronounsNoDecline, engine.resolveFieldValue('pronouns', pronounsDecline, { tagName: 'select', label: 'Pronouns' })),
    null
  );

  // Explicit prefer_not_to_say works per-category for ethnicity, veteranStatus, disabilityStatus, pronouns
  const allDecline = normalizeProfile({
    personal: { pronouns: 'prefer_not_to_say' },
    screening: {
      gender: 'prefer_not_to_say',
      ethnicity: 'prefer_not_to_say',
      veteranStatus: 'prefer_not_to_say',
      disabilityStatus: 'prefer_not_to_say'
    }
  });
  for (const { kind, field } of demographicFields) {
    const res = engine.resolveFieldValue(kind, allDecline, field);
    const picked = engine.pickOptionForResolved(field.options, res);
    assert.equal(picked && picked.value, 'd', `Expected decline option 'd' for explicit prefer_not_to_say on ${kind}`);
  }
});

test('Country/condition-scoped work auth and sponsorship stay unanswered without residence/nationality inference (EN/ES)', () => {
  const spainProfile = normalizeProfile({
    personal: { firstName: 'Alex', firstSurname: 'García', email: 'alex.garcia@example.com' },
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

  // 1. Wave (Canada), Included Health (US), Wealthfront (H-1B), and named-country / condition-scoped questions (EN/ES)
  const scopedQuestions = [
    {
      kind: 'authorizedToWork',
      field: {
        tagName: 'select',
        label: 'Are you legally authorized to work in Canada without restrictions?',
        options: [
          { value: '', text: 'Select...' },
          { value: 'yes', text: 'Yes (PR, open work permit, etc.)' },
          { value: 'no', text: 'No' }
        ]
      }
    },
    {
      kind: 'authorizedToWork',
      field: {
        tagName: 'input',
        type: 'radio',
        label: 'Are you legally authorized to work in the United States?',
        options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }]
      }
    },
    {
      kind: 'requireSponsorship',
      field: {
        tagName: 'input',
        type: 'radio',
        label: 'Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?',
        options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }]
      }
    },
    {
      kind: 'requireSponsorship',
      field: {
        tagName: 'select',
        label: 'Will you require sponsorship for a U.S. visa or Green Card?',
        options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }]
      }
    },
    {
      kind: 'authorizedToWork',
      field: {
        tagName: 'select',
        label: 'Are you legally authorized to work in Spain?',
        options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }]
      }
    },
    {
      kind: 'authorizedToWork',
      field: {
        tagName: 'select',
        label: '¿Tienes permiso de trabajo en España o en la Unión Europea?',
        options: [{ value: 'si', text: 'Sí' }, { value: 'no', text: 'No' }]
      }
    },
    {
      kind: 'requireSponsorship',
      field: {
        tagName: 'select',
        label: '¿Necesitarás patrocinio de visado (por ejemplo, H-1B o Tarjeta Azul) para trabajar en EE. UU. o Canadá?',
        options: [{ value: 'si', text: 'Sí' }, { value: 'no', text: 'No' }]
      }
    },
    {
      kind: 'authorizedToWork',
      field: {
        tagName: 'select',
        label: 'Are you legally authorized to work?',
        options: [
          { value: '', text: 'Select...' },
          { value: 'yes', text: 'Yes (Citizen, Permanent Resident, Open Work Permit)' },
          { value: 'no', text: 'No' }
        ]
      }
    }
  ];

  for (const { kind, field } of scopedQuestions) {
    assert.equal(engine.classifyFieldRaw(field), kind);
    const res = engine.resolveFieldValue(kind, spainProfile, field);
    assert.equal(res.value, '', `Expected empty value for country/condition-scoped field: ${field.label}`);
    assert.deepEqual(res.optionCandidates, [], `Expected empty candidates for: ${field.label}`);
    assert.equal(engine.pickOptionForResolved(field.options, res), null);
  }

  // 2. Paired Included Health style form: Q1 specifies US, Q2 asks sponsorship without repeating US
  const pairedFields = [
    {
      tagName: 'input',
      type: 'radio',
      label: 'Are you legally authorized to work in the United States?',
      options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }]
    },
    {
      tagName: 'input',
      type: 'radio',
      label: 'Will you now or in the future require sponsorship for employment visa status?',
      options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }]
    }
  ];
  const pairedKinds = engine.resolveFormClassifications(pairedFields, spainProfile);
  assert.deepEqual(pairedKinds, ['authorizedToWork', 'requireSponsorship']);
  const workAuthContext = engine.analyzeFormWorkAuthContext(pairedFields, pairedKinds);
  assert.equal(workAuthContext.hasCountryScope, true);
  for (let i = 0; i < pairedFields.length; i++) {
    const res = engine.resolveFieldValue(pairedKinds[i], spainProfile, pairedFields[i], { workAuthContext });
    assert.equal(res.value, '');
    assert.deepEqual(res.optionCandidates, []);
  }

  // 3. Generic country-neutral questions (including lowercase "us" pronoun) still resolve normally
  const genericQuestions = [
    {
      kind: 'authorizedToWork',
      expected: 'yes',
      field: { tagName: 'select', label: 'Are you legally authorized to work?', options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }] }
    },
    {
      kind: 'requireSponsorship',
      expected: 'no',
      field: { tagName: 'select', label: 'Will you require us to sponsor you for employment?', options: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }] }
    },
    {
      kind: 'authorizedToWork',
      expected: 'si',
      field: { tagName: 'select', label: '¿Estás legalmente autorizado para trabajar?', options: [{ value: 'si', text: 'Sí' }, { value: 'no', text: 'No' }] }
    },
    {
      kind: 'requireSponsorship',
      expected: 'no',
      field: { tagName: 'select', label: '¿Necesitarás patrocinio de visado por nuestra parte?', options: [{ value: 'si', text: 'Sí' }, { value: 'no', text: 'No' }] }
    }
  ];
  const genericCtx = engine.analyzeFormWorkAuthContext(
    genericQuestions.map((q) => q.field),
    genericQuestions.map((q) => q.kind)
  );
  assert.equal(genericCtx.hasCountryScope, false);
  for (const { kind, expected, field } of genericQuestions) {
    assert.equal(engine.classifyFieldRaw(field), kind);
    const res = engine.resolveFieldValue(kind, spainProfile, field, { workAuthContext: genericCtx });
    assert.equal(engine.pickOptionForResolved(field.options, res).value, expected);
  }
});

test('Compound and conditional country/nationality/location prompts leave unresolved fields empty (EN/ES)', () => {
  const spainOnlyProfile = normalizeProfile({
    personal: { firstName: 'Alex', firstSurname: 'García', email: 'alex.garcia@example.com' },
    location: {
      countryEn: 'Spain',
      countryEs: 'España',
      countryIso: 'ES',
      nationalityEn: 'Spanish',
      nationalityEs: 'Española'
    }
  });

  // 1. Reported Grafana & Affirm prompts + EN/ES compound & conditional siblings must NOT auto-fill
  const unresolvedPrompts = [
    // Grafana Labs compound country + time zone & siblings
    { tagName: 'input', type: 'text', label: 'What country and time zone are you based in?' },
    { tagName: 'input', type: 'text', label: 'What country and timezone are you located in?' },
    { tagName: 'input', type: 'text', label: 'Country & Timezone' },
    { tagName: 'input', type: 'text', label: 'Country / Time zone' },
    { tagName: 'input', type: 'text', label: 'Current location and UTC offset' },
    { tagName: 'input', type: 'text', label: 'City, country, and time zone' },
    { tagName: 'input', type: 'text', label: '¿En qué país y zona horaria te encuentras?' },
    { tagName: 'input', type: 'text', label: 'País y huso horario' },
    { tagName: 'input', type: 'text', label: 'Ubicación actual y franja horaria' },
    // Compound nationality/country + extra unstored data or mixed fields
    { tagName: 'input', type: 'text', label: 'What is your nationality and country of residence?' },
    { tagName: 'input', type: 'text', label: 'Nacionalidad y país de residencia' },
    { tagName: 'input', type: 'text', label: 'Citizenship and passport number' },
    { tagName: 'input', type: 'text', label: 'Nacionalidad y número de pasaporte' },
    { tagName: 'input', type: 'text', label: 'Country of residence and visa status' },
    { tagName: 'input', type: 'text', label: 'Nationality and date of birth' },
    // Affirm conditional EU citizenship & siblings (EN/ES)
    {
      tagName: 'select',
      label: 'Are you an EU citizen (a citizen of European Union Member State)?',
      options: [{ value: '1', text: 'Yes' }, { value: '0', text: 'No' }]
    },
    {
      tagName: 'input',
      type: 'text',
      label: 'If you are not an EU citizen, what is your citizenship? (put n/a if you are a EU citizen)'
    },
    {
      tagName: 'input',
      type: 'text',
      label: 'If you are not a US citizen, what is your citizenship?'
    },
    {
      tagName: 'select',
      label: 'Unless you are an EU citizen, please select your nationality'
    },
    {
      tagName: 'input',
      type: 'text',
      label: 'Non-EU citizens: what is your citizenship? (write N/A for EU citizens)'
    },
    {
      tagName: 'input',
      type: 'text',
      label: 'Country of residence (if outside the EU)'
    },
    {
      tagName: 'input',
      type: 'text',
      label: 'Si no eres ciudadano de la UE, ¿cuál es tu nacionalidad? (indica N/A si eres ciudadano de la UE)'
    },
    {
      tagName: 'input',
      type: 'text',
      label: 'En caso de no tener nacionalidad española, indica tu nacionalidad'
    },
    {
      tagName: 'input',
      type: 'text',
      label: 'Solo si resides fuera de España, indica tu país de residencia'
    },
    {
      tagName: 'input',
      type: 'text',
      label: 'A menos que tengas ciudadanía comunitaria, ¿cuál es tu ciudadanía?'
    },
    // Non-primary / dual / boolean citizenship or country-membership questions
    { tagName: 'input', type: 'text', label: 'Second nationality' },
    { tagName: 'input', type: 'text', label: 'Other citizenship' },
    { tagName: 'input', type: 'text', label: 'Segunda nacionalidad' },
    { tagName: 'input', type: 'text', label: 'Doble nacionalidad' },
    { tagName: 'select', label: 'Do you have EU citizenship?', options: [{ value: 'y', text: 'Yes' }, { value: 'n', text: 'No' }] },
    { tagName: 'input', type: 'text', label: '¿Tienes nacionalidad española?' },
    { tagName: 'input', type: 'text', label: 'Do you live in an EU country?' },
    { tagName: 'select', label: 'Are you currently located in Spain?', options: [{ value: 'y', text: 'Yes' }, { value: 'n', text: 'No' }] },
    { tagName: 'input', type: 'text', label: 'If different from home address, enter mailing address' }
  ];

  for (const field of unresolvedPrompts) {
    const kind = engine.classifyFieldRaw(field);
    assert.equal(kind, 'customCheck', `Expected customCheck for compound/conditional field: ${field.label}`);
    assert.equal(engine.resolveFieldValue(kind, spainOnlyProfile, field), null);
  }

  // 2. City + Country compound prompt leaves blank when city is missing, fills "Madrid, Spain" when city is present
  const cityCountryField = { tagName: 'input', type: 'text', label: 'What city and country are you based in?' };
  const cityCountryEsField = { tagName: 'input', type: 'text', label: 'Ciudad y país' };
  for (const field of [cityCountryField, cityCountryEsField]) {
    const kind = engine.classifyFieldRaw(field);
    assert.equal(kind, 'location');
    assert.equal(engine.resolveFieldValue(kind, spainOnlyProfile, field).value, '');
  }
  assert.equal(engine.resolveFieldValue('location', sampleProfile, cityCountryField).value, 'Madrid, Spain');
  assert.equal(engine.resolveFieldValue('location', sampleProfile, cityCountryEsField).value, 'Madrid, España');

  // 3. Simple unconditional country, nationality, and location fields continue working (EN/ES)
  const simpleWorkingFields = [
    [{ tagName: 'input', type: 'text', label: 'Country*' }, 'country', 'Spain'],
    [{ tagName: 'select', label: 'Country/Region' }, 'country', 'Spain'],
    [{ tagName: 'select', label: 'Country / Territory' }, 'country', 'Spain'],
    [{ tagName: 'select', label: 'País / Región' }, 'country', 'España'],
    [{ tagName: 'input', type: 'text', label: 'Country of residence *' }, 'country', 'Spain'],
    [{ tagName: 'input', type: 'text', label: 'País de residencia' }, 'country', 'España'],
    [{ tagName: 'input', type: 'text', label: 'This role does require someone to work remotely from Spain. What is your current country of residence?' }, 'country', 'Spain'],
    [{ tagName: 'input', type: 'text', label: 'What country are you based in?' }, 'country', 'Spain'],
    [{ tagName: 'input', type: 'text', label: 'Nationality' }, 'nationality', 'Spanish'],
    [{ tagName: 'input', type: 'text', label: 'Citizenship' }, 'nationality', 'Spanish'],
    [{ tagName: 'input', type: 'text', label: 'Country of citizenship' }, 'nationality', 'Spanish'],
    [{ tagName: 'select', label: 'Nationality / Citizenship' }, 'nationality', 'Spanish'],
    [{ tagName: 'select', label: 'Citizenship / Country of citizenship' }, 'nationality', 'Spanish'],
    [{ tagName: 'input', type: 'text', label: 'Nacionalidad' }, 'nationality', 'Española'],
    [{ tagName: 'input', type: 'text', label: 'Ciudadanía' }, 'nationality', 'Española'],
    [{ tagName: 'select', label: 'Nacionalidad / Ciudadanía' }, 'nationality', 'Española'],
    [{ tagName: 'select', label: 'Spanish Citizenship' }, 'nationality', 'Spanish'],
    [{ tagName: 'input', type: 'text', label: 'Country', groupLabel: 'Location and Time Zone' }, 'country', 'Spain']
  ];

  for (const [field, expectedKind, expectedValue] of simpleWorkingFields) {
    const kind = engine.classifyFieldRaw(field);
    assert.equal(kind, expectedKind, `Expected ${expectedKind} for simple field: ${field.label}`);
    assert.equal(engine.resolveFieldValue(kind, spainOnlyProfile, field).value, expectedValue);
  }
});

test('HiBob/Uppy mixed document+image accept, plural Other documents guard, custom upload controls, and EU permit isolation (EN/ES)', () => {
  // 1. Mixed document + image accept (HiBob Uppy client/types list) classifies as resume when sole document input
  assert.equal(
    engine.classifyFileInput(
      {
        name: 'files[]',
        accept: '.doc,.dot,.pdf,.docx,.jpeg,.jpg,.png,.gif,.mp3,.mp4',
        nearbyText: 'Drop files here or browse files'
      },
      1
    ),
    'resume'
  );
  assert.equal(
    engine.isMediaOnlyFileAccept('.doc,.dot,.pdf,.docx,.jpeg,.jpg,.png,.gif'),
    false
  );
  assert.equal(engine.isMediaOnlyFileAccept('image/*'), true);
  assert.equal(engine.isMediaOnlyFileAccept('video/*'), true);
  assert.equal(engine.isMediaOnlyFileAccept('image/png,image/jpeg'), true);

  // 2. Plural "Other documents" / "Otros documentos" must NEVER classify as resume even when totalFileInputs === 1
  for (const negMeta of [
    { label: 'Other documents', accept: '.pdf,.docx' },
    { label: 'Additional documents', accept: '.pdf' },
    { label: 'Supporting documents', accept: '.pdf' },
    { label: 'Otros documentos', accept: '.pdf,.docx' },
    { label: 'Documentos adicionales', accept: '.pdf' },
    { label: 'Documentación adicional', accept: '.pdf' },
    { label: 'Otros archivos', accept: '.pdf' }
  ]) {
    assert.equal(engine.classifyFileInput(negMeta, 1), 'ignore', `Expected ignore for ${negMeta.label}`);
    assert.equal(engine.classifyFileInput(negMeta, 2), 'ignore', `Expected ignore for ${negMeta.label}`);
  }

  // 3. Custom upload trigger classification (EN & ES): detects Resume/CV controls and ignores Other documents / generic buttons
  assert.equal(
    engine.classifyUploadControl({ label: 'Resume', nearbyText: 'Resume Upload your resume' }),
    'resume'
  );
  assert.equal(
    engine.classifyUploadControl({ label: 'Currículum', nearbyText: 'Currículum Sube tu CV' }),
    'resume'
  );
  assert.equal(
    engine.classifyUploadControl({ label: 'Hoja de vida', nearbyText: 'Adjuntar hoja de vida' }),
    'resume'
  );
  assert.equal(
    engine.classifyUploadControl({ label: 'Other documents', nearbyText: 'Other documents' }),
    'ignore'
  );
  assert.equal(
    engine.classifyUploadControl({ label: 'Otros documentos', nearbyText: 'Otros documentos' }),
    'ignore'
  );
  assert.equal(
    engine.classifyUploadControl({ label: 'Cover Letter', nearbyText: 'Cover Letter' }),
    'cover_letter'
  );
  assert.equal(
    engine.classifyUploadControl({ label: 'Carta de presentación', nearbyText: 'Carta de presentación' }),
    'cover_letter'
  );
  assert.equal(
    engine.classifyUploadControl({ label: 'Certifications', nearbyText: 'Certifications Add file' }),
    'ignore'
  );

  // 4. Country-scoped EU citizenship / work permit questions in Portugal (EN/ES) stay unanswered
  const profile = normalizeProfile({
    personal: { firstName: 'Alex', firstSurname: 'Garcia', email: 'alex@example.com' },
    location: { countryEn: 'Spain', countryEs: 'Espana', nationalityEn: 'Spanish', nationalityEs: 'Espanola' },
    workAuth: { authorizedToWork: 'yes', requireSponsorship: 'no' }
  });
  for (const qLabel of [
    'Are you an EU citizen or have a work permit to work in Portugal?',
    '¿Eres ciudadano de la UE o tienes permiso de trabajo para trabajar en Portugal?'
  ]) {
    const field = {
      tagName: 'input',
      type: 'radio',
      label: qLabel,
      groupLabel: qLabel,
      options: [
        { value: 'yes', text: 'Yes' },
        { value: 'no', text: 'No' }
      ]
    };
    const kinds = engine.resolveFormClassifications([field], profile);
    const ctx = engine.analyzeFormWorkAuthContext([field], kinds);
    const resolved = engine.resolveFieldValue(kinds[0], profile, field, { workAuthContext: ctx });
    assert.equal(resolved.value, '');
    assert.deepEqual(resolved.optionCandidates, []);
  }
});

test('SAP SuccessFactors upload tiles and inner dialog inputs classify accurately (EN/ES)', () => {
  // 1. SuccessFactors EN & ES Resume tiles vs Cover Letter tiles (even under shared section headers)
  const resumeTiles = [
    {
      label: '* CV',
      ariaLabel: '* CV Upload a Resume Opens a dialog',
      sectionHeader: 'Resume and Cover Letter',
      nearbyText: '* CV Upload a Resume Required Upload a Resume Opens a dialog'
    },
    {
      label: 'Resume *',
      ariaLabel: 'Resume Upload a Resume Opens a dialog',
      nearbyText: 'Resume Upload a Resume Required'
    },
    {
      label: '* Currículum',
      ariaLabel: '* Currículum Subir un currículum Abre un cuadro de diálogo',
      sectionHeader: 'CV y Carta de presentación',
      nearbyText: '* Currículum Subir un currículum Obligatorio'
    },
    {
      label: 'Resumen curricular',
      ariaLabel: 'Adjuntar CV Abre un diálogo',
      nearbyText: 'Resumen curricular Adjuntar CV'
    }
  ];
  for (const meta of resumeTiles) {
    assert.equal(engine.classifyUploadControl(meta), 'resume', `Expected resume for ${meta.label}`);
  }

  const coverTiles = [
    {
      label: 'Cover Letter',
      ariaLabel: 'Cover Letter Attach a Cover Letter Opens a dialog',
      sectionHeader: 'Resume and Cover Letter',
      nearbyText: 'Cover Letter Attach a Cover Letter Opens a dialog'
    },
    {
      label: 'Carta de presentación',
      ariaLabel: 'Carta de presentación Adjuntar una carta de presentación Abre un cuadro de diálogo',
      sectionHeader: 'CV y Carta de presentación',
      nearbyText: 'Carta de presentación Adjuntar una carta de presentación'
    },
    {
      label: 'Carta de motivación',
      ariaLabel: 'Subir carta de motivación',
      nearbyText: 'Carta de motivación'
    }
  ];
  for (const meta of coverTiles) {
    assert.equal(engine.classifyUploadControl(meta), 'cover_letter', `Expected cover_letter for ${meta.label}`);
  }

  // 2. Dialog inner input ("Upload from Device" / "Subir desde el dispositivo") classifies as resume only when sole file input
  assert.equal(
    engine.classifyFileInput(
      {
        label: 'Upload from Device',
        name: 'fileData1',
        id: '61:_file',
        accept: '',
        nearbyText: 'Select a source for your file upload Upload from Device Upload from Dropbox'
      },
      1
    ),
    'resume'
  );
  assert.equal(
    engine.classifyFileInput(
      {
        label: 'Subir desde el dispositivo',
        name: 'fileData1',
        accept: '',
        nearbyText: 'Selecciona una fuente para subir el archivo Subir desde el dispositivo'
      },
      1
    ),
    'resume'
  );
  assert.equal(
    engine.classifyFileInput(
      {
        label: 'Upload from Device',
        name: 'fileData1',
        accept: ''
      },
      2
    ),
    'ignore'
  );
});

test('Manual CV attachment detection helpers distinguish real attachments from format hints (EN/ES)', () => {
  // Real attached document filenames (EN & ES)
  assert.equal(engine.extractAttachedDocumentFilename('Uploaded: alex_garcia_resume.pdf'), 'alex_garcia_resume.pdf');
  assert.equal(engine.extractAttachedDocumentFilename('CV adjunto: curriculum_alex_2026.docx'), 'curriculum_alex_2026.docx');
  assert.equal(engine.extractAttachedDocumentFilename('resume.pdf'), 'resume.pdf');
  assert.equal(engine.extractAttachedDocumentFilename('cv.pdf'), 'cv.pdf');
  assert.equal(
    engine.extractAttachedDocumentFilename('Selected file: Alex Garcia CV 2026.pdf', { allowSpaces: true }),
    'Alex Garcia CV 2026.pdf'
  );
  assert.equal(
    engine.extractAttachedDocumentFilename('Archivo adjunto: CV Alex Garcia.docx', { allowSpaces: true }),
    'CV Alex Garcia.docx'
  );
  assert.equal(
    engine.extractAttachedDocumentFilename('notes.txt', { allowTxt: true, allowSpaces: true }),
    'notes.txt'
  );

  // Negative guards: format hints, parenthesized extensions, examples, URLs (EN & ES)
  assert.equal(engine.extractAttachedDocumentFilename('Upload your resume (.pdf, .doc, .docx)'), '');
  assert.equal(engine.extractAttachedDocumentFilename('Accepted file types: .pdf, .docx, .rtf, max 5MB'), '');
  assert.equal(engine.extractAttachedDocumentFilename('Formatos aceptados: (.pdf, .docx, .odt)'), '');
  assert.equal(engine.extractAttachedDocumentFilename('Upload your CV (e.g. resume.pdf)'), '');
  assert.equal(engine.extractAttachedDocumentFilename('Sube tu curriculum (ej. cv.pdf)'), '');
  assert.equal(engine.extractAttachedDocumentFilename('Download template: https://example.com/sample.pdf'), '');
  assert.equal(engine.extractAttachedDocumentFilename('plain.txt', { allowTxt: false }), '');

  // Remove / replace / delete file action labels (EN & ES)
  assert.deepEqual(engine.isFileAttachmentActionLabel('Remove resume'), { matched: true, kind: 'explicit' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Replace file'), { matched: true, kind: 'explicit' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Delete CV'), { matched: true, kind: 'explicit' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Upload a new resume'), { matched: true, kind: 'explicit' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Eliminar CV'), { matched: true, kind: 'explicit' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Reemplazar archivo'), { matched: true, kind: 'explicit' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Quitar adjunto'), { matched: true, kind: 'explicit' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Subir otro curriculum'), { matched: true, kind: 'explicit' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Remove'), { matched: true, kind: 'generic' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Eliminar'), { matched: true, kind: 'generic' });

  // Negative guards: repeatable section actions and form navigation
  assert.deepEqual(engine.isFileAttachmentActionLabel('Remove experience'), { matched: false, kind: '' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Delete education'), { matched: false, kind: '' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Eliminar experiencia'), { matched: false, kind: '' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Eliminar formacion'), { matched: false, kind: '' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Cancel'), { matched: false, kind: '' });
  assert.deepEqual(engine.isFileAttachmentActionLabel('Cerrar'), { matched: false, kind: '' });

  // Uploaded status text (EN & ES) with negative guards
  assert.equal(engine.isAttachedDocumentStatusText('Resume uploaded'), true);
  assert.equal(engine.isAttachedDocumentStatusText('File successfully attached'), true);
  assert.equal(engine.isAttachedDocumentStatusText('CV adjuntado correctamente'), true);
  assert.equal(engine.isAttachedDocumentStatusText('Archivo subido'), true);
  assert.equal(engine.isAttachedDocumentStatusText('No file uploaded'), false);
  assert.equal(engine.isAttachedDocumentStatusText('Resume upload failed'), false);
  assert.equal(engine.isAttachedDocumentStatusText('Please upload your resume'), false);
  assert.equal(engine.isAttachedDocumentStatusText('No se ha subido ningun archivo'), false);
});

test('Ashby-style visa sponsorship variants and ES/EN non-visa sponsorship negative guards', () => {
  const profile = normalizeProfile({
    personal: { firstName: 'Alex', firstSurname: 'Garcia', email: 'alex@example.com' },
    location: { countryEn: 'Spain', countryEs: 'Espana', countryIso: 'ES' },
    screening: { authorizedToWork: 'yes', requireSponsorship: 'no' }
  });

  // 1. Country-scoped EN/ES visa sponsorship prompts classify as requireSponsorship and stay empty
  const countryScoped = [
    'Will you now or in the future require visa sponsorship to work in the United States?',
    'Will you require visa sponsorship to work in Canada?',
    '¿Necesitaras patrocinio de visado ahora o en el futuro para trabajar en Estados Unidos?',
    '¿Requeriras patrocinio de visa para trabajar en Alemania?'
  ];
  for (const label of countryScoped) {
    const field = {
      tagName: 'input',
      type: 'radio',
      label,
      groupLabel: label,
      options: [
        { value: 'yes', text: 'Yes' },
        { value: 'no', text: 'No' }
      ]
    };
    assert.equal(engine.classifyFieldRaw(field), 'requireSponsorship', `Expected requireSponsorship for: ${label}`);
    assert.equal(engine.analyzeWorkAuthSpecificity(field).hasSpecificCountry, true, `Expected country scope for: ${label}`);
    const res = engine.resolveFieldValue('requireSponsorship', profile, field);
    assert.equal(res.value, '', `Expected empty value for country-scoped prompt: ${label}`);
    assert.deepEqual(res.optionCandidates, []);
  }

  // 2. Country-neutral EN/ES button/radio prompts resolve to "No"
  const neutralPrompts = [
    { label: 'Will you now or in the future require visa sponsorship?', opts: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }] },
    { label: 'Do you require visa sponsorship to work legally?', opts: [{ value: 'yes', text: 'Yes' }, { value: 'no', text: 'No' }] },
    { label: '¿Necesitaras patrocinio de visado ahora o en el futuro?', opts: [{ value: 'si', text: 'Sí' }, { value: 'no', text: 'No' }] },
    { label: '¿Requieres esponsorizacion de visa?', opts: [{ value: 'si', text: 'Si' }, { value: 'no', text: 'No' }] }
  ];
  for (const { label, opts } of neutralPrompts) {
    const field = { tagName: 'input', type: 'radio', label, groupLabel: label, options: opts };
    assert.equal(engine.classifyFieldRaw(field), 'requireSponsorship', `Expected requireSponsorship for: ${label}`);
    const res = engine.resolveFieldValue('requireSponsorship', profile, field);
    assert.equal(engine.pickOptionForResolved(opts, res).value, 'no', `Expected No for: ${label}`);
  }

  // 3. Negative guards: non-immigration sponsorships (EN/ES) must NOT classify as requireSponsorship
  const nonVisaSponsorships = [
    'Event sponsorship budget',
    'Who is your thesis sponsor?',
    'Corporate sponsorship contact',
    'Academic sponsorship details',
    'Research sponsor organization',
    'Sports sponsorship experience',
    'Patrocinio de evento',
    '¿Quien es el patrocinador del evento?',
    '¿Quien es tu patrocinador de tesis?',
    'Presupuesto de patrocinio corporativo',
    'Patrocinio academico',
    'Patrocinio de investigacion',
    'Esponsorizacion deportiva'
  ];
  for (const label of nonVisaSponsorships) {
    const kind = engine.classifyFieldRaw({ tagName: 'input', type: 'text', label });
    assert.notEqual(kind, 'requireSponsorship', `Must NOT classify as requireSponsorship: ${label}`);
  }
});

test('Referral source adverb tolerance (EN/ES), work-auth placeholder hygiene, and city autocomplete searchTerms', () => {
  const profile = normalizeProfile({
    personal: { firstName: 'Alex', firstSurname: 'Garcia', email: 'alex@example.com' },
    location: { city: 'Madrid', province: 'Madrid', state: 'Community of Madrid', countryEn: 'Spain', countryEs: 'Espana', countryIso: 'ES' },
    screening: { authorizedToWork: 'yes', requireSponsorship: 'no', referralSource: 'LinkedIn' }
  });

  // 1. Referral source phrasings with adverbs (EN/ES)
  const referralPrompts = [
    'Where did you first hear about this role?',
    'How did you first hear about this opportunity?',
    'Where did you originally find this position?',
    'How did you initially learn about us?',
    '¿Donde escuchaste por primera vez de este puesto?',
    '¿Como te enteraste inicialmente de esta vacante?',
    '¿Donde viste originalmente esta oferta?'
  ];
  for (const label of referralPrompts) {
    const field = { tagName: 'input', type: 'text', isCustomSelect: true, label };
    assert.equal(engine.classifyFieldRaw(field), 'referralSource', `Expected referralSource for: ${label}`);
    const res = engine.resolveFieldValue('referralSource', profile, field);
    assert.ok(res && res.optionCandidates.includes('LinkedIn'), `Expected LinkedIn candidate for: ${label}`);
  }

  // Negative guard: company recognition is NOT referral source
  assert.notEqual(
    engine.classifyFieldRaw({ tagName: 'select', label: 'Have you heard of our company before?' }),
    'referralSource'
  );

  // 2. Placeholder option mentioning a country must not trigger country-scoped work auth on a neutral select
  const neutralSelectWithLongPlaceholder = {
    tagName: 'select',
    label: 'Do you require visa sponsorship?',
    options: [
      { value: '', text: 'Select your option (e.g., if you need sponsorship in the US or Canada)', disabled: false },
      { value: 'yes', text: 'Yes' },
      { value: 'no', text: 'No' }
    ]
  };
  assert.equal(engine.analyzeWorkAuthSpecificity(neutralSelectWithLongPlaceholder).hasSpecificCountry, false);
  const neutralRes = engine.resolveFieldValue('requireSponsorship', profile, neutralSelectWithLongPlaceholder);
  assert.equal(engine.pickOptionForResolved(neutralSelectWithLongPlaceholder.options, neutralRes).value, 'no');

  // Real country-scoped select MUST still remain guarded
  const usScopedSelect = {
    tagName: 'select',
    label: 'Are you eligible to work in the US?',
    options: [
      { value: '', text: 'Select...' },
      { value: 'yes', text: 'Yes' },
      { value: 'no', text: 'No' }
    ]
  };
  assert.equal(engine.analyzeWorkAuthSpecificity(usScopedSelect).hasSpecificCountry, true);
  assert.equal(engine.resolveFieldValue('authorizedToWork', profile, usScopedSelect).value, '');

  // 3. City autocomplete searchTerms and bilingual option matching (EN/ES)
  const cityField = { tagName: 'input', type: 'search', isCustomSelect: true, label: 'City*' };
  assert.equal(engine.classifyFieldRaw(cityField), 'city');
  const cityRes = engine.resolveFieldValue('city', profile, cityField);
  assert.ok(Array.isArray(cityRes.searchTerms) && cityRes.searchTerms[0] === 'Madrid');
  assert.ok(cityRes.searchTerms.includes('Madrid, Spain'));
  const cityOptsEn = [
    { value: 'barcelona', text: 'Barcelona, Catalonia, Spain' },
    { value: 'madrid', text: 'Madrid, Community of Madrid, Spain' }
  ];
  assert.equal(engine.pickOptionForResolved(cityOptsEn, cityRes).value, 'madrid');
  const cityOptsEs = [
    { value: 'sevilla', text: 'Sevilla, Andalucia, España' },
    { value: 'madrid', text: 'Madrid, Comunidad de Madrid, España' }
  ];
  assert.equal(engine.pickOptionForResolved(cityOptsEs, cityRes).value, 'madrid');
});

test('SmartRecruiters-style repeatable blocks (EN/ES): bare Title, Office/School location, allowcustomvalues, and month-year date pickers', () => {
  const profile = normalizeProfile({
    personal: { firstName: 'Alex', firstSurname: 'Garcia', email: 'alex@example.com' },
    location: { city: 'Madrid', province: 'Madrid', state: 'Community of Madrid', countryEn: 'Spain', countryEs: 'Espana', countryIso: 'ES' },
    experience: [
      { title: 'Senior Engineer', company: 'Acme Analytics', location: 'Madrid', startMonth: '03', startYear: '2022', endMonth: '09', endYear: '2024' },
      { title: 'Junior Developer', company: 'Northstar Labs', location: 'Bilbao', startMonth: '01', startYear: '2020', endMonth: '02', endYear: '2022' }
    ],
    education: [
      { school: 'Universidad Complutense de Madrid', degree: 'Bachelor of Science', fieldOfStudy: 'Computer Science', startYear: '2016', endYear: '2020' }
    ]
  });

  // Experience block (EN & ES)
  const expTitleEn = { tagName: 'input', type: 'text', isCustomSelect: true, entryGroup: 'experience', entryIndex: 0, label: 'Title *' };
  const expTitleEs = { tagName: 'input', type: 'text', isCustomSelect: true, entryGroup: 'experience', entryIndex: 1, label: 'Título *' };
  assert.equal(engine.classifyRepeatableField(expTitleEn, { group: 'experience', index: 0 }), 'expJobTitle');
  assert.equal(engine.classifyRepeatableField(expTitleEs, { group: 'experience', index: 1 }), 'expJobTitle');
  assert.equal(engine.resolveRepeatableFieldValue('expJobTitle', profile, expTitleEn).value, 'Senior Engineer');
  assert.equal(engine.resolveRepeatableFieldValue('expJobTitle', profile, expTitleEs).value, 'Junior Developer');

  const expLocEn = { tagName: 'input', type: 'text', isCustomSelect: true, entryGroup: 'experience', entryIndex: 0, label: 'Office location' };
  const expLocEs = { tagName: 'input', type: 'text', isCustomSelect: true, entryGroup: 'experience', entryIndex: 1, label: 'Ubicación de la oficina' };
  assert.equal(engine.classifyRepeatableField(expLocEn, { group: 'experience', index: 0 }), 'expLocation');
  assert.equal(engine.classifyRepeatableField(expLocEs, { group: 'experience', index: 1 }), 'expLocation');
  const expLocRes = engine.resolveRepeatableFieldValue('expLocation', profile, expLocEn);
  assert.equal(expLocRes.searchTerms[0], 'Madrid');
  assert.ok(expLocRes.optionCandidates.includes('Madrid, Spain'));

  const expFrom = { tagName: 'input', type: 'text', isDatePicker: true, placeholder: 'Pick a date', entryGroup: 'experience', entryIndex: 0, label: 'From *' };
  const expToEs = { tagName: 'input', type: 'text', isDatePicker: true, placeholder: 'Elegir fecha', entryGroup: 'experience', entryIndex: 0, label: 'Hasta *' };
  assert.equal(engine.classifyRepeatableField(expFrom, { group: 'experience', index: 0 }), 'expStartDate');
  assert.equal(engine.classifyRepeatableField(expToEs, { group: 'experience', index: 0 }), 'expEndDate');
  assert.equal(engine.resolveRepeatableFieldValue('expStartDate', profile, expFrom).value, '03/2022');
  assert.equal(engine.resolveRepeatableFieldValue('expEndDate', profile, expToEs).value, '09/2024');

  // Education block (EN & ES)
  const eduInstEn = { tagName: 'input', type: 'text', isCustomSelect: true, entryGroup: 'education', entryIndex: 0, label: 'Institution *' };
  const eduInstEs = { tagName: 'input', type: 'text', isCustomSelect: true, entryGroup: 'education', entryIndex: 0, label: 'Institución *' };
  assert.equal(engine.classifyRepeatableField(eduInstEn, { group: 'education', index: 0 }), 'eduSchool');
  assert.equal(engine.classifyRepeatableField(eduInstEs, { group: 'education', index: 0 }), 'eduSchool');
  assert.equal(engine.resolveRepeatableFieldValue('eduSchool', profile, eduInstEn).value, 'Universidad Complutense de Madrid');

  // Negative guard: School location MUST classify as eduLocation (not eduSchool) and fall back to profile city
  const eduLocEn = { tagName: 'input', type: 'text', isCustomSelect: true, entryGroup: 'education', entryIndex: 0, label: 'School location' };
  const eduLocEs = { tagName: 'input', type: 'text', isCustomSelect: true, entryGroup: 'education', entryIndex: 0, label: 'Ubicación del centro' };
  assert.equal(engine.classifyRepeatableField(eduLocEn, { group: 'education', index: 0 }), 'eduLocation');
  assert.equal(engine.classifyRepeatableField(eduLocEs, { group: 'education', index: 0 }), 'eduLocation');
  const eduLocRes = engine.resolveRepeatableFieldValue('eduLocation', profile, eduLocEn);
  assert.equal(eduLocRes.searchTerms[0], 'Madrid');
  assert.equal(
    engine.pickOptionForResolved(
      [
        { value: 'ES_BCN', text: 'Barcelona, Spain' },
        { value: 'ES_MD', text: 'Madrid, Community of Madrid, Spain' }
      ],
      eduLocRes
    ).value,
    'ES_MD'
  );

  // Education date pickers default missing month to 01/YYYY
  const eduFrom = { tagName: 'input', type: 'text', isDatePicker: true, placeholder: 'Pick a date', entryGroup: 'education', entryIndex: 0, label: 'From' };
  const eduTo = { tagName: 'input', type: 'text', isDatePicker: true, placeholder: 'Seleccionar fecha', entryGroup: 'education', entryIndex: 0, label: 'Hasta' };
  assert.equal(engine.classifyRepeatableField(eduFrom, { group: 'education', index: 0 }), 'eduStartDate');
  assert.equal(engine.classifyRepeatableField(eduTo, { group: 'education', index: 0 }), 'eduEndDate');
  assert.equal(engine.resolveRepeatableFieldValue('eduStartDate', profile, eduFrom).value, '01/2016');
  assert.equal(engine.resolveRepeatableFieldValue('eduEndDate', profile, eduTo).value, '01/2020');
});

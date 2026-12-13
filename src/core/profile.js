// Shared default profile schema with empty/neutral defaults.
// Loaded in popup, options, background, and content contexts via globalThis.JobAutofillProfile.

(function (root) {
  'use strict';

  const STORAGE_KEY = 'jobAutofillProfileV1';

  const DEFAULT_PROFILE = {
    personal: {
      firstName: '',
      preferredName: '',
      middleName: '',
      firstSurname: '',
      secondSurname: '',
      useBothSurnamesInSingleField: true,
      email: '',
      phoneCountryCode: '',
      phoneCountryNameEn: '',
      phoneCountryNameEs: '',
      phoneNumber: '',
      phoneDefaultMode: 'auto', // auto | intl_spaces | intl_compact | local_spaces | local_compact
      linkedin: '',
      github: '',
      portfolio: '',
      pronouns: 'prefer_not_to_say' // he_him | she_her | they_them | prefer_not_to_say
    },
    location: {
      countryEn: '',
      countryEs: '',
      countryIso: '',
      nationalityEn: '',
      nationalityEs: '',
      autonomousCommunity: '',
      state: '',
      province: '',
      city: '',
      postalCode: '',
      address: '',
      addressLine2: ''
    },
    career: {
      currentCompany: '',
      currentTitle: '',
      yearsOfExperience: '',
      highestDegree: '', // '' | high_school | bachelors | masters | phd
      university: '',
      fieldOfStudy: '',
      graduationYear: '',
      expectedDegree: '', // '' | high_school | bachelors | masters | phd
      expectedUniversity: '',
      expectedFieldOfStudy: '',
      expectedGraduationYear: '',
      gpa: '',
      englishLevel: '',
      spanishLevel: ''
    },
    screening: {
      gender: 'prefer_not_to_say', // male | female | non_binary | prefer_not_to_say
      authorizedToWork: '', // '' | yes | no
      requireSponsorship: '', // '' | yes | no
      willingToRelocate: '', // '' | yes | no
      workMode: '', // '' | remote | hybrid | onsite
      noticePeriod: '',
      salaryExpectation: '',
      referralSource: '',
      workedBefore: '', // '' | yes | no
      over18: '', // '' | yes | no
      veteranStatus: 'prefer_not_to_say', // '' | yes | no | prefer_not_to_say
      disabilityStatus: 'prefer_not_to_say', // '' | yes | no | prefer_not_to_say
      ethnicity: 'prefer_not_to_say', // '' | hispanic_latino | white | prefer_not_to_say
      drivingLicense: '', // '' | yes | no
      nonCompeteAgreement: '', // '' | yes | no
      autoCheckPrivacyConsent: true
    },
    automation: {
      correctParsedCoreFields: true,
      bridgeUrl: '',
      bridgeToken: '',
      autoUploadResume: true,
      atsWaitTimeoutMs: 12000,
      atsSettleMs: 1400,
      enableSubmittedEvent: false
    },
    experience: [],
    education: [],
    customRules: []
  };

  function deepMerge(target, source) {
    const out = Array.isArray(target) ? target.slice() : Object.assign({}, target);
    if (!source || typeof source !== 'object') return out;
    for (const key of Object.keys(source)) {
      const srcVal = source[key];
      const tgtVal = out[key];
      if (
        srcVal &&
        typeof srcVal === 'object' &&
        !Array.isArray(srcVal) &&
        tgtVal &&
        typeof tgtVal === 'object' &&
        !Array.isArray(tgtVal)
      ) {
        out[key] = deepMerge(tgtVal, srcVal);
      } else if (srcVal !== undefined) {
        out[key] = srcVal;
      }
    }
    return out;
  }

  function normalizeExperienceEntry(item) {
    const src = item && typeof item === 'object' ? item : {};
    return {
      company: String(src.company || '').trim(),
      title: String(src.title || '').trim(),
      location: String(src.location || '').trim(),
      startMonth: String(src.startMonth || '').trim(),
      startYear: String(src.startYear || '').trim(),
      endMonth: String(src.endMonth || '').trim(),
      endYear: String(src.endYear || '').trim(),
      current: Boolean(src.current),
      description: String(src.description || '').trim()
    };
  }

  function normalizeEducationEntry(item) {
    const src = item && typeof item === 'object' ? item : {};
    return {
      school: String(src.school || '').trim(),
      degree: String(src.degree || '').trim(),
      fieldOfStudy: String(src.fieldOfStudy || '').trim(),
      startYear: String(src.startYear || '').trim(),
      endYear: String(src.endYear || '').trim(),
      gpa: String(src.gpa || '').trim()
    };
  }

  function normalizeProfile(raw) {
    const merged = deepMerge(DEFAULT_PROFILE, raw || {});
    merged.experience = Array.isArray(merged.experience)
      ? merged.experience.map(normalizeExperienceEntry).filter((e) => e.company || e.title)
      : [];
    merged.education = Array.isArray(merged.education)
      ? merged.education.map(normalizeEducationEntry).filter((e) => e.school || e.degree || e.fieldOfStudy)
      : [];
    merged.customRules = Array.isArray(merged.customRules) ? merged.customRules : [];
    return merged;
  }

  const api = {
    STORAGE_KEY,
    DEFAULT_PROFILE,
    normalizeProfile
  };

  root.JobAutofillProfile = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);

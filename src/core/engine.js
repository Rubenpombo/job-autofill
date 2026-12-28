// Deterministic bilingual (ES/EN) field classification and value resolution engine.
// Pure JS (no DOM mutation) so it works both in the browser content script and in Node.js unit tests.

(function (root) {
  'use strict';

  function normalizeText(str) {
    if (!str) return '';
    return String(str)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[_/\\|]+/g, ' ')
      .replace(/[^a-z0-9+.#@\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function detectLanguage(text) {
    const norm = normalizeText(text);
    const esSignals = [
      'nombre', 'apellido', 'apellidos', 'telefono', 'movil', 'correo',
      'ciudad', 'provincia', 'pais', 'codigo postal', 'direccion', 'domicilio',
      'ubicacion', 'residencia', 'localidad', 'poblacion', 'municipio',
      'comunidad autonoma', 'nacionalidad', 'calle', 'piso', 'puerta',
      'tipo de via', 'tipo de la via', 'tipo via', 'tipo-via', 'tipovia',
      'clase de via', 'clase de la via', 'clase via', 'tipologia de via',
      'categoria de via', 'sigla de via', 'sigla via', 'siglas de via', 'siglas via',
      'prefijo de via', 'nombre de via', 'nombre de la via', 'nombre via',
      'nombre-via', 'nombrevia', 'denominacion de la via', 'denominacion via', 'via publica',
      'genero', 'sexo', 'autorizado', 'permiso de trabajo', 'visado',
      'patrocinio', 'salario', 'disponibilidad', 'incorporacion', 'preaviso',
      'privacidad', 'politica', 'aceptar', 'como nos conociste',
      'trabajado anteriormente', 'reubicacion', 'espanol', 'espana', 'ingles',
      'idioma', 'idiomas', 'nativo', 'nativa', 'castellano', 'lengua materna',
      'empresa actual', 'puesto actual', 'anos de experiencia', 'universidad',
      'titulacion', 'estudios', 'carnet de conducir', 'permiso de conducir'
    ];
    let score = 0;
    for (const s of esSignals) {
      if (norm.includes(s)) score += 1;
    }
    return score > 0 ? 'es' : 'en';
  }

  function buildSearchBlob(field) {
    const type = ((field && field.type) || '').toLowerCase();
    const tag = ((field && field.tagName) || '').toLowerCase();
    const isChoiceLike =
      type === 'checkbox' ||
      type === 'radio' ||
      tag === 'select' ||
      Boolean(field && (field.isCustomSelect || field.isCheckboxGroup));
    const parts = [
      field.label || '',
      field.ariaLabel || '',
      field.placeholder || '',
      field.title || '',
      field.name || '',
      field.id || '',
      field.autocomplete || '',
      field.dataAutomationId || '',
      field.dataTestId || '',
      field.groupLabel || '',
      (isChoiceLike || !field.label) ? (field.ariaDescribedBy || '') : ''
    ];
    return normalizeText(parts.join(' '));
  }

  function toSemanticText(str) {
    return normalizeText(str).replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function hasAny(text, patterns) {
    for (const p of patterns) {
      if (p instanceof RegExp) {
        if (p.test(text)) return true;
      } else if (text.includes(p)) {
        return true;
      }
    }
    return false;
  }

  const BARE_FOLLOW_UP_PROMPT_RX =
    /^(?:(?:if\s+(?:so|other|yes|applicable)|other)\s+)?(?:please\s+)?(?:specify|explain|describe|elaborate|provide\s+details|give\s+details)(?:\s+(?:here|below|further))?$/;
  const BARE_FOLLOW_UP_PROMPT_ES_RX =
    /^(?:(?:en\s+su\s+caso|en\s+caso\s+afirmativo|otro|si\s+aplica)\s+)?(?:por\s+favor\s+)?(?:especifica|especifique|especificar|explica|explique|explicar|describe|describa|describir|detalla|detalle|detallar|indica|indique|indicar)(?:\s+(?:aqui|mas|detalles|cual))?$/;

  function isConditionalFollowUp(blob, tag, type, isCustomSelect, field) {
    const isFollowUpEligibleControl =
      tag === 'select' ||
      isCustomSelect ||
      tag === 'textarea' ||
      (tag === 'input' && (!type || type === 'text'));
    if (isFollowUpEligibleControl && field) {
      const ownPrompts = [field.label, field.ariaLabel, field.placeholder, field.title]
        .map(normalizeText)
        .filter(Boolean);
      if (
        ownPrompts.length > 0 &&
        (BARE_FOLLOW_UP_PROMPT_RX.test(ownPrompts[0]) || BARE_FOLLOW_UP_PROMPT_ES_RX.test(ownPrompts[0]))
      ) {
        return true;
      }
    }
    if (
      hasAny(blob, [
        'if other', 'if you selected', 'selected other', 'self-describe', 'self describe',
        'if you answered', 'si seleccionaste', 'seleccionaste otro', 'si respondiste', 'si has respondido',
        'other please specify', 'otro especificar'
      ]) &&
      (isCustomSelect || tag === 'textarea' || (tag === 'input' && (!type || type === 'text')))
    ) {
      return true;
    }
    if (isCustomSelect) return false;
    const isFreeText = tag === 'textarea' || (tag === 'input' && (!type || type === 'text'));
    if (!isFreeText) return false;
    const startsWithQuestion = /^(do you|are you|will you|have you|can you|tienes|estas|requieres|necesitas)\b/.test(blob);
    if (!startsWithQuestion) {
      return hasAny(blob, [
        'if yes', 'if applicable', 'en caso afirmativo', 'si la respuesta es si',
        'please explain', 'please describe', 'provide details'
      ]);
    }
    return false;
  }

  function cleanDigits(str) {
    return String(str || '').replace(/\D/g, '');
  }

  function formatPhoneDigits(digits, withSpaces) {
    if (!withSpaces) return digits;
    if (digits.length === 9) {
      return digits.slice(0, 3) + ' ' + digits.slice(3, 6) + ' ' + digits.slice(6);
    }
    if (digits.length === 10) {
      return digits.slice(0, 3) + ' ' + digits.slice(3, 6) + ' ' + digits.slice(6);
    }
    return digits.replace(/(\d{3})(?=\d)/g, '$1 ').trim();
  }

  function formatPhone(profile, field, options) {
    const personal = profile.personal || {};
    const rawNumber = cleanDigits(personal.phoneNumber || '');
    if (!rawNumber) return '';

    const rawCode = String(personal.phoneCountryCode || '+34').trim();
    const codeDigits = cleanDigits(rawCode);
    const codeWithPlus = codeDigits ? '+' + codeDigits : '';

    let localDigits = rawNumber;
    if (codeDigits && rawNumber.startsWith(codeDigits) && rawNumber.length > 9) {
      localDigits = rawNumber.slice(codeDigits.length);
    }

    const modeOverride = (options && options.phoneFormatOverride) || personal.phoneDefaultMode || 'auto';
    if (modeOverride === 'intl_spaces') {
      return (codeWithPlus ? codeWithPlus + ' ' : '') + formatPhoneDigits(localDigits, true);
    }
    if (modeOverride === 'intl_compact') {
      return codeWithPlus + localDigits;
    }
    if (modeOverride === 'local_spaces') {
      return formatPhoneDigits(localDigits, true);
    }
    if (modeOverride === 'local_compact') {
      return localDigits;
    }

    const placeholder = String(field.placeholder || '');
    const pattern = String(field.pattern || '');
    const maxLen = Number(field.maxLength) > 0 ? Number(field.maxLength) : 0;
    const hasAdjacentCode = Boolean(field.hasAdjacentCountryCode);

    let includePrefix = !hasAdjacentCode;
    let includeSpaces = true;

    if (hasAdjacentCode) {
      includePrefix = false;
    } else if (placeholder.includes('+')) {
      includePrefix = true;
    } else if (maxLen > 0 && maxLen <= localDigits.length) {
      includePrefix = false;
    } else if (/^\^?\[0-9\]\{9\}\$?$/.test(pattern) || /^\^?\\d\{9\}\$?$/.test(pattern)) {
      includePrefix = false;
    }

    if (
      pattern &&
      (pattern.includes('[0-9]') || pattern.includes('\\d')) &&
      !pattern.includes(' ') &&
      !pattern.includes('\\s')
    ) {
      includeSpaces = false;
    }
    if (placeholder) {
      const hasSpaceOrDash = /[\s-]/.test(placeholder.replace(/\+\d+\s?/, ''));
      const hasManyDigits = /\d{6,}/.test(placeholder);
      if (hasManyDigits && !hasSpaceOrDash) {
        includeSpaces = false;
      }
    }

    if (maxLen > 0) {
      const candidateIntlSpaces = (codeWithPlus ? codeWithPlus + ' ' : '') + formatPhoneDigits(localDigits, true);
      const candidateIntlCompact = codeWithPlus + localDigits;
      const candidateLocalSpaces = formatPhoneDigits(localDigits, true);
      if (includePrefix && includeSpaces && candidateIntlSpaces.length > maxLen) {
        if (candidateIntlCompact.length <= maxLen) {
          includeSpaces = false;
        } else if (candidateLocalSpaces.length <= maxLen) {
          includePrefix = false;
        } else {
          includePrefix = false;
          includeSpaces = false;
        }
      } else if (includePrefix && !includeSpaces && candidateIntlCompact.length > maxLen) {
        includePrefix = false;
      } else if (!includePrefix && includeSpaces && candidateLocalSpaces.length > maxLen) {
        includeSpaces = false;
      }
    }

    if (includePrefix && codeWithPlus) {
      return includeSpaces
        ? codeWithPlus + ' ' + formatPhoneDigits(localDigits, true)
        : codeWithPlus + localDigits;
    }
    return formatPhoneDigits(localDigits, includeSpaces);
  }

  function getNormalizedOptions(field) {
    if (!field || !Array.isArray(field.options)) return [];
    return field.options
      .map((opt) => {
        if (opt && typeof opt === 'object') {
          return {
            text: normalizeText(opt.text || ''),
            value: normalizeText(opt.value || '')
          };
        }
        return { text: normalizeText(opt), value: '' };
      })
      .filter((o) => o.text || o.value);
  }

  function hasLanguageProficiencyOptions(field) {
    const opts = getNormalizedOptions(field);
    if (opts.length < 2) return false;
    const rx = /\b(basic|basico|basica|beginner|principiante|elementary|lower intermediate|pre intermediate|intermediate|intermedio|upper intermediate|intermedio alto|advanced|avanzado|avanzada|fluent|fluido|fluida|proficient|native|nativo|nativa|bilingual|bilingue|a1|a2|b1|b2|c1|c2|full professional|professional working|limited working|lengua materna|mother tongue)\b/;
    let hits = 0;
    for (const o of opts) {
      if (rx.test(o.text) || rx.test(o.value)) {
        hits++;
      }
    }
    return hits >= 2;
  }

  function hasLanguageNameOptions(field) {
    const opts = getNormalizedOptions(field);
    if (opts.length === 0) return false;
    const rx = /\b(english|ingles|spanish|espanol|castellano|french|frances|german|aleman|italian|italiano|portuguese|portugues)\b/;
    return opts.some((o) => rx.test(o.text) || rx.test(o.value));
  }

  function isWorkedBeforeQuestion(sem, tag) {
    if (!sem) return false;
    if (tag === 'textarea' || /^(?:why|por\s+que|describe|explain|tell\s+us)\b/.test(sem)) {
      return false;
    }
    if (
      /\b(?:how\s+many|how\s+long|number\s+of\s+(?:years|months)|years?\s+(?:of\s+)?experience|months?\s+(?:of\s+)?experience|cuantos?\s+anos|cuanto\s+tiempo|duracion)\b/.test(sem) ||
      /\b(?:first\s+time|primera\s+vez)\b/.test(sem)
    ) {
      return false;
    }
    if (
      /\b(?:work|worked|working|employed|trabajado|trabajaste)\s+(?:for|por|durante)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|more\s+than|at\s+least|over|less\s+than|mas\s+de|menos\s+de|al\s+menos|uno|dos|tres|cuatro|cinco)\s+(?:year|years|month|months|week|weeks|ano|anos|mes|meses)\b/.test(sem)
    ) {
      return false;
    }

    const hasGroupOrgRef =
      /\b(?:subsidiar\w*|affiliat\w*|parent\s+company|sister\s+company|group\s+compan\w*|related\s+compan\w*|associated\s+compan\w*|filial\w*|afiliad\w*|matriz)\b/.test(sem);

    if (
      !hasGroupOrgRef &&
      /\b(?:work|worked|working|employed|employee|contractor|intern|worker|consultant|trabajado|trabajaste|empleado|empleada|contratado|contratada)\s+(?:for|at|in|of|para|en|de)\s+(?:an?\s+|una?\s+|other\s+|another\s+|similar\s+|otra?\s+)/.test(sem)
    ) {
      return false;
    }

    if (
      /\b(?:rehire|re\s+hire|exempleado|exempleados)\b/.test(sem) ||
      /\b(?:former|previous|past|prior|ex|current\s+or\s+former|antiguo|antigua|anterior|actual\s+o\s+anterior)\s+(?:employee|employees|worker|workers|staff|intern|interns|contractor|contractors|member|empleado|empleada|empleados|trabajador|trabajadora|colaborador|colaboradora|becario|becaria)\b/.test(sem) ||
      /\bcurrent\s+or\s+former(?!\s+(?:employer|company|organization|organisation|title|role|position|salary|manager|supervisor))\b/.test(sem)
    ) {
      return true;
    }

    const hasSelfOrgRef =
      hasGroupOrgRef ||
      /\b(?:for\s+us|with\s+us|by\s+us|to\s+us|worked\s+here|work\s+here|working\s+here|employed\s+here|this\s+company|our\s+company|this\s+organi[sz]ation|our\s+organi[sz]ation|this\s+employer|this\s+firm|our\s+firm|our\s+group|this\s+group|our\s+team|our\s+business|our\s+payroll|con\s+nosotros|para\s+nosotros|aqui|esta\s+empresa|nuestra\s+empresa|esta\s+compania|nuestra\s+compania|esta\s+organizacion|nuestra\s+organizacion|este\s+grupo|nuestro\s+grupo|nuestra\s+plantilla)\b/.test(sem);
    const hasWorkOrEmpPredicate =
      /\b(?:work|worked|working|employ\w*|staff|intern\w*|contractor\w*|payroll|engaged|position|role|capacity|trabaj\w*|emplead\w*|contratad\w*|colabor\w*|becari\w*|formado\s+parte|relacion\s+laboral|prestado\s+servicios)\b/.test(sem);
    const hasPastOrPriorCue =
      /\b(?:previously|previous|prior|before|ever|in\s+the\s+past|past|former|formerly|earlier|been|were\s+you|did\s+you|have\s+you|had\s+you|antes|anteriormente|previamente|previa|previo|alguna\s+vez|en\s+el\s+pasado|con\s+anterioridad|trabajado|trabajaste|colaborado|colaboraste|fuiste|has\s+sido|hayas\s+sido|has\s+estado|estuviste|sido)\b/.test(sem);

    if (hasSelfOrgRef && hasWorkOrEmpPredicate && hasPastOrPriorCue) {
      return true;
    }

    if (
      /\b(?:previously|ever|formerly|also)\s+employed\b/.test(sem) ||
      /\b(?:have\s+you|had\s+you|were\s+you|are\s+you(?:\s+currently\s+or\s+(?:have\s+you\s+been|previously|formerly))?)\s+(?:ever\s+|previously\s+)?(?:been\s+)?employed\b/.test(sem) ||
      /\bemployed\s+(?:by|at|with)\b/.test(sem) ||
      /\b(?:been|were\s+you|are\s+you)\s+(?:an?\s+)?(?:employee|contractor|intern|worker|consultant|staff\s+member)(?:[^.?]{0,60}?)\s+(?:of|at|for|with)\b/.test(sem) ||
      /\b(?:fuiste|has\s+sido|hayas\s+sido|eres\s+o\s+has\s+sido|has\s+estado|estuviste)\s+(?:anteriormente\s+|previamente\s+)?(?:empleado|empleada|contratado|contratada|trabajador|trabajadora|becario|becaria|colaborador|colaboradora)\b/.test(sem) ||
      /\brelacion\s+laboral\s+(?:previa|anterior)\s+con\b/.test(sem)
    ) {
      return true;
    }

    const hasCompanyTargetWork =
      /\b(?:work|worked|working|trabajado|trabajaste|trabajas|colaborado|colaboraste)\s+(?:previously\s+|ever\s+|before\s+|antes\s+|anteriormente\s+|previamente\s+|alguna\s+vez\s+)?(?:for|at|para|en)\b/.test(sem);
    const hasTemporalOrQuestionFraming =
      /\b(?:previously|before|ever|in\s+the\s+past|prior|earlier|formerly|antes|anteriormente|previamente|alguna\s+vez|en\s+el\s+pasado|con\s+anterioridad|have\s+you|had\s+you|did\s+you|has\s+trabajado|trabajaste|has\s+colaborado|colaboraste)\b/.test(sem);

    return hasCompanyTargetWork && hasTemporalOrQuestionFraming;
  }

  function hasWorkAuthCategoryOptions(field) {
    const opts = getNormalizedOptions(field);
    if (opts.length < 2) return false;
    const yesNoRx = /^(?:yes|no|si|true|false|unsure|not sure|no estoy seguro)(?:\b|,|$)/;
    const categoryRx =
      /\b(?:citizenship|ciudadania|citizen|ciudadano|permanent\s+residen\w*|residencia\s+permanente|eu\s+settlement|settled\s+status|pre\s+settled|dependent\s+visa|visado\s+familiar|reagrupacion|work\s+permit\s*\/?\s*visa|permiso\s+de\s+trabajo|visado\s+de\s+trabajo|student\s+visa|visado\s+de\s+estudios|estancia\s+por\s+estudios|digital\s+nomad|nomada\s+digital|blue\s+card|tarjeta\s+azul|nie|tie|green\s+card|h\s*1\s*b|l\s*1|tn\s+visa|opt|cpt|ead)\b/;
    let yesNoHits = 0;
    let categoryHits = 0;
    for (const o of opts) {
      const text = o.text || o.value;
      if (yesNoRx.test(text)) yesNoHits++;
      if (categoryRx.test(text)) categoryHits++;
    }
    return categoryHits >= 2 && yesNoHits === 0;
  }

  function isNonBooleanWorkAuthPrompt(sem, field) {
    if (!sem) return false;
    if (hasWorkAuthCategoryOptions(field)) {
      return true;
    }

    const isBasisOrCategoryPrompt =
      /\b(?:basis\s+(?:of|for)\s+(?:your\s+)?(?:right\s+to\s+work|work\s+authori[sz]ation|permission\s+to\s+work|employment\s+eligibility|legal\s+right)|right\s+to\s+work\s+basis|on\s+what\s+basis\s+(?:are\s+you|do\s+you)\b|how\s+are\s+you\s+(?:authorized|authorised|eligible|permitted)\s+to\s+work)\b/.test(sem) ||
      /\b(?:base\s+(?:de|del|para)\s+(?:tu|su)?\s*(?:derecho\s+a\s+trabajar|autorizacion|permiso)|fundamento\s+(?:de|del)\s+(?:tu|su)?\s*(?:derecho\s+a\s+trabajar|autorizacion|permiso)|en\s+virtud\s+de\s+que\s+(?:tienes|posees|cuentas)|como\s+tienes\s+(?:derecho\s+a\s+trabajar|autorizacion|permiso)|con\s+que\s+(?:permiso|visado|visa)\s+(?:cuentas|trabajas|resides))\b/.test(sem) ||
      /\b(?:type|category|class|classification|kind)\s+of\s+(?:visa|visas|visado|visados|work\s+permit|permit|work\s+authori[sz]ation|employment\s+authori[sz]ation|right\s+to\s+work|immigration\s+status)\b/.test(sem) ||
      /\b(?:visa|visado|work\s+permit|employment\s+permit|work\s+authori[sz]ation|right\s+to\s+work)\s+(?:type|category|class|classification|document|proof|evidence|number|id|expiry|expiration|validity)\b/.test(sem) ||
      /\b(?:which|what)\s+(?:type\s+of\s+)?(?:visa|visas|work\s+permit|permit|work\s+authori[sz]ation|right\s+to\s+work)(?:\s+(?:or|and)\s+(?:visa|work\s+permit|permit))?\s+(?:do\s+you|you)\s+(?:hold|have|possess)\b/.test(sem) ||
      /\b(?:tipo|categoria|clase|modalidad|numero|documento|comprobante|justificante)\s+de\s+(?:visa|visado|permiso\s+de\s+trabajo|permiso\s+de\s+residencia|autorizacion\s+(?:de|para)\s+trabajar|autorizacion\s+laboral|derecho\s+a\s+trabajar)\b/.test(sem) ||
      /\b(?:que|cual)\s+(?:tipo\s+de\s+)?(?:visa|visado|permiso\s+de\s+trabajo|autorizacion)(?:\s+(?:o|y)\s+(?:visa|visado|permiso))?\s+(?:tienes|posees|utilizas)\b/.test(sem) ||
      /\b(?:caducidad|vencimiento|expiracion|validez|fecha\s+de\s+(?:caducidad|vencimiento|expiracion))\s+(?:de|del)\s+(?:permiso|visado|visa|autorizacion)\b/.test(sem);

    if (isBasisOrCategoryPrompt) {
      return true;
    }

    const asksExplicitStatus =
      /\b(?:what\s+is|specify|indicate|select|choose|describe|explain)\s+(?:your\s+)?(?:current\s+)?(?:immigration|visa|work\s+authori[sz]ation|right\s+to\s+work|residen\w*|legal)\s+status\b/.test(sem) ||
      /\b(?:cual\s+es|indica|especifica|selecciona|elige|describe)\s+(?:tu|su)?\s*(?:situacion|estatus|estado)\s+(?:migratori\w*|de\s+residencia|laboral|de\s+permiso|de\s+trabajo)\b/.test(sem) ||
      /\b(?:current\s+)?(?:immigration|residen\w*|work\s+authori[sz]ation|right\s+to\s+work)\s+status\b/.test(sem) ||
      /\b(?:situacion|estatus)\s+migratori\w*\b/.test(sem);

    if (asksExplicitStatus && !/\b(?:require\w*|need\w*|requier\w*|necesit\w*)\s+(?:employer\s+|visa\s+)?(?:sponsor\w*|patrocin\w*)\b/.test(sem)) {
      return true;
    }

    return false;
  }

  const WORK_AUTH_COUNTRY_RAW_RX = /\b(?:U\.?S\.?A?\.?|USA|US|U\.?K\.?|UK|EU|EEA|UAE|EE\.?\s*UU\.?|EEUU|UE|EEE)\b/;
  const WORK_AUTH_COUNTRY_SEM_RX = new RegExp(
    '\\b(?:' +
      'united\\s+states|estados\\s+unidos|ee\\s+uu|eeuu|american|estadounidense|' +
      '(?:in|within|for|to)\\s+the\\s+us|work(?:ing)?\\s+in\\s+us|' +
      'us\\s+(?:work\\s+authori[sz]ation|visa|citizen\\w*|resident\\w*|residency|sponsorship|employment|soil|territory)|' +
      'canad(?:a|ian|iense)|' +
      'united\\s+kingdom|great\\s+britain|britain|british|england|scotland|wales|northern\\s+ireland|reino\\s+unido|gran\\s+bretana|britanic[oa]s?|inglaterra|escocia|gales|in\\s+the\\s+uk|' +
      'ireland|irish|irlanda|irlandes(?:a|es)?|' +
      'spain|spanish|espana|espanol(?:a|es)?|' +
      'european\\s+union|european\\s+economic\\s+area|schengen|union\\s+europea|espacio\\s+economico\\s+europeo|eu\\s+eea|ue\\s+eee|eea|eee|' +
      '(?:in|within|across|en|dentro\\s+de)\\s+(?:the\\s+|la\\s+)?(?:eu|ue|europe|europa)|' +
      'germany|alemania|german|aleman\\w*|france|francia|french|frances\\w*|italy|italia|italian\\w*|portugal|portuguese|portugues\\w*|' +
      'netherlands|holland|paises\\s+bajos|holanda|dutch|belgium|belgica|belgian|switzerland|suiza|swiss|suiz[oa]|austria|austrian|' +
      'sweden|suecia|swedish|norway|noruega|norwegian|denmark|dinamarca|danish|finland|finlandia|finnish|' +
      'poland|polonia|polish|czech\\s+republic|czechia|chequia|luxembourg|luxemburgo|estonia|latvia|letonia|lithuania|lituania|' +
      'romania|rumania|bulgaria|greece|grecia|hungary|hungria|croatia|croacia|slovakia|eslovaquia|slovenia|eslovenia|iceland|islandia|malta|cyprus|chipre|turkey|turquia|' +
      'australia|australian\\w*|new\\s+zealand|nueva\\s+zelanda|singapore|singapur|japan|japon|japanese|india|indian|china|chinese|' +
      'brazil|brasil|mexico|mexican\\w*|colombia|argentina|chile|peru|israel|korea|corea|taiwan|hong\\s+kong|' +
      'dubai|united\\s+arab\\s+emirates|emiratos\\s+arabes|saudi\\s+arabia|arabia\\s+saudita|south\\s+africa|sudafrica' +
    ')\\b'
  );
  const WORK_AUTH_CONDITION_RAW_RX = /\b(?:H-?1B1?|L-?1[AB]?|O-?1[AB]?|E-?[123]|F-?1|J-?1|B-?[12]|K-?1|TN-?[12]?|OPT|CPT|STEM[\s-]?OPT|EAD|DACA|TPS|PR|ILR|BRP|LMIA|PGWP|IEC|IMP|TFWP|NIE|TIE|ITAR)\b/;
  const WORK_AUTH_CONDITION_SEM_RX = new RegExp(
    '\\b(?:' +
      'h\\s*1\\s*b(?:\\s*1)?|green\\s+card|tarjeta\\s+verde|blue\\s+card|tarjeta\\s+azul|eu\\s+blue\\s+card|' +
      'open\\s+work\\s+permit|permiso\\s+de\\s+trabajo\\s+abierto|permiso\\s+abierto|' +
      'permanent\\s+residen\\w*|residen(?:te|cia)\\s+permanente|' +
      'citizen(?:ship)?|ciudadan(?:o|a|ia)|nacionalidad|foreign\\s+national|(?:us|u\\s+s|eu|eea|uk|canadian)\\s+national|' +
      'settled\\s+status|pre\\s+settled\\s+status|indefinite\\s+leave(?:\\s+to\\s+remain)?|working\\s+holiday|' +
      'without\\s+restrictions?|unrestricted|sin\\s+restricciones|sin\\s+limitaciones|any\\s+employer|cualquier\\s+empleador|' +
      'export\\s+control\\w*|export\\s+administration|security\\s+clearance|habilitacion\\s+de\\s+seguridad|u\\s*s\\s*person|us\\s+person|' +
      'asylee|refugee|refugiad[oa]|asilad[oa]|tn\\s+visa|opt\\s+ead|stem\\s+opt' +
    ')\\b'
  );

  function analyzeWorkAuthSpecificity(field) {
    const f = field || {};
    const rawHumanText = [
      f.label, f.ariaLabel, f.placeholder, f.title, f.groupLabel, f.sectionHeader
    ].filter(Boolean).join(' ');
    const semHumanText = toSemanticText(rawHumanText);

    const rawOptionsText = (Array.isArray(f.options) ? f.options : [])
      .filter((opt) => {
        if (opt && typeof opt === 'object') {
          const text = String(opt.text || '').trim();
          const value = String(opt.value || '').trim();
          return !isPlaceholderOption(text, value, Boolean(opt.disabled));
        }
        const text = String(opt || '').trim();
        return !isPlaceholderOption(text, text, false);
      })
      .map((opt) => (opt && typeof opt === 'object' ? [opt.text, opt.value].filter(Boolean).join(' ') : String(opt || '')))
      .filter(Boolean)
      .join(' ');
    const semOptionsText = toSemanticText(rawOptionsText);

    const hasSpecificCountry =
      WORK_AUTH_COUNTRY_RAW_RX.test(rawHumanText) ||
      WORK_AUTH_COUNTRY_SEM_RX.test(semHumanText) ||
      WORK_AUTH_COUNTRY_RAW_RX.test(rawOptionsText) ||
      WORK_AUTH_COUNTRY_SEM_RX.test(semOptionsText);

    const hasSpecificCondition =
      WORK_AUTH_CONDITION_RAW_RX.test(rawHumanText) ||
      WORK_AUTH_CONDITION_SEM_RX.test(semHumanText) ||
      WORK_AUTH_CONDITION_RAW_RX.test(rawOptionsText) ||
      WORK_AUTH_CONDITION_SEM_RX.test(semOptionsText);

    return {
      hasSpecificCountry,
      hasSpecificCondition,
      isSpecific: hasSpecificCountry || hasSpecificCondition
    };
  }

  function analyzeFormWorkAuthContext(fields, classifications) {
    const list = Array.isArray(fields) ? fields : [];
    const kinds = Array.isArray(classifications) ? classifications : [];
    let hasCountryScope = false;

    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!f) continue;
      const k = kinds[i];
      const isWorkAuthLike =
        k === 'authorizedToWork' ||
        k === 'requireSponsorship' ||
        (k === 'customCheck' && isNonBooleanWorkAuthPrompt(toSemanticText(buildSearchBlob(f)), f));
      if (!isWorkAuthLike) continue;
      if (analyzeWorkAuthSpecificity(f).hasSpecificCountry) {
        hasCountryScope = true;
        break;
      }
    }

    return { hasCountryScope };
  }

  function analyzeDeclarationContext(field, precomputedBlob, precomputedSem) {
    const blob = precomputedBlob !== undefined ? precomputedBlob : buildSearchBlob(field);
    const sem = precomputedSem !== undefined ? precomputedSem : toSemanticText(blob);
    const type = ((field && field.type) || '').toLowerCase();
    const tag = ((field && field.tagName) || '').toLowerCase();

    const hasTransactionalAppScope =
      /\b(?:this\s+application|my\s+application|your\s+application|application\s+status|status\s+of\s+(?:my|your)\s+application|this\s+interview|my\s+interview|this\s+role|this\s+position|esta\s+solicitud|mi\s+solicitud|su\s+solicitud|estado\s+de\s+(?:mi|su|la)\s+solicitud|mi\s+entrevista|esta\s+candidatura|candidatura\s+actual|esta\s+vacante|este\s+puesto)\b/.test(sem);

    const isChoiceLike =
      type === 'checkbox' ||
      type === 'radio' ||
      tag === 'select' ||
      Boolean(field && field.isCustomSelect) ||
      Boolean(field && field.isCheckboxGroup);

    const isMarketing =
      hasAny(blob, [
        'newsletter', 'newsletters', 'marketing', 'promocion', 'promociones', 'promotional',
        'promocional', 'comercial', 'comerciales',
        'future opportunities', 'future job opportunities', 'future career opportunities',
        'future roles', 'future positions', 'other career opportunities', 'other job opportunities',
        'similar opportunities', 'similar roles', 'similar positions', 'similar jobs',
        'upcoming opportunities', 'new job opportunities',
        'futuras oportunidades', 'futuras ofertas', 'futuras vacantes', 'futuros procesos',
        'futuras oportunidades profesionales', 'oportunidades futuras', 'otras oportunidades',
        'ofertas similares', 'vacantes similares', 'puestos similares',
        'talent community', 'talent pool', 'talent network', 'bolsa de empleo',
        'red de talento', 'comunidad de talento',
        'alerts', 'alertas', 'job alerts', 'alertas de empleo',
        'promotional communications', 'marketing communications', 'commercial communications',
        'comunicaciones comerciales', 'comunicaciones promocionales',
        'mailing list', 'lista de correo', 'boletin', 'boletines',
        'campaign email', 'campaign emails', 'email campaign', 'email campaigns',
        'e-mail campaign', 'e-mail campaigns', 'marketing campaign', 'marketing campaigns',
        'promotional campaign', 'promotional campaigns', 'recruiting campaign', 'recruiting campaigns',
        'recruitment campaign', 'recruitment campaigns', 'talent campaign', 'talent campaigns',
        'campaign communications', 'campaign updates', 'campaign messages',
        'campana de correo', 'campanas de correo', 'campana de email', 'campanas de email',
        'campana de e-mail', 'campanas de e-mail', 'correos de campana', 'emails de campana',
        'e-mails de campana', 'campana promocional', 'campanas promocionales',
        'campana comercial', 'campanas comerciales', 'campana informativa', 'campanas informativas',
        'campana de marketing', 'campanas de marketing', 'campana de empleo', 'campanas de empleo',
        'campana de reclutamiento', 'campanas de reclutamiento',
        'recibir campanas', 'recibir correos de campana', 'recibir emails de campana',
        'hear more about career opportunities', 'hear more about future',
        'campaignemail', 'emailcampaign', 'marketingcampaign', 'recruitingcampaign',
        'futureopportunities', 'careeropportunities', 'talentcommunity', 'talentpool',
        'talentnetwork', 'jobalerts', 'jobnotifications', 'marketingoptin', 'optinmarketing',
        'marketingconsent',
        'job posting notifications', 'new job posting notifications', 'job notifications',
        'new job notifications', 'posting notifications', 'job opening notifications',
        'new job opening notifications', 'job vacancy notifications', 'career notifications',
        'opportunity notifications', 'new opportunities notifications', 'job posting alerts',
        'new job postings', 'jobpostingnotifications', 'newjobpostingnotifications',
        'notificaciones de empleo', 'notificaciones de trabajo', 'notificaciones de nuevas ofertas',
        'notificaciones de nuevas vacantes', 'notificaciones de puestos', 'notificaciones de vacantes',
        'nuevas ofertas de empleo', 'nuevas vacantes de empleo', 'nuevos puestos de trabajo',
        'avisos de empleo', 'avisos de nuevas ofertas', 'avisos de vacantes',
        'alertas de trabajo', 'alertas de nuevas ofertas', 'alertas de vacantes'
      ]) ||
      /\b(?:receive|subscribe(?:\s+to)?|opt[\s-]?in(?:\s+to)?|agree\s+to\s+receive|consent\s+to\s+receive|hear\s+(?:more\s+)?about|keep\s+me\s+(?:informed|updated)|send\s+me|recibir|suscribir\w*|mantenerme\s+informad\w*|acept\w*\s+recibir|consient\w*\s+recibir)\b[^.]{0,80}\b(?:campaigns?|campanas?)\b/.test(sem) ||
      /\b(?:campaigns?|campanas?)\b[^.]{0,40}\b(?:e-?mails?|correos?|communications?|comunicaciones?|opt[\s-]?in|consent|messages?|mensajes?|updates?|novedades)\b/.test(sem) ||
      /\b(?:hear\s+(?:more\s+)?about|notify\s+me\s+(?:about|of)|keep\s+me\s+(?:informed|updated)\s+(?:about|on)|receive\s+(?:information|e-?mails?|updates?|notifications?)\s+(?:about|on|regarding))\b[^.]{0,60}\b(?:career\s+opportunities|future\s+(?:job\s+|career\s+)?(?:opportunities|openings|roles|positions|vacancies)|other\s+(?:opportunities|openings|roles|positions)|similar\s+(?:opportunities|jobs|roles|positions))\b/.test(sem) ||
      /\b(?:recibir\s+(?:informacion|correos?|e-?mails?|notificaciones?|avisos?|alertas?)\s+(?:sobre|de|acerca\s+de)|mantenerme\s+informad\w*\s+(?:sobre|de)|notificarme\s+(?:sobre|de)|avisarme\s+(?:sobre|de))\b[^.]{0,60}\b(?:oportunidades(?:\s+profesionales|\s+de\s+empleo|\s+futuras)?|futuras\s+(?:oportunidades|vacantes|ofertas|posiciones)|ofertas\s+(?:de\s+empleo|similares)|vacantes\s+(?:similares|futuras)|puestos\s+similares)\b/.test(sem) ||
      (!hasTransactionalAppScope &&
        (/\b(?:receive|subscribe(?:\s+to)?|opt[\s-]?in(?:\s+to)?|notify\s+me(?:\s+(?:about|of|when))?|send\s+me)\b[^.]{0,60}\b(?:(?:new|similar|future|other|career)\s+)?(?:job\s+postings?|job\s+openings?|job\s+vacancies|job\s+opportunities|career\s+opportunities)\b/.test(sem) ||
          /\b(?:receive|subscribe(?:\s+to)?|opt[\s-]?in(?:\s+to)?|send\s+me)\b[^.]{0,50}\b(?:notifications?|alerts?|updates?|e-?mails?)\b[^.]{0,40}\b(?:(?:new|similar|future|other)\s+)?(?:job\s+postings?|job\s+openings?|jobs?|vacancies|positions?|roles?|opportunities)\b/.test(sem) ||
          /\b(?:recibir|suscribir\w*|notificarme|avisarme|enviarme)\b[^.]{0,60}\b(?:notificaciones?|avisos?|alertas?|correos?|e-?mails?)\b[^.]{0,40}\b(?:(?:nuevas?|nuevos|similares|futuras|futuros)\s+)?(?:ofertas?|vacantes?|puestos?|empleos?|oportunidades?|publicaciones?)\b/.test(sem))) ||
      (type === 'checkbox' &&
        !hasTransactionalAppScope &&
        (hasAny(blob, ['career opportunities', 'oportunidades profesionales', 'hear more about', 'stay in touch', 'keep me informed', 'keep me updated', 'mantenerme informado', 'recibir novedades']) ||
          /\b(?:campaigns?|campanas?)\b/.test(sem))) ||
      (isChoiceLike &&
        !hasTransactionalAppScope &&
        /\b(?:receive|subscribe(?:\s+to)?|opt[\s-]?in(?:\s+to)?)\b[^.]{0,50}\b(?:e-?mails?|correos?|updates?|novedades|communications?|comunicaciones?)\b/.test(sem) &&
        !/\b(?:privacy|privacidad|gdpr|rgpd|lopd|data\s+protection|proteccion\s+de\s+datos)\b/.test(sem));

    const isNonCompeteQuestion =
      hasAny(blob, [
        'non-compete', 'non compete', 'noncompete',
        'non-solicitation', 'non solicitation', 'nonsolicitation',
        'restrictive covenant', 'restrictive agreement',
        'limit your ability to perform', 'prevent you from performing', 'prohibit you from working',
        'pacto de no competencia', 'acuerdo de no competencia', 'clausula de no competencia',
        'pacto de permanencia', 'exclusividad laboral', 'limitaciones contractuales'
      ]) ||
      (blob.includes('confidentiality') &&
        !hasAny(blob, ['applicant nda', 'candidate nda', 'interview nda']) &&
        hasAny(blob, [
          'other agreement', 'limit your ability', 'bound by', 'subject to',
          'former employer', 'previous employer', 'prior employer', 'do you have any'
        ]));

    const hasNdaOrConfidentiality =
      /\b(?:nda|n\.d\.a(?!\w)|non[\s-]?disclosure|nondisclosure|confidentiality\s+(?:agreement|notice|policy|undertaking|terms|obligation)|confidential\s+information|secrecy\s+agreement|proprietary\s+information|invention\s+assignment|acuerdo\s+de\s+confidencialidad|pacto\s+de\s+confidencialidad|compromiso\s+de\s+confidencialidad|clausula\s+de\s+confidencialidad|aviso\s+de\s+confidencialidad|convenio\s+de\s+confidencialidad|acuerdo\s+de\s+no\s+divulgacion|no\s+divulgacion|informacion\s+confidencial)\b/.test(sem);

    const hasBackgroundOrVetting =
      /\b(?:background\s+(?:check|checks|screening|investigation|verification|report|inquiry|inquiries|history)|pre[\s-]?employment\s+(?:check|checks|screening|verification|background)|employment\s+screening|candidate\s+screening|consumer\s+report|investigative\s+consumer\s+report|fcra|criminal\s+(?:record|history|background|check|conviction)|convictions|felony|misdemeanor|police\s+(?:check|clearance)|sanctions\s+check|watchlist\s+check|security\s+clearance|drug\s+(?:test|screen|testing)|substance\s+(?:abuse|screening)|credit\s+check|reference\s+(?:check|checks)|vetting|foresee\s+(?:any\s+)?issues?|anticipate\s+(?:any\s+)?issues?|issues?\s+with\s+the\s+result|contingent\s+upon|conditional\s+upon|comprobacion\s+de\s+antecedentes|verificacion\s+de\s+antecedentes|chequeo\s+de\s+antecedentes|revision\s+de\s+antecedentes|control\s+de\s+antecedentes|investigacion\s+de\s+antecedentes|estudio\s+de\s+antecedentes|informe\s+de\s+antecedentes|antecedentes\s+(?:penales|laborales|judiciales|criminales|policiales)|certificado\s+de\s+antecedentes|verificacion\s+previa|comprobacion\s+previa|prueba\s+de\s+drogas|control\s+de\s+drogas|analisis\s+toxicologico|comprobacion\s+de\s+referencias|verificacion\s+de\s+referencias|verificacion\s+crediticia|preve\w*\s+(?:algun\s+|ningun\s+)?problema|ningun\s+(?:problema|inconveniente)\s+con\s+el\s+resultado|sin\s+(?:problemas|inconvenientes)\s+con\s+el\s+resultado|anticipa\w*\s+(?:algun\s+)?problema|supeditad\w*\s+a|condicionad\w*\s+a)\b/.test(sem);

    const hasIdentityVerification =
      /\b(?:identity\s+(?:verification|check|checks|screening)|verify\s+(?:your|my)\s+identity|verification\s+of\s+(?:your\s+)?identity|confirm\s+(?:your|my)\s+identity|proof\s+of\s+identity|id\s+(?:verification|check)|government[\s-]issued\s+id|photo\s+id|biometric\w*|verificacion\s+de\s+(?:la\s+)?identidad|comprobacion\s+de\s+(?:la\s+)?identidad|chequeo\s+de\s+identidad|control\s+de\s+identidad|verificar\s+(?:tu|su|mi)\s+identidad|acreditar\s+(?:tu|su|mi)\s+identidad|confirmar\s+(?:tu|su|mi)\s+identidad|documento\s+de\s+identidad|prueba\s+de\s+identidad|identidad\s+y\s+antecedentes|antecedentes\s+e\s+identidad)\b/.test(sem);

    const hasRightToWork =
      /\b(?:right\s+to\s+work|work\s+authori[sz]ation|employment\s+authori[sz]ation|employment\s+eligibility|legal\s+right\s+to\s+work|eligibility\s+to\s+work|authorized\s+to\s+work|authorised\s+to\s+work|permission\s+to\s+work|work\s+permit|e\s+verify|i\s+9|derecho\s+(?:legal\s+)?a\s+trabajar|autorizacion\s+(?:de|para)\s+trabajar|autorizacion\s+laboral|elegibilidad\s+(?:laboral|para\s+trabajar)|habilitad\w*\s+para\s+trabajar|permiso\s+(?:de|para)\s+trabajar|situacion\s+migratoria)\b/.test(sem);

    const hasAttestationOrConduct =
      /\b(?:true\s+and\s+accurate|true\s+and\s+complete|accurate\s+and\s+complete|false\s+information|misrepresentation|perjury|code\s+of\s+conduct|conflict\s+of\s+interest|anti\s+bribery|anti\s+corruption|veraz\s+y\s+completa|veridica|cierta\s+y\s+exacta|informacion\s+falsa|bajo\s+juramento|codigo\s+de\s+conducta|conflicto\s+de\s+interes\w*|anticorrupcion)\b/.test(sem);

    const hasTermsDeclaration =
      /\b(?:terms\s+(?:and\s+conditions|of\s+(?:use|service|application|employment))|terminos\s+(?:y\s+condiciones|de\s+uso)|condiciones\s+(?:de\s+uso|generales))\b/.test(sem);

    const isNoticeOrAcknowledgementPrompt =
      /\b(?:acknowledge|acknowledgement|acknowledgment|notice|declaration|undertake|understand\s+and\s+agree|have\s+read|reconozco|reconocimiento|aviso|declaracion|he\s+leido|acepto\s+el\s+aviso|manifiesto\s+que\s+comprendo)\b/.test(sem) &&
      !/\b(?:are\s+you|do\s+you|can\s+you|will\s+you|have\s+you|estas|tienes|puedes|requieres|necesitas|cuentas\s+con|posees)\b/.test(sem);

    const isNonPrivacyDeclaration =
      hasNdaOrConfidentiality ||
      hasBackgroundOrVetting ||
      hasIdentityVerification ||
      hasRightToWork ||
      hasAttestationOrConduct;

    const isProtectedNoticeChoice =
      (hasNdaOrConfidentiality && !isNonCompeteQuestion) ||
      hasBackgroundOrVetting ||
      hasIdentityVerification ||
      hasAttestationOrConduct ||
      (hasRightToWork && isNoticeOrAcknowledgementPrompt);

    const hasExplicitPrivacyCue =
      /\b(?:privacy|privacidad|gdpr|rgpd|lopd|lopdgdd|ccpa|data\s+protection|proteccion\s+de\s+datos|politica\s+de\s+datos|personal\s+data|datos\s+personales|tratamiento\s+de\s+(?:mis\s+|sus\s+|los\s+)?datos)\b/.test(sem);

    const isDeclaration =
      isChoiceLike &&
      !isMarketing &&
      (hasExplicitPrivacyCue ||
        hasTermsDeclaration ||
        isProtectedNoticeChoice ||
        (hasRightToWork && type === 'checkbox'));

    return {
      isMarketing,
      isNonCompeteQuestion,
      isNonPrivacyDeclaration,
      isProtectedNoticeChoice,
      hasExplicitPrivacyCue,
      isDeclaration
    };
  }

  function isDeclarationField(field) {
    return analyzeDeclarationContext(field).isDeclaration;
  }

  function isMarketingOptInField(field) {
    if (!field || field.required) return false;
    const type = ((field && field.type) || '').toLowerCase();
    const tag = ((field && field.tagName) || '').toLowerCase();
    const isChoiceLike =
      type === 'checkbox' ||
      type === 'radio' ||
      tag === 'select' ||
      Boolean(field && field.isCustomSelect) ||
      Boolean(field && field.isCheckboxGroup);
    if (!isChoiceLike) return false;
    return analyzeDeclarationContext(field).isMarketing;
  }

  /**
   * Detects prompts asking which job/office/target location the candidate is applying for
   * or prefers to work from, rather than the candidate's current residence.
   */
  function isTargetJobLocationPrompt(sem) {
    if (!sem) return false;
    const hasCurrentResidenceCue =
      /\b(?:current\s+location|currently\s+located|currently\s+reside|where\s+(?:you|do\s+you)\s+(?:currently\s+|presently\s+)?(?:reside|live)|where\s+are\s+you\s+(?:currently\s+|presently\s+)?(?:located|based)|country\s+of\s+residence|ubicacion\s+actual|residencia\s+actual|lugar\s+de\s+residencia|donde\s+(?:resides|vives|te\s+encuentras|estas\s+ubicado))\b/.test(sem);
    if (hasCurrentResidenceCue) return false;

    if (
      /(?:opportunity|job|posting|position|role|vacancy|office|workplace|worksite|preferred|desired|target)location/.test(sem) ||
      /\b(?:opportunity|job|posting|position|role|vacancy|office|workplace|worksite|work|preferred|desired|target)\s+(?:location|locations|office|offices|hub|site|sede|ubicacion|ubicaciones|oficina|centro\s+de\s+trabajo)\b/.test(sem) ||
      /\b(?:opportunity|job|posting|position|role|vacancy|preferred|desired|target)\s+(?:city|cities|country|countries|state|region|ciudad|ciudades|pais|paises|provincia)\b/.test(sem) ||
      /\b(?:location|ubicacion)\s+(?:preference|preferences|applied\s+for|you\s+are\s+applying|del\s+puesto|de\s+la\s+oferta|de\s+la\s+vacante|de\s+trabajo|solicitada|deseada|preferida)\b/.test(sem) ||
      /\b(?:preferencia|preferencias)\s+de\s+(?:ubicacion|oficina|sede|trabajo)\b/.test(sem)
    ) {
      return true;
    }

    const asksAboutGeoUnit =
      /\b(?:location|locations|office|offices|hub|site|city|cities|country|countries|state|region|ubicacion|ubicaciones|oficina|oficinas|sede|ciudad|ciudades|pais|paises|provincia|region)\b/.test(sem);
    const hasApplyingOrDesiredWorkCue =
      /\b(?:applying\s+(?:for|to)|apply\s+(?:for|to)|be\s+considered\s+for|interested\s+in\s+working|would\s+you\s+(?:like|prefer)\s+to\s+work|prefer\s+to\s+work|want\s+to\s+work|estas\s+(?:aplicando|postulando|optando)|presentas\s+(?:tu\s+)?candidatura|solicitas\s+(?:el\s+puesto|la\s+oferta|la\s+vacante)?|te\s+gustaria\s+trabajar|prefieres\s+trabajar|deseas\s+trabajar)\b/.test(sem);

    return asksAboutGeoUnit && hasApplyingOrDesiredWorkCue;
  }

  /**
   * Analyzes whether a location, country, or nationality/citizenship field asks
   * a compound question (missing part of the answer, e.g. country + time zone),
   * a conditional question (unresolved prerequisite or fallback instruction such
   * as "put n/a if..."), a non-primary/dual question, or a yes/no status check.
   */
  function analyzeGeoIdentityContext(field, precomputedBlob, precomputedSem) {
    const f = field || {};
    const blob = precomputedBlob !== undefined ? precomputedBlob : buildSearchBlob(f);
    const sem = precomputedSem !== undefined ? precomputedSem : toSemanticText(blob);
    const ownHumanRaw =
      [f.label, f.ariaLabel, f.placeholder, f.title].filter(Boolean).join(' ') ||
      f.groupLabel ||
      '';
    const ownHumanAscii = ownHumanRaw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const ownHumanLower = ownHumanAscii.toLowerCase();
    const humanSem = toSemanticText(ownHumanRaw) || sem;

    const opts = getNormalizedOptions(f);
    const isYesNoOptions =
      opts.length >= 2 &&
      opts.every((o) => {
        const t = o.text || o.value;
        return /^(?:yes|no|si|true|false|unsure|not sure|prefer not to say|decline|n a|select.*|choose.*|selecciona.*|elige.*)$/.test(t);
      }) &&
      opts.some((o) => /^(?:yes|si|true)$/.test(o.text || o.value)) &&
      opts.some((o) => /^(?:no|false)$/.test(o.text || o.value));

    const startsWithYesNoAux =
      /^(?:are\s+you|do\s+you|did\s+you|have\s+you|will\s+you|can\s+you|would\s+you|is\s+your|is\s+[a-z]+\s+your|eres|estas|tienes|posees|cuentas\s+con|resides|vives|es\s+tu|es\s+su)\b/.test(
        humanSem
      );
    const hasOpenWhCue =
      /\b(?:what|which|where|specify|indicate|select|choose|state|enter|provide|cual|cuales|que|donde|especifica|indica|selecciona|elige|escribe|introduce)\b/.test(
        humanSem
      );
    const isBooleanQuestion = isYesNoOptions || (startsWithYesNoAux && !hasOpenWhCue);

    const hasEnglishConditionalClause =
      /\bif\s+(?:you|not|applicable|so|yes|no|answered|selected|different|outside|other|the\s+answer|this\s+is|it\s+is)\b/.test(
        humanSem
      ) ||
      /\b(?:only\s+if|unless|except\s+if|provided\s+that|assuming\s+you|should\s+you)\b/.test(humanSem) ||
      /(?:^|[,.;:(])\s*if\b/.test(ownHumanLower);

    const hasSpanishConditionalClause =
      /\bsi\s+(?:no\b|eres\b|tienes\b|estas\b|resides\b|vives\b|trabajas\b|cuentas\b|posees\b|requieres\b|necesitas\b|aplica\b|respondiste\b|contestaste\b|seleccionaste\b|la\s+respuesta\b|es\s+asi\b|es\s+diferente\b|es\s+distint[oa]\b)/.test(
        humanSem
      ) ||
      /\b(?:solo\s+si|a\s+menos\s+que|salvo\s+que|excepto\s+si|siempre\s+que|en\s+caso\s+de\s+(?:no\b|ser\b|tener\b|que\b|aplicar\b|responder\b|contestar\b|ser\s+necesario)|en\s+caso\s+afirmativo|en\s+caso\s+negativo|en\s+caso\s+contrario)\b/.test(
        humanSem
      ) ||
      /(?:^|[,.;:(])\s*si\b(?!\s*\/\s*no\b)/.test(ownHumanLower);

    const hasConditionalFallbackInstruction =
      /\bn\s*\/\s*a\b/i.test(ownHumanRaw) ||
      /\b(?:put|write|enter|type|input|state|indicate|specify|insert|fill|mark|select|choose|pon|escribe|indica|introduce|anota|senala)\s+(?:n\s+a|none|not\s+applicable|no\s+aplica|ningun[oa]?)\b/.test(
        humanSem
      ) ||
      /\b(?:leave\s+blank|leave\s+empty|dejar\s+en\s+blanco|dejar\s+vacio)\b/.test(humanSem) ||
      /\b(?:n\s+a|not\s+applicable|no\s+aplica)\s+(?:if|when|for|unless|si|cuando|para|salvo)\b/.test(humanSem);

    const hasNonPrimaryOrRestrictedAudienceCue =
      /\b(?:non[\s-]?eu|non[\s-]?eea|non[\s-]?us|no\s+comunitario\w*|outside\s+(?:the\s+)?(?:eu|eea|us|uk|spain|europe)|fuera\s+de\s+(?:la\s+ue|espana|europa)|second\s+(?:nationality|citizenship)|other\s+(?:nationality|citizenship)|additional\s+(?:nationality|citizenship)|dual\s+(?:nationality|citizenship)|segunda\s+(?:nacionalidad|ciudadania)|otra\s+(?:nacionalidad|ciudadania)|doble\s+(?:nacionalidad|ciudadania)|previous\s+country|former\s+(?:nationality|citizenship|country)|pais\s+(?:de\s+residencia\s+)?anterior)\b/.test(
        humanSem
      );

    const isConditional =
      hasEnglishConditionalClause ||
      hasSpanishConditionalClause ||
      hasConditionalFallbackInstruction ||
      hasNonPrimaryOrRestrictedAudienceCue;

    const hasTimeZoneCue =
      /\b(?:time\s*zones?|timezones?|utc(?:\s*offset)?|gmt(?:\s*offset)?|time\s+difference|zonas?\s+horarias?|husos?\s+horarios?|franjas?\s+horarias?|diferencias?\s+horarias?)\b/.test(
        humanSem
      );

    const hasIdentityDocOrVisaCue =
      /\b(?:passports?|pasaportes?|national\s+id|id\s+number|dni|nie|nif|ssn|tax\s+(?:id|residen\w*|number)|numero\s+de\s+(?:pasaporte|identidad|documento)|visas?|visados?|work\s+permits?|permisos?\s+de\s+(?:trabajo|residencia)|immigr\w*|migratori\w*|residency\s+status|estatus\s+(?:migratorio|de\s+residencia)|situacion\s+(?:migratoria|de\s+residencia))\b/.test(
        humanSem
      );

    const hasExtraUnstoredGeoCue =
      /\b(?:how\s+long|since\s+when|years?\s+(?:of\s+)?residen\w*|months?\s+(?:of\s+)?residen\w*|desde\s+cuando|cuanto\s+tiempo|anos\s+de\s+residencia|date\s+of\s+birth|birth\s*date|fecha\s+de\s+nacimiento|relocat\w*|reubic\w*|notice\s+period|preaviso|start\s+date|fecha\s+de\s+incorporacion|availability|disponibilidad|salary|salario|compensacion|languages?\s+spoken|idiomas?\s+que\s+hablas|working\s+hours|horario\s+(?:de\s+trabajo|laboral)|nearest\s+(?:airport|hub|office)|aeropuerto\s+mas\s+cercano)\b/.test(
        humanSem
      );

    const mixesNationalityAndCountry =
      (/\b(?:nationality|citizenship|nacionalidad|ciudadania)\b/.test(humanSem) &&
        /\b(?:country\s+of\s+residence|current\s+country|country\s+where\s+you\s+(?:live|reside|are\s+based)|pais\s+de\s+residencia|pais\s+actual|pais\s+donde\s+(?:vives|resides))\b/.test(
          humanSem
        )) ||
      /\b(?:nationality|citizenship|nacionalidad|ciudadania)\s+(?:and|y|e|plus|mas)\s+(?:country|pais)(?!\s+(?:of|de)\s+(?:nationality|citizenship|nacionalidad|ciudadania))\b/.test(
        humanSem
      ) ||
      /\b(?:country|pais)(?:\s+of\s+residence|\s+de\s+residencia)?\s+(?:and|y|e|plus|mas)\s+(?:nationality|citizenship|nacionalidad|ciudadania)\b/.test(
        humanSem
      ) ||
      /\b(?:nationality|citizenship|nacionalidad|ciudadania)\s*[&+,/]\s*(?:country|pais)(?!\s+(?:of|de)\s+(?:nationality|citizenship|nacionalidad|ciudadania))\b/i.test(
        ownHumanAscii
      ) ||
      /\b(?:country|pais)(?:\s+of\s+residence|\s+de\s+residencia)?\s*[&+,/]\s*(?:nationality|citizenship|nacionalidad|ciudadania)\b/i.test(
        ownHumanAscii
      );

    const coordinatesCountryWithOtherConcept =
      /\b(?:country|countries|pais|paises)(?:\s+of\s+(?:residence|origin|birth)|\s+de\s+(?:residencia|origen|nacimiento))?\s*(?:and\/or|and|&|\+|y\/o|y|e|as\s+well\s+as|along\s+with|asi\s+como|junto\s+con|\/)\s+(?!(?:region|regions|territory|territories|area|areas|regiones|territorio|territorios|or\s+region|o\s+region|click|press|submit|save|continue|proceed|confirm|verify|ensure|make|wait|then|pulsa|haz|guarda|continua|confirma|verifica|asegurate|luego)\b)[a-z]/i.test(
        ownHumanAscii
      );

    const coordinatesNationalityWithOtherConcept =
      /\b(?:nationality|nationalities|citizenship|citizenships|nacionalidad|nacionalidades|ciudadania|ciudadanias)\s*(?:and\/or|and|&|\+|y\/o|y|e|as\s+well\s+as|along\s+with|asi\s+como|junto\s+con|\/)\s+(?!(?:nationality|nationalities|citizenship|citizenships|nacionalidad|nacionalidades|ciudadania|ciudadanias|or\s+citizenship|o\s+ciudadania|(?:country|pais)\s+(?:of|de)\s+(?:nationality|citizenship|nacionalidad|ciudadania)|click|press|submit|save|continue|proceed|confirm|verify|ensure|make|wait|then|pulsa|haz|guarda|continua|confirma|verifica|asegurate|luego)\b)[a-z]/i.test(
        ownHumanAscii
      );

    const isCompoundCityAndCountry =
      /\b(?:city|ciudad)\s*(?:and|&|\+|y|e|\/|,)\s*(?:country|pais)\b/i.test(ownHumanAscii) ||
      /\b(?:country|pais)\s*(?:and|&|\+|y|e|\/|,)\s*(?:city|ciudad)\b/i.test(ownHumanAscii);

    const hasUnsupportedCompoundCue =
      hasTimeZoneCue ||
      hasIdentityDocOrVisaCue ||
      hasExtraUnstoredGeoCue ||
      mixesNationalityAndCountry ||
      coordinatesNationalityWithOtherConcept ||
      (coordinatesCountryWithOtherConcept && !isCompoundCityAndCountry);

    return {
      isBooleanQuestion,
      isConditional,
      isCompoundCityAndCountry,
      hasUnsupportedCompoundCue,
      shouldLeaveForReview: isBooleanQuestion || isConditional || hasUnsupportedCompoundCue
    };
  }

  /**
   * Analyzes whether a field asks for the candidate's own name vs. pronunciation,
   * a third-party/referrer name, a conditional/former/alternate name, or a non-person entity.
   */
  function analyzeNameFieldContext(blob, sem, tag, isChoiceControl) {
    const isTextLike = !isChoiceControl && tag !== 'textarea';
    const isPronunciationPrompt =
      /(?:pronounc|pronunc|phonetic|fonetic)/.test(sem) ||
      /\b(?:how\s+(?:do\s+you|to|should\s+we)\s+say|como\s+(?:se\s+dice|se\s+pronuncia|pronuncias|pronunciar))\b/.test(sem);
    const isThirdPartyPrompt =
      /\b(?:referr(?:er|ed|al|ing)|refer\s+(?:you|us|the\s+candidate|a\s+candidate)|recommend(?:er|ed|ing|ation)|referid[oa]s?|referente|referenciad[oa]s?|referir\w*|refirio|refiere|recomendad[oa]s?|recomendador\w*|recomendar\w*|recomendo|recomienda|who\s+(?:referred|recommended|told|introduced|sent)|quien\s+(?:te\s+)?(?:refirio|recomendo|refiere|recomienda|envio)|person\s+who\s+(?:referred|recommended)|persona\s+que\s+(?:te\s+)?(?:refirio|recomendo|refiere|recomienda)|employee\s+who\s+(?:referred|recommended)|empleado\s+que\s+(?:te\s+)?(?:refirio|recomendo)|someone\s+(?:who|you\s+know|at\b|working)|anyone\s+(?:you\s+know|working)|know\s+(?:anyone|someone)|who\s+do\s+you\s+know|their\s+(?:full\s+|first\s+|last\s+)?name|his\s+(?:or\s+her\s+)?name|alguien\s+(?:que|a\s+quien)|conoces\s+a\s+alguien)\b/.test(sem) ||
      /\b(?:name\s+of\s+(?:the\s+)?(?:person|employee|individual|colleague|friend|recruiter|referrer|contact|reference)|nombre\s+de\s+(?:la\s+persona|quien|tu\s+contacto|tu\s+referencia|tu\s+recomendador|tu\s+reclutador)|nombre\s+del\s+(?:reclutador|responsable|supervisor|manager|jefe|recomendador|referente|empleado|contacto))\b/.test(sem) ||
      /\b(?:emergency\s+contact|contacto\s+de\s+emergencia|next\s+of\s+kin|contact\s+person|persona\s+de\s+contacto|contact\s+name|nombre\s+de\s+contacto|hiring\s+manager|reclutador|beneficiary|beneficiario|witness|testigo|spouse|conyuge|conocido)\b/.test(sem) ||
      /\b(?:manager|supervisor|recruiter|reference|referee|colleague|friend|parent|guardian|partner|father|mother)(?:\s+s)?\s+(?:full\s+|first\s+|last\s+|middle\s+|given\s+|family\s+|preferred\s+)?(?:name|surname|nombre|apellido)\b/.test(sem) ||
      /\b(?:nombre|apellidos?)\s+(?:completo\s+|de\s+|del\s+|de\s+la\s+|de\s+tu\s+|de\s+su\s+)+(?:manager|jefe|supervisor|reclutador|responsable|companero|amigo|referencia|conocido|padre|madre|pareja|conyuge|tutor)\b/.test(sem);
    const isConditionalOrAlternate =
      /\b(?:if\s+(?:it\s+is\s+|this\s+is\s+|they\s+are\s+)?different|different\s+(?:than|from)|differs?\s+from|if\s+not\s+the\s+same|not\s+the\s+same\s+as|only\s+if\s+(?:different|it\s+differs)|si\s+(?:es\s+|son\s+)?(?:diferente|diferentes|distint[oa]s?|difiere|difieren)|diferente(?:s)?\s+(?:al|a|de|del)|distint[oa]s?\s+(?:al|a|de|del)|difiere(?:n)?\s+d?el|en\s+caso\s+de\s+(?:ser\s+)?(?:diferente|distint[oa])|si\s+no\s+coincide|solo\s+si\s+(?:es\s+|son\s+)?(?:diferente|diferentes|distint[oa]s?|difiere))\b/.test(sem) ||
      /\b(?:former|previous|prior|maiden|birth|other|alternate|alternative|anterior|previo|previa|soltera|nacimiento|otro|otros|alternativo|alternativa)\s+(?:legal\s+|full\s+|first\s+|last\s+|middle\s+|family\s+)?(?:name|names|surname|surnames|nombre|nombres|apellido|apellidos)\b/.test(sem) ||
      /\b(?:nombre|nombres|apellido|apellidos)\s+(?:anterior|anteriores|previo|previa|de\s+soltera|de\s+nacimiento|alternativo)\b/.test(sem) ||
      /\b(?:previously\s+known\s+as|formerly\s+known\s+as|also\s+known\s+as|other\s+names?\s+used|alias|a\s*k\s*a|conocid[oa]\s+anteriormente|tambien\s+conocid[oa]|otros?\s+nombres?\s+usados?)\b/.test(sem);
    const isMetaQuestion =
      /\b(?:chang(?:e|ed|ing)\s+(?:your\s+|legal\s+)?name|name\s+chang(?:e|ed)|cambio\s+de\s+nombre|cambiad[oa]\s+(?:tu|su)\s+nombre)\b/.test(sem) ||
      /\b(?:match(?:es)?\s+(?:your\s+)?(?:id|passport|government|license|degree|transcript|diploma)|same\s+as\s+(?:on\s+)?(?:your\s+)?(?:id|passport|government|license)|coincide\s+con\s+(?:tu|su)\s+(?:dni|pasaporte|documento))\b/.test(sem);
    const hasEntityDisqualifier = hasAny(blob, [
      'company', 'empresa', 'employer', 'empleador', 'school', 'universidad',
      'university', 'college', 'institution', 'institucion', 'organization', 'organisation', 'organizacion',
      'degree', 'project', 'proyecto', 'bank', 'banco',
      'document', 'documento', 'certificate', 'certificado', 'certification', 'certificacion',
      'job name', 'role name', 'position name',
      'nombre del puesto', 'nombre del cargo', 'nombre de la oferta',
      'domain', 'dominio', 'website', 'sitio web', 'brand', 'marca',
      'product', 'producto', 'device', 'dispositivo'
    ]);
    const hasAddressDisqualifier = hasAny(blob, [
      /\bvia\b/, /\bvias\b/, 'nombrevia', 'nombre-via', 'street', 'streetname', 'street-name',
      'calle', /\broad\b/, 'avenue', 'avenida', 'plaza', 'paseo', 'camino', 'carretera',
      'thoroughfare', 'address', 'direccion', 'domicilio', 'residence', 'residencia',
      'ubicacion', 'location', 'building', 'edificio', 'urbanizacion', 'bloque', 'portal',
      'escalera', 'piso', 'puerta', 'apartment', 'suite', 'postal', /\bzip\b/,
      'city', 'ciudad', /\btown\b/, 'localidad', 'poblacion', 'municipio', 'municipality',
      'provincia', 'province', 'country', 'pais', 'denominacion'
    ]);

    const isPreferredSubject =
      !isConditionalOrAlternate ||
      (/^(?:your\s+|tu\s+|su\s+)?(?:preferred\s+(?:first\s+|given\s+)?name|nombre\s+(?:de\s+pila\s+)?preferido|nickname|apodo)\b/.test(sem) &&
        !/\b(?:different\s+(?:than|from|to)|differs?\s+from|diferente\s+(?:al|a|de|del)|distint[oa]\s+(?:al|a|de|del)|difiere\s+d?el)\s+(?:your\s+|the\s+|tu\s+|su\s+|el\s+)?(?:preferred|chosen|display|preferido)\b/.test(sem));

    return {
      isPronunciationPrompt,
      canMatchPreferredName:
        isTextLike && !isPronunciationPrompt && !isThirdPartyPrompt && !isMetaQuestion && isPreferredSubject,
      canMatchStructuredName:
        isTextLike && !isPronunciationPrompt && !isThirdPartyPrompt && !isConditionalOrAlternate && !isMetaQuestion,
      canMatchFullName:
        isTextLike &&
        !isPronunciationPrompt &&
        !isThirdPartyPrompt &&
        !isConditionalOrAlternate &&
        !isMetaQuestion &&
        !hasEntityDisqualifier &&
        !hasAddressDisqualifier
    };
  }

  function classifyFieldRaw(field) {
    const type = (field.type || '').toLowerCase();
    const tag = (field.tagName || '').toLowerCase();
    const blob = buildSearchBlob(field);
    const sem = toSemanticText(blob);
    const ac = normalizeText(field.autocomplete || '');
    const autoId = normalizeText(field.dataAutomationId || '');

    if (['password', 'hidden', 'file', 'reset', 'image'].includes(type)) {
      return null;
    }
    if (!field.isCustomSelect && ['submit', 'button', 'search'].includes(type)) {
      return null;
    }
    if (hasAny(blob, ['captcha', 'recaptcha', 'hcaptcha', 'turnstile', 'password', 'contrasena', 'clave'])) {
      return null;
    }

    // 1. Privacy / GDPR / Data Protection consent (never marketing, NDA, background, identity, right-to-work, or attestations)
    const decl = analyzeDeclarationContext(field, blob, sem);
    if (type === 'checkbox') {
      if (decl.isMarketing || decl.isNonPrivacyDeclaration) {
        return null;
      }
      if (decl.hasExplicitPrivacyCue) {
        return 'privacyConsent';
      }
      if (hasAny(blob, [
        'fluent in this language', 'i am fluent in this language',
        'fluido en este idioma', 'domino este idioma', 'hablo este idioma con fluidez',
        'nivel fluido en este idioma'
      ])) {
        return 'languageFluentCheck';
      }
      return null;
    }

    // Conditional follow-up text boxes ("If yes, please explain", "If other, specify", "Please Specify")
    if (isConditionalFollowUp(blob, tag, type, Boolean(field.isCustomSelect), field)) {
      return 'customCheck';
    }

    const isChoiceControl = tag === 'select' || field.isCustomSelect || type === 'radio' || Boolean(field.isCheckboxGroup);
    if (isChoiceControl) {
      if (decl.isMarketing || decl.isProtectedNoticeChoice) {
        return null;
      }
      if (!decl.isNonPrivacyDeclaration && decl.hasExplicitPrivacyCue) {
        return 'privacyConsent';
      }
    }

    // 2. Email
    if (
      type === 'email' ||
      ac === 'email' ||
      autoId.includes('email') ||
      hasAny(blob, ['email', 'e-mail', 'correo electronico', 'correo'])
    ) {
      return 'email';
    }

    // 3. Phone country code selector vs phone number vs phone device type
    if (
      !hasAny(blob, ['sin prefijo', 'sin codigo de pais', 'without country code', 'without prefix', 'no prefix']) &&
      (
        autoId.includes('countryphonecode') ||
        autoId.includes('phonecode') ||
        hasAny(blob, [
          'country code', 'phone code', 'dial code', 'calling code',
          'codigo de pais', 'prefijo', 'indicativo'
        ])
      )
    ) {
      return 'phoneCountryCode';
    }
    if (hasAny(blob, ['device type', 'phone type', 'tipo de telefono'])) {
      return 'phoneDeviceType';
    }
    if (
      !/phonetic/.test(sem) &&
      (
        type === 'tel' ||
        ac === 'tel' ||
        ac === 'tel-national' ||
        autoId.includes('phonenumber') ||
        hasAny(blob, ['phone', 'telephone', 'mobile', /\bcell\b/, 'cellphone', 'telefono', 'movil', 'celular'])
      )
    ) {
      if (!hasAny(blob, ['extension'])) {
        return 'phone';
      }
      return null;
    }

    // 4. Links
    if (hasAny(blob, ['linkedin'])) return 'linkedin';
    const hasGithubLink = hasAny(blob, ['github', 'gitlab']);
    const isCompanyWebsite = hasAny(blob, [
      'company website', 'employer website', 'business website', 'organization website',
      'web de la empresa', 'sitio web de la empresa'
    ]);
    const rawLinkText = [field.label, field.ariaLabel, field.placeholder, field.title].filter(Boolean).join(' ');
    const hasPortfolioWithGithub =
      hasGithubLink &&
      !isCompanyWebsite &&
      (hasAny(blob, ['portfolio', 'portafolio', 'personal website', 'personal site', 'personal url', 'online portfolio']) ||
        /\b(github|gitlab)\s+(or|o)\s+(website|web|site|sitio web|pagina web|homepage)\b/.test(blob) ||
        /\b(website|web|site|sitio web|pagina web|homepage)\s+(or|o)\s+(github|gitlab)\b/.test(blob) ||
        /(github|gitlab)\s*[/|]\s*(website|web|site|portfolio|portafolio|homepage)/i.test(rawLinkText) ||
        /(website|web|site|portfolio|portafolio|homepage)\s*[/|]\s*(github|gitlab)/i.test(rawLinkText));
    if (hasPortfolioWithGithub) return 'portfolioOrGithub';
    if (hasGithubLink) return 'github';
    if (
      hasAny(blob, [
        'other website', 'other site', 'other url', 'other link',
        'additional website', 'additional url', 'secondary website', 'another website',
        'otra web', 'otro sitio web', 'otra url', 'otro enlace'
      ])
    ) {
      return 'otherWebsite';
    }
    if (
      !isCompanyWebsite &&
      hasAny(blob, [
        'portfolio', 'portafolio', 'personal website', 'personal site', 'personal url',
        'online portfolio', 'homepage', 'website', 'sitio web', 'pagina web', 'web personal'
      ])
    ) {
      return 'portfolio';
    }

    // 5. Name fields
    const nameCtx = analyzeNameFieldContext(blob, sem, tag, isChoiceControl);
    if (
      nameCtx.canMatchPreferredName &&
      hasAny(blob, [
        'preferred name', 'preferred first name', 'preferred given name',
        'nombre preferido', 'nombre de pila preferido', 'nickname', 'apodo'
      ])
    ) {
      return 'preferredName';
    }
    if (nameCtx.canMatchStructuredName) {
      if (
        ac === 'additional-name' ||
        autoId.includes('middlename') ||
        hasAny(blob, ['middle name', 'middlename', 'segundo nombre'])
      ) {
        return 'middleName';
      }
      if (
        hasAny(blob, [
          'second surname', 'second last name', 'maternal surname',
          'segundo apellido', 'apellido 2', '2o apellido', '2 apellido'
        ])
      ) {
        return 'secondSurname';
      }
      if (
        hasAny(blob, [
          'first surname', 'paternal surname',
          'primer apellido', 'apellido 1', '1er apellido', '1 apellido'
        ])
      ) {
        return 'firstSurname';
      }
      if (
        ac === 'family-name' ||
        autoId.includes('lastname') ||
        hasAny(blob, ['last name', 'lastname', 'surname', 'family name', 'apellidos', 'apellido'])
      ) {
        return 'lastName';
      }
      if (
        ac === 'given-name' ||
        autoId.includes('firstname') ||
        hasAny(blob, ['first name', 'firstname', 'given name', 'forename'])
      ) {
        return 'firstName';
      }
      if (ac === 'name') {
        return 'fullName';
      }
    }
    if (
      nameCtx.canMatchFullName &&
      hasAny(blob, ['full name', 'fullname', 'nombre completo', 'nombre y apellidos', 'your name', 'tu nombre'])
    ) {
      return 'fullName';
    }
    if (
      nameCtx.canMatchFullName &&
      /\b(name|nombre)\b/.test(blob) &&
      !hasAny(blob, [
        'user', 'usuario', 'account', 'cuenta', 'file', 'archivo',
        'reference', 'referencia', 'contacto',
        'language', 'idioma', 'course', 'curso', 'titulacion', 'carrera', 'especialidad',
        'department', 'departamento', 'maiden', 'soltera'
      ])
    ) {
      return 'genericName';
    }

    // 6. Screening, Legal & EEO questions
    if (isNonBooleanWorkAuthPrompt(sem, field)) {
      return 'customCheck';
    }
    const hasWithoutSponsorshipNegation =
      /\b(?:without|sin|no\s+(?:requieres?|requerir|necesitas?|necesitar)|independent\s+of)(?:\s+[a-z0-9]+){0,8}\s+(?:sponsor\w*|visas?|visados?|immigr\w*|migratori\w*|inmigracion|extranjeria|patrocin\w*|esponsor\w*|work\s+permits?|permisos?\s+de\s+trabajo)\b/.test(sem) ||
      /\b(?:do\s+not|don\s*t|dont|not)(?:\s+[a-z0-9]+){0,2}\s+(?:need|require)(?:\s+[a-z0-9]+){0,4}\s+(?:sponsor\w*|visas?|visados?|immigr\w*|migratori\w*|patrocin\w*|work\s+permits?)\b/.test(sem);
    const hasWorkEligibilityConcept =
      /\b(?:authorized|authorised|eligible|permitted|entitled|right\s+to\s+work|legally|legal\s+right|able\s+to\s+work|allowed\s+to\s+work|can\s+you\s+work|work\s+in|work\s+at|begin\s+(?:the\s+)?employment|autorizad\w*|habilitad\w*|derecho\s+a\s+trabajar|trabajar\s+(?:en|legalmente))\b/.test(sem);

    if (hasWithoutSponsorshipNegation && hasWorkEligibilityConcept) {
      return 'authorizedToWork';
    }

    const hasExplicitSponsorship =
      /\b(?:sponsor\w*|patrocin\w*|esponsor\w*)\b/.test(sem) &&
      !/\b(?:event|corporate|academic|thesis|research|sports?)\s+sponsor\w*\b/.test(sem) &&
      !/\b(?:patrocin\w*|esponsor\w*)\s+(?:de\s+(?:un\s+|el\s+|los\s+|las\s+)?(?:evento|eventos|tesis|investigacion)|del\s+(?:evento|eventos|tesis|investigacion)|corporativ\w*|academic\w*|deportiv\w*)\b/.test(sem);
    const hasNeedOrSupportCue =
      /\b(?:need\w*|requir\w*|obtain\w*|seek\w*|request\w*|depend\w*|rely|relying|support\w*|assist\w*|aid|help|petition\w*|fil(?:e|ing)|transfer\w*|necesit\w*|requer\w*|precis\w*|solicit\w*|tramit\w*|gestion\w*|apoy\w*|asist\w*|ayud\w*)\b/.test(sem);
    const hasImmigrationOrPermitTarget =
      /\b(?:visas?|visados?|immigr\w*|migratori\w*|inmigracion|extranjeria|work\s+permits?|employment\s+permits?|residence\s+permits?|permisos?\s+de\s+trabajo|permisos?\s+de\s+residencia|h\s*1\s*b|blue\s+card|tarjeta\s+azul)\b/.test(sem);
    const hasWorkAuthNeed =
      /\b(?:need\w*|requir\w*|obtain\w*|support\w*|assist\w*|necesit\w*|requer\w*|tramit\w*|gestion\w*|apoy\w*)(?:\s+[a-z0-9]+){0,6}\s+(?:work\s+authori[sz]ation|employment\s+authori[sz]ation|autorizacion\s+(?:de|para)\s+trabaj\w*)\b/.test(sem);

    if (hasExplicitSponsorship || (hasNeedOrSupportCue && hasImmigrationOrPermitTarget) || hasWorkAuthNeed) {
      return 'requireSponsorship';
    }

    const hasWorkAuthorizationConcept =
      /\b(?:right\s+to\s+work|permission\s+to\s+work|work\s+authori[sz]ation|employment\s+authori[sz]ation|work\s+permit|autorizacion\s+(?:de|para)\s+trabajar|autorizacion\s+laboral|permiso\s+de\s+trabajo|derecho\s+a\s+trabajar)\b/.test(sem) ||
      (/\b(?:authorized|authorised|eligible|permitted|entitled|legally|autorizad\w*|habilitad\w*|legalmente)\b/.test(sem) &&
        /\b(?:to\s+work|for\s+work|for\s+employment|work\s+in|work\s+at|work\s+legally|legally\s+work|trabajar|empleo)\b/.test(sem)) ||
      (/\b(?:can\s+you|are\s+you\s+able\s+to|puedes)\b/.test(sem) && /\b(?:legally\s+work|work\s+legally|trabajar\s+legalmente)\b/.test(sem));

    if (hasWorkAuthorizationConcept) {
      return 'authorizedToWork';
    }
    if (
      hasAny(blob, [
        'non-compete', 'non compete', 'noncompete',
        'non-solicitation', 'non solicitation', 'nonsolicitation',
        'restrictive covenant', 'restrictive agreement',
        'limit your ability to perform', 'prevent you from performing', 'prohibit you from working',
        'pacto de no competencia', 'acuerdo de no competencia', 'clausula de no competencia',
        'pacto de permanencia', 'exclusividad laboral', 'limitaciones contractuales'
      ]) ||
      (blob.includes('confidentiality') &&
        hasAny(blob, [
          'other agreement', 'limit your ability', 'bound by', 'subject to',
          'former employer', 'previous employer', 'prior employer', 'do you have any'
        ]))
    ) {
      return 'nonCompeteAgreement';
    }
    if (
      tag !== 'textarea' &&
      !nameCtx.isPronunciationPrompt &&
      (
        hasAny(blob, [
          /\bpronouns?\b/, /\bpronombres?\b/,
          'he him', 'she her', 'they them'
        ]) ||
        blob.includes('pronoun')
      )
    ) {
      return 'pronouns';
    }
    const isLgbtqOrSexualOrientation =
      /\b(?:lgbtq?\w*|lgtbi?\w*|queer|bisexual|lesbian|gay|asexual|pansexual|sexual\s+orientation|orientacion\s+sexual|sexuality|sexualidad|same[\s-]sex)\b/.test(sem);
    const hasTransgenderCue = /\b(?:transgender|transgenero|cisgender|cisgenero)\b/.test(sem);
    const hasStandardGenderChoiceOptions = getNormalizedOptions(field).some((o) =>
      /\b(?:male|female|man|woman|men|women|hombre|mujer|masculino|femenino|non[\s-]?binary|no\s+binario)\b/.test(o.text || o.value)
    );
    if (
      tag !== 'textarea' &&
      !isLgbtqOrSexualOrientation &&
      (!hasTransgenderCue || hasStandardGenderChoiceOptions) &&
      hasAny(blob, [/\bgender\b/, /\bgenero\b/, /\bsex\b/, /\bsexo\b/, 'gender identity', 'identidad de genero'])
    ) {
      return 'gender';
    }
    if (
      tag !== 'textarea' &&
      hasAny(blob, [/\bveterans?\b/, /\bveteran[oa]s?\b/, 'military service', 'servicio militar', 'protected veteran'])
    ) {
      return 'veteranStatus';
    }
    if (
      tag !== 'textarea' &&
      hasAny(blob, ['disability', 'disabled', 'discapacidad', 'minusvalia', 'diversidad funcional'])
    ) {
      return 'disabilityStatus';
    }
    if (
      tag !== 'textarea' &&
      hasAny(blob, [/\brace\b/, /\braza\b/, /\bethnic(?:ity)?\b/, 'hispanic', 'latino', 'etnia', 'origen etnico', 'grupo etnico'])
    ) {
      return 'ethnicity';
    }
    if (hasAny(blob, ['driving license', 'driver license', 'drivers license', 'carnet de conducir', 'permiso de conducir'])) {
      return 'drivingLicense';
    }
    if (
      hasAny(blob, [
        'relocate', 'relocation', 'open to relocating', 'willingness to relocate',
        'reubicacion', 'reubicar', 'dispuesto a reubicarte', 'cambiar de residencia',
        'disponibilidad para cambiar de residencia', 'traslado'
      ])
    ) {
      return 'willingToRelocate';
    }
    if (
      hasAny(blob, [
        'work mode', 'work model', 'work arrangement', 'remote', 'hybrid', 'on-site', 'onsite',
        'modalidad', 'modelo de trabajo', 'teletrabajo', 'presencial'
      ]) && (tag === 'select' || field.isCustomSelect || type === 'radio')
    ) {
      return 'workMode';
    }
    if (
      hasAny(blob, [
        'notice period', 'preaviso', 'plazo de preaviso', 'availability', 'disponibilidad',
        'start date', 'earliest start date', 'available start date', 'when are you available',
        'how soon can you start', 'fecha de incorporacion', 'cuando podrias incorporarte',
        'disponibilidad de incorporacion', 'disponibilidad para empezar', 'when can you start'
      ])
    ) {
      return 'noticePeriod';
    }
    if (
      hasAny(blob, [
        'salary', 'compensation', 'salario', 'expectativa salarial', 'banda salarial',
        'rango salarial', 'pretension salarial', 'salario deseado', 'salario bruto',
        'remuneracion', 'desired pay', 'expected pay', 'pay expectation', 'retribucion', 'sueldo'
      ])
    ) {
      return 'salaryExpectation';
    }
    if (
      hasAny(blob, [
        'how did you hear', 'how you heard', 'where did you hear', 'where you heard',
        'how did you learn', 'how you learned',
        'how did you find out', 'how you found out', 'where did you find', 'where you found',
        'how did you discover', 'how you discovered',
        'how did you come across', 'how you came across',
        'where did you see this', 'where you saw this',
        'what led you to apply', 'what brought you to', 'referral source', 'application source', 'source of application',
        'como nos conociste', 'como nos has conocido', 'como conociste',
        'como encontraste', 'como has encontrado',
        'donde viste esta oferta', 'donde viste la oferta', 'donde has visto', 'donde nos encontraste',
        'como te enteraste', 'como te has enterado', 'como supiste de',
        'por que medio', 'a traves de que medio',
        'fuente de la candidatura', 'fuente de referencia', 'origen de la candidatura'
      ]) ||
      /\b(?:how|where)\s+(?:did\s+you|have\s+you|you)\s+(?:(?:first|originally|initially|ever)\s+)?(?:hear|heard|learn|learned|find\s+out|found\s+out|find|found|discover|discovered|come\s+across|came\s+across|see|saw)\b/.test(blob) ||
      /\b(?:como|donde)\s+(?:te\s+|nos\s+)?(?:has\s+)?(?:enteraste|enterado|conociste|conocido|encontraste|encontrado|viste|visto|supiste|oiste|escuchaste)(?:\s+(?:por\s+primera\s+vez|inicialmente|originalmente))?\b/.test(blob) ||
      /\b(?:como|donde)\s+(?:por\s+primera\s+vez|inicialmente|originalmente)\s+(?:te\s+|nos\s+)?(?:enteraste|conociste|encontraste|viste|supiste|oiste|escuchaste)\b/.test(blob)
    ) {
      return 'referralSource';
    }
    if (isWorkedBeforeQuestion(sem, tag)) {
      return 'workedBefore';
    }
    if (
      hasAny(blob, [
        'at least 18', '18 years', '18 years of age', '18 or older', 'over 18',
        'legal age', 'legal working age', 'of legal age', 'minimum age',
        'mayor de 18', 'mayor de edad', 'edad minima'
      ])
    ) {
      return 'over18';
    }

    // 7. Career, Education & Languages
    const normLabel = normalizeText(field.label || '');
    const normGroup = normalizeText(field.groupLabel || '');
    const hasLangGroup = hasAny(normGroup, ['language', 'languages', 'idioma', 'idiomas']);
    const hasProfOptions = hasLanguageProficiencyOptions(field);
    const hasLangNameOptions = hasLanguageNameOptions(field);
    const isTextarea = tag === 'textarea';
    const isTechLanguage = hasAny(blob, [
      'programming', 'programacion', 'coding', 'software', 'scripting',
      'computer language', 'tech stack', 'framework', 'sign language', 'body language'
    ]);
    const isStrictIdentityOrLegal = hasAny(blob, [
      'nationality', 'nacionalidad', 'citizenship', 'ciudadania', 'citizen', 'ciudadano',
      'passport', 'pasaporte'
    ]);
    const isNationalityOrLegal =
      isStrictIdentityOrLegal ||
      hasAny(blob, [
        'country', 'pais', 'work permit', 'permiso de trabajo',
        'authorized to work', 'visa', 'visado', 'residence', 'residencia'
      ]);
    const isLanguageEssayPrompt =
      isTextarea &&
      hasAny(blob, ['explain', 'why', 'describe your experience', 'teach', 'teaching', 'translate', 'translation']);
    const languageLevelQualifiers = [
      'level', 'nivel', 'proficiency', 'fluency', 'fluidez', 'cefr', 'mcer',
      'overall', 'reading', 'writing', 'speaking', 'listening', 'comprehension',
      'lectura', 'escritura', 'oral', 'escrito', 'spoken', 'written',
      'comprension', 'auditiva', 'lectora', 'habla', 'escrita', 'general', 'global',
      'idioma', 'language', 'skill', 'competencia', 'fluent', 'fluido',
      'dominio', 'conocimiento', 'conocimientos', 'knowledge', 'command',
      'ability', 'capability', 'competency', 'rate', 'rating', 'grado',
      'conversational', 'business', 'basic', 'basico', 'intermediate', 'intermedio',
      'advanced', 'avanzado', 'b1', 'b2', 'c1', 'c2'
    ];

    if (!isTechLanguage && !isStrictIdentityOrLegal) {
      if (
        hasAny(blob, [
          'native english speaker', 'hablante nativo de ingles',
          'is english your native', 'is english your first language', 'is english your mother tongue',
          'es el ingles tu lengua materna', 'es el ingles tu idioma nativo'
        ])
      ) {
        return 'nativeEnglishCheck';
      }
      if (
        hasAny(blob, [
          'native language', 'mother tongue', 'first language', 'primary language',
          'idioma nativo', 'lengua materna', 'idioma materno', 'primer idioma'
        ])
      ) {
        return 'nativeLanguage';
      }
      const hasExplicitEnglishLevelCue = hasAny(blob, [
        'english level', 'english proficiency', 'nivel de ingles', 'nivel actual de ingles',
        'english fluency', 'english language', 'idioma ingles', 'ingles nivel', 'nivel ingles',
        'english skills', 'level of english', 'proficiency in english',
        'fluent in english', 'speak english', 'hablas ingles',
        'dominio de ingles', 'dominio del ingles', 'conocimiento de ingles', 'conocimientos de ingles',
        'competencia en ingles', 'command of english', 'english command', 'english competence'
      ]);
      const hasEnglishToken = hasAny(blob, [/\benglish\b/, /\bingles\b/]);
      if (
        !isLanguageEssayPrompt &&
        (
          hasExplicitEnglishLevelCue ||
          (!isNationalityOrLegal &&
            (
              /^(english|ingles)(\s*\*)?$/.test(normLabel) ||
              (hasLangGroup && hasEnglishToken) ||
              (hasEnglishToken && (hasProfOptions || (!isTextarea && hasAny(blob, languageLevelQualifiers))))
            ))
        )
      ) {
        return 'englishLevel';
      }
      const hasExplicitSpanishLevelCue = hasAny(blob, [
        'spanish level', 'spanish proficiency', 'nivel de espanol', 'nivel de castellano',
        'nivel actual de espanol', 'spanish fluency', 'spanish language', 'idioma espanol',
        'espanol nivel', 'nivel espanol', 'spanish skills', 'level of spanish', 'proficiency in spanish',
        'fluent in spanish', 'speak spanish', 'hablas espanol',
        'dominio de espanol', 'dominio del espanol', 'conocimiento de espanol', 'conocimientos de espanol',
        'competencia en espanol', 'command of spanish', 'spanish command'
      ]);
      const hasSpanishToken = hasAny(blob, [/\bspanish\b/, /\bespanol\b/, /\bcastellano\b/]);
      if (
        !isLanguageEssayPrompt &&
        (
          hasExplicitSpanishLevelCue ||
          (!isNationalityOrLegal &&
            (
              /^(spanish|espanol|castellano)(\s*\*)?$/.test(normLabel) ||
              (hasLangGroup && hasSpanishToken) ||
              (hasSpanishToken && (hasProfOptions || (!isTextarea && hasAny(blob, languageLevelQualifiers))))
            ))
        )
      ) {
        return 'spanishLevel';
      }
      if (hasAny(blob, [
        'fluent in this language', 'i am fluent in this language',
        'fluido en este idioma', 'domino este idioma', 'hablo este idioma con fluidez',
        'nivel fluido en este idioma'
      ])) {
        return 'languageFluentCheck';
      }
      if (
        tag !== 'textarea' &&
        !hasAny(blob, [
          'technical', 'software', 'coding', 'programming', 'education', 'estudios',
          'degree', 'titulacion', 'experience', 'experiencia',
          'languages spoken', 'spoken languages', 'idiomas hablados', 'language skill', 'language skills'
        ]) &&
        (
          hasAny(blob, [
            'language proficiency', 'language level', 'language fluency',
            'nivel de idioma', 'nivel del idioma',
            'cefr level', 'nivel mcer'
          ]) ||
          ((hasLangGroup || hasAny(blob, [/\blanguage\b/, /\blanguages\b/, /\bidioma\b/, /\bidiomas\b/])) &&
            (
              (hasProfOptions && !hasLangNameOptions) ||
              hasAny(blob, [
                /\bproficiency\b/, /\bfluency\b/, /\bfluidez\b/,
                /\blevel\b/, /\bnivel\b/, /\boverall\b/, /\breading\b/, /\bwriting\b/, /\bspeaking\b/,
                /\blistening\b/, /\bcomprehension\b/, /\blectura\b/, /\bescritura\b/, /\boral\b/,
                /\bhablado\b/, /\bescrito\b/, /\bspoken\b/, /\bwritten\b/
              ])
            ))
        )
      ) {
        return 'languageProficiency';
      }
      if (
        !hasAny(blob, [
          'application language', 'preferred language', 'preferred language for',
          'communication language', 'correspondence language', 'interview language',
          'ui language', 'email language', 'website language',
          'idioma de comunicacion', 'idioma de correspondencia', 'idioma preferido'
        ]) &&
        hasAny(blob, [
          'language skill', 'language skills', 'languages spoken', 'spoken languages',
          'known languages', 'foreign languages', 'what languages', 'which languages',
          'habilidades linguisticas', 'conocimiento de idiomas', 'que idiomas', 'cuales idiomas',
          /\bidiomas\b/, /\bidioma\b/, /\blanguages\b/, /\blanguage\b/
        ])
      ) {
        return 'languages';
      }
    }
    if (
      hasAny(blob, [
        'current company', 'current employer', 'current or previous employer',
        'current or former employer', 'current or former company',
        'current previous employer', 'current or previous company', 'current previous company',
        'present or most recent employer', 'current or most recent employer',
        'current or most recent company', 'current organization', 'where do you currently work',
        'employer name', 'company name', 'most recent company', 'most recent employer',
        'empresa actual', 'empresa actual o anterior', 'ultima empresa',
        'empleador actual', 'empleador actual o anterior'
      ])
    ) {
      return 'currentCompany';
    }
    if (
      hasAny(blob, [
        'current title', 'current role', 'job title', 'headline',
        'current or previous title', 'current previous title',
        'current or previous role', 'current previous role',
        'current or previous position', 'current previous position',
        'most recent title', 'most recent role', 'most recent position',
        'current position', 'present title', 'puesto actual', 'puesto actual o anterior',
        'cargo actual', 'cargo actual o anterior', 'posicion actual', 'rol actual'
      ])
    ) {
      return 'currentTitle';
    }
    if (
      hasAny(blob, [
        'years of experience', 'years experience', 'total experience',
        'how many years of experience', 'relevant experience', 'work experience years',
        'total years of professional experience', 'anos de experiencia',
        'experiencia laboral', 'experiencia profesional'
      ])
    ) {
      return 'yearsOfExperience';
    }
    const isExpectedEducationCue = hasAny(blob, [
      'or expect', 'expect to complete', 'expect to earn', 'expect to obtain', 'expect to graduate',
      'expected to graduate', 'when will you graduate', 'esperas graduarte',
      'esperas completar', 'espera completar', 'esperas finalizar',
      'expected', 'anticipated', 'estimated', 'projected',
      'completed or in progress', 'or in progress', 'in progress',
      'currently pursuing', 'or pursuing', 'pursuing', 'working towards',
      'en curso', 'por completar', 'cursando',
      'previsto', 'prevista', 'esperado', 'esperada', 'estimado', 'estimada'
    ]);
    if (
      hasAny(blob, [
        'graduation year', 'year of graduation', 'expected graduation',
        'anticipated graduation', 'estimated graduation',
        'expect to graduate', 'expected to graduate', 'when will you graduate',
        'year of completion', 'expected completion',
        'ano de graduacion', 'ano de finalizacion', 'fecha de graduacion',
        'ano previsto de graduacion', 'ano esperado de graduacion', 'cuando esperas graduarte'
      ]) ||
      (hasAny(normGroup, ['education', 'educacion', 'formacion']) &&
        hasAny(blob, ['end year', 'end date year', 'ano fin']))
    ) {
      return isExpectedEducationCue ? 'expectedGraduationYear' : 'graduationYear';
    }
    if (/\bgpa\b/.test(blob) || hasAny(blob, ['nota media', 'grade point'])) {
      return 'gpa';
    }
    const isDegreeLabelCue = hasAny(blob, [
      'highest degree', 'highest level of education', 'level of education',
      'highest education', 'education level', 'degree level', 'degree type',
      'academic degree', 'education degree', 'highest qualification',
      'highest level of schooling', 'highest academic qualification',
      'expected degree', 'expected highest degree', 'degree expected',
      'degree in progress', 'degree you expect', 'degree you are pursuing',
      'nivel de estudios', 'nivel educativo', 'estudios maximos', 'maximo nivel de estudios',
      'titulacion', 'titulacion esperada', 'titulo esperado', 'titulo universitario', 'grado academico'
    ]);
    if (
      isDegreeLabelCue ||
      (/^(degree|titulo|grado|estudios)(\s*\*)?$/.test(normLabel) &&
        !hasAny(blob, ['do you have', 'have you completed', 'tienes'])) ||
      (isExpectedEducationCue &&
        hasAny(blob, [/\bdegree\b/, /\btitulacion\b/, /\btitulo\b/, /\bestudios\b/]) &&
        !hasAny(blob, [
          'do you have', 'have you completed', 'tienes',
          'field of study', 'area of study', 'major', 'university', 'school', 'college'
        ]))
    ) {
      return isExpectedEducationCue ? 'expectedHighestDegree' : 'highestDegree';
    }
    if (
      hasAny(blob, ['university', 'school', 'college', 'institution', 'alma mater', 'universidad', 'centro de estudios']) &&
      !hasAny(blob, ['start date', 'end date', 'fecha de inicio', 'fecha de fin'])
    ) {
      return isExpectedEducationCue ? 'expectedUniversity' : 'university';
    }
    if (
      hasAny(blob, [
        'field of study', 'area of study', 'study field', 'major', 'academic major',
        'discipline', 'degree subject', 'course of study',
        'especialidad', 'area de estudio', 'rama de estudios', 'carrera universitaria'
      ])
    ) {
      return isExpectedEducationCue ? 'expectedFieldOfStudy' : 'fieldOfStudy';
    }

    // 8. Location / Residence fields (all granularities)
    const geoCtx = analyzeGeoIdentityContext(field, blob, sem);

    if (hasAny(blob, ['nationality', 'citizenship', 'nacionalidad', 'ciudadania'])) {
      return geoCtx.shouldLeaveForReview ? 'customCheck' : 'nationality';
    }
    if (
      ac === 'postal-code' ||
      autoId.includes('postalcode') ||
      hasAny(blob, ['postal code', 'zip code', 'zipcode', /\bzip\b/, 'codigo postal', /\bcp\b/])
    ) {
      return geoCtx.isConditional || geoCtx.isBooleanQuestion ? 'customCheck' : 'postalCode';
    }
    if (
      autoId.includes('streettype') ||
      autoId.includes('tipovia') ||
      hasAny(blob, [
        'tipo de via', 'tipo de la via', 'tipo via', 'tipo-via', 'tipovia',
        'tipo de via publica', 'clase de via', 'clase de la via', 'clase via',
        'clase de via publica', 'tipologia de via', 'tipologia de la via',
        'categoria de via', 'categoria de la via',
        'sigla de via', 'sigla via', 'siglas de via', 'siglas via',
        'tipo de calle', 'tipo de la calle', 'tipo calle', 'tipo-calle', 'tipocalle',
        'clase de calle', 'prefijo de via', 'prefijo de calle',
        'street type', 'street-type', 'streettype', 'type of street', 'street type prefix',
        'road type', 'road-type', 'roadtype', 'type of road',
        'way type', 'way-type', 'waytype', 'type of way',
        'thoroughfare type', 'type of thoroughfare',
        'via type', 'type of via',
        'street prefix', 'street suffix', 'street designator', 'road designator',
        'street abbreviation'
      ])
    ) {
      return geoCtx.isConditional || geoCtx.isBooleanQuestion ? 'customCheck' : 'streetType';
    }
    if (
      ac === 'address-line2' ||
      autoId.includes('addressline2') ||
      hasAny(blob, ['address line 2', 'apartment', 'suite', 'piso', 'puerta', 'escalera'])
    ) {
      return geoCtx.isConditional || geoCtx.isBooleanQuestion ? 'customCheck' : 'addressLine2';
    }
    if (
      ac === 'street-address' ||
      ac === 'address-line1' ||
      autoId.includes('addressline1') ||
      hasAny(blob, [
        'street address', 'address line', 'calle',
        'nombre de via', 'nombre de la via', 'nombre via', 'nombre-via', 'nombrevia',
        'nombre de calle', 'nombre de la calle', 'nombre calle',
        'denominacion de la via', 'denominacion via', 'via publica',
        'street name', 'street-name', 'streetname',
        'road name', 'road-name', 'roadname',
        'avenue name', 'thoroughfare name',
        'name of street', 'name of the street', 'name of road', 'name of the road'
      ])
    ) {
      return geoCtx.isConditional || geoCtx.isBooleanQuestion ? 'customCheck' : 'address';
    }
    if (tag !== 'textarea') {
      if (isTargetJobLocationPrompt(sem)) {
        return 'customCheck';
      }
      if (geoCtx.shouldLeaveForReview) {
        return 'customCheck';
      }
      if (geoCtx.isCompoundCityAndCountry) {
        return 'location';
      }
      if (hasAny(blob, ['comunidad autonoma', 'autonomous community', 'autonomous region'])) {
        return 'autonomousCommunity';
      }
      if (hasAny(blob, ['city state', 'city and state', 'ciudad y provincia', 'city province'])) {
        return 'cityState';
      }
      if (
        ac === 'country' ||
        ac === 'country-name' ||
        autoId.includes('country') ||
        hasAny(blob, ['country of residence', /\bcountry\b/, 'pais de residencia', /\bpais\b/])
      ) {
        return 'country';
      }
      if (hasAny(blob, ['provincia', 'province', 'county'])) {
        return 'province';
      }
      if (
        (ac === 'address-level1' ||
          autoId.includes('addresssection_countryregion') ||
          hasAny(blob, [/\bstate\b/, /\bregion\b/, /\bterritory\b/])) &&
        !hasAny(blob, ['statement', 'united states', 'state why', 'state your'])
      ) {
        return 'state';
      }
      if (
        ac === 'address-level2' ||
        autoId.includes('city') ||
        hasAny(blob, [/\bcity\b/, /\bciudad\b/, /\blocalidad\b/, /\bpoblacion\b/, /\bmunicipio\b/, /\btown\b/])
      ) {
        return 'city';
      }
      if (
        hasAny(blob, ['direccion', 'domicilio']) &&
        !hasAny(blob, [
          /\bnumero\b/, /\bportal\b/, /\bbloque\b/,
          'house number', 'street number', 'building number', 'door number'
        ])
      ) {
        return 'address';
      }
      if (
        hasAny(blob, [
          'current location', 'currently located', /\bwhere\s+are\s+you\s+(?:currently\s+|presently\s+)?located\b/,
          /\blocation\b/, /\bubicacion\b/, 'ubicacion actual', 'donde resides', 'donde te encuentras',
          'donde estas ubicado', 'where are you based', 'where are you located', 'lugar de residencia', /\bresidence\b/
        ])
      ) {
        return 'location';
      }
    } else if (hasAny(blob, ['direccion', 'domicilio']) && !geoCtx.isConditional && !geoCtx.isBooleanQuestion) {
      return 'address';
    }

    // 9. Custom user rules
    return 'customCheck';
  }

  const LANGUAGE_SUBFIELD_DISQUALIFIERS = [
    'programming', 'programacion', 'coding', 'software', 'technical', 'tecnico',
    'sample', 'muestra', 'test', 'exam', 'examen', 'score', 'puntuacion',
    'certificate', 'certificado', 'certification', 'certificacion',
    'ielts', 'toefl', 'toeic', 'cambridge', 'dele',
    'years', 'anos', 'experience', 'experiencia',
    'rating', 'valoracion', 'satisfaction', 'satisfaccion',
    'gpa', 'grade', 'nota', 'salary', 'compensation',
    'education', 'estudios', 'degree', 'titulacion',
    'public speaking', 'creative writing', 'technical writing',
    'reading list', 'meter reading',
    'comments', 'comentarios', 'notes', 'notas', 'description', 'descripcion', 'details', 'detalles'
  ];

  function cleanLanguagePrompt(raw) {
    const norm = normalizeText(raw);
    if (!norm) return '';
    return norm
      .replace(/\b(select one|select an option|select|choose one|choose an option|choose|selecciona una opcion|selecciona|elige una opcion|elige|please select)\b/g, ' ')
      .replace(/\b(required|obligatorio|optional|opcional)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getLanguageSubfieldRole(field) {
    if (!field) return null;
    const type = (field.type || '').toLowerCase();
    const tag = (field.tagName || '').toLowerCase();
    if (tag === 'textarea') return null;
    if (
      !field.isCustomSelect &&
      ['password', 'hidden', 'file', 'reset', 'image', 'email', 'tel', 'url', 'date', 'month', 'week', 'time', 'number', 'submit', 'button', 'search'].includes(type)
    ) {
      return null;
    }

    const blob = buildSearchBlob(field);
    if (hasAny(blob, LANGUAGE_SUBFIELD_DISQUALIFIERS)) {
      return null;
    }

    if (type === 'checkbox') {
      return hasAny(blob, [
        'fluent in this language', 'i am fluent in this language',
        'fluido en este idioma', 'domino este idioma', 'hablo este idioma con fluidez',
        'nivel fluido en este idioma'
      ])
        ? 'fluent'
        : null;
    }

    const candidates = [
      cleanLanguagePrompt(field.label),
      cleanLanguagePrompt(field.ariaLabel),
      cleanLanguagePrompt(field.title),
      cleanLanguagePrompt(field.placeholder),
      cleanLanguagePrompt(field.dataAutomationId)
    ].filter(Boolean);

    for (const prompt of candidates) {
      if (
        hasAny(prompt, [
          'fluent in this language', 'i am fluent in this language',
          'fluido en este idioma', 'domino este idioma', 'hablo este idioma con fluidez'
        ])
      ) {
        return 'fluent';
      }
      if (/^(listening\s+comprehension|oral\s+comprehension|comprehension(\s+(proficiency|level|fluency))?|listening(\s+(proficiency|level|fluency|skills?))?|comprension(\s+(auditiva|oral))?|nivel\s+de\s+comprension|escucha)$/.test(prompt)) {
        return 'comprehension';
      }
      if (/^(overall(\s+(proficiency|level|fluency))?|general|nivel\s+general|global|nivel\s+global)$/.test(prompt)) {
        return 'overall';
      }
      if (/^(reading(\s+(comprehension|proficiency|level|fluency|skills?))?|lectura|comprension\s+lectora|nivel\s+de\s+lectura)$/.test(prompt)) {
        return 'reading';
      }
      if (/^(speaking(\s+(proficiency|level|fluency|skills?))?|spoken(\s+(proficiency|level|fluency))?|oral(\s+(proficiency|level|fluency))?|expresion\s+oral|habla|nivel\s+(oral|hablado))$/.test(prompt)) {
        return 'speaking';
      }
      if (/^(writing(\s+(proficiency|level|fluency|skills?))?|written(\s+(proficiency|level|fluency))?|escritura|expresion\s+escrita|nivel\s+(escrito|de\s+escritura))$/.test(prompt)) {
        return 'writing';
      }
      if (/^(language\s+(proficiency|level|fluency)|proficiency(\s+level)?|fluency(\s+level)?|cefr(\s+level)?|nivel\s+(de\s+idioma|del\s+idioma|mcer)|level|nivel)$/.test(prompt)) {
        return 'generic';
      }
    }

    return null;
  }

  function isLanguageSubfieldCandidate(field) {
    return getLanguageSubfieldRole(field) !== null;
  }

  function detectExplicitLanguageName(text, allowAnyOtherValue) {
    const norm = normalizeText(text);
    if (!norm) return null;
    if (
      /^(select(\s+one|\s+an?\s+option)?|choose(\s+one|\s+an?\s+option)?|selecciona|elige|please\s+select|--+|\.\.\.)$/.test(norm)
    ) {
      return null;
    }
    if (
      !allowAnyOtherValue &&
      hasAny(norm, [
        'teaching', 'translation', 'translate', 'essay', 'test', 'exam',
        'certification', 'certificate', 'nationality', 'citizenship', 'passport', 'country', 'pais'
      ])
    ) {
      return null;
    }
    if (/^(languages?|idiomas?)(\s+\d+)?$/.test(norm)) {
      return null;
    }
    const isSpanish = /\b(spanish|espanol|castellano|castilian)\b/.test(norm) || norm === 'es';
    const isEnglish = /\b(english|ingles)\b/.test(norm) || norm === 'en';
    if (isSpanish && isEnglish) return null;
    if (isSpanish) return 'spanish';
    if (isEnglish) return 'english';
    if (
      allowAnyOtherValue ||
      /\b(french|frances|german|aleman|italian|italiano|portuguese|portugues|catalan|valencian|basque|euskera|galician|gallego|chinese|mandarin|japanese|japones|korean|coreano|arabic|arabe|russian|ruso|dutch|holandes|polish|polaco|swedish|sueco|hindi|turkish|turco)\b/.test(norm)
    ) {
      return 'other';
    }
    return null;
  }

  function isProfileLanguageFluent(profile, langKey) {
    if (!profile || !profile.career) return false;
    const rawLevel = langKey === 'spanish'
      ? (profile.career.spanishLevel || '')
      : (profile.career.englishLevel || '');
    const norm = normalizeText(rawLevel);
    if (!norm) return false;
    if (/\b(a1|a2|b1|b2|basic|basico|basica|elementary|beginner|principiante|lower intermediate|pre intermediate|upper intermediate|intermedio|none|ninguno)\b/.test(norm)) {
      return false;
    }
    return true;
  }

  function getFieldSectionToken(field) {
    if (!field) return '';
    return field.sectionKey || normalizeText(field.sectionHeader || '');
  }

  function resolveFormClassifications(fields, profile) {
    const expList = Array.isArray(profile && profile.experience) ? profile.experience : [];
    const eduList = Array.isArray(profile && profile.education) ? profile.education : [];

    const raw = fields.map((f) => {
      const repCtx = detectRepeatableContext(f);
      if (repCtx) {
        if (repCtx.group === 'experience' && expList[repCtx.index]) {
          const repKind = classifyRepeatableField(f, repCtx);
          if (repKind) return repKind;
        }
        if (repCtx.group === 'education' && eduList[repCtx.index]) {
          const repKind = classifyRepeatableField(f, repCtx);
          if (repKind) return repKind;
        }
      }
      return classifyFieldRaw(f);
    });

    const hasLastName = raw.includes('lastName');
    const hasFirstSurname = raw.includes('firstSurname');
    const hasSecondSurname = raw.includes('secondSurname');
    const hasFirstName = raw.includes('firstName');
    const hasFullName = raw.includes('fullName');
    const hasNonLegalFullName = raw.some(
      (kind, idx) => kind === 'fullName' && !/\blegal\b/.test(toSemanticText(buildSearchBlob(fields[idx] || {})))
    );
    const hasPortfolio = raw.includes('portfolio') || raw.includes('portfolioOrGithub');
    const alignExpectedEducation =
      raw.includes('expectedHighestDegree') && !raw.includes('highestDegree');

    const resolved = raw.map((kind, idx) => {
      if (alignExpectedEducation) {
        if (kind === 'graduationYear') return 'expectedGraduationYear';
        if (kind === 'university') return 'expectedUniversity';
        if (kind === 'fieldOfStudy') return 'expectedFieldOfStudy';
      }
      if (kind === 'otherWebsite') {
        return hasPortfolio ? 'customCheck' : 'portfolio';
      }
      if (kind === 'genericName') {
        if (hasFirstName || hasFullName) {
          return 'customCheck';
        }
        if (hasLastName || hasFirstSurname || hasSecondSurname) {
          return 'firstName';
        }
        return 'fullName';
      }
      if (kind === 'fullName') {
        if (
          (hasFirstName || hasNonLegalFullName) &&
          /\blegal\b/.test(toSemanticText(buildSearchBlob(fields[idx] || {})))
        ) {
          return 'customCheck';
        }
        if (hasLastName && !hasFirstName) {
          return 'firstName';
        }
      }
      if (kind === 'lastName' && hasSecondSurname && !hasFirstSurname) {
        return 'firstSurname';
      }
      return kind;
    });

    const isLanguageSubfieldAt = (idx) =>
      raw[idx] === 'languageProficiency' ||
      raw[idx] === 'languageFluentCheck' ||
      getLanguageSubfieldRole(fields[idx]) !== null;

    const isPairedLanguageSlot = (idx) => {
      const kind = resolved[idx];
      if (kind !== 'languages' && kind !== 'nativeLanguage') return false;
      const f = fields[idx] || {};
      const tag = (f.tagName || '').toLowerCase();
      if (f.multiple || f.isCheckboxGroup || tag === 'textarea') return false;

      const slotSection = getFieldSectionToken(f);
      const slotGroup = normalizeText(f.groupLabel || '');
      for (let j = idx + 1; j < resolved.length; j++) {
        if (resolved[j] === 'languages' || resolved[j] === 'nativeLanguage') break;
        const jField = fields[j] || {};
        const jSection = getFieldSectionToken(jField);
        if (slotSection && jSection && jSection !== slotSection) break;
        const jGroup = normalizeText(jField.groupLabel || '');
        if (slotGroup && jGroup && jGroup !== slotGroup) break;
        if (isLanguageSubfieldAt(j)) return true;
        break;
      }
      return false;
    };

    // Pre-register paired Language slots that already have a selected language (e.g. English/Spanish)
    // so empty slots in the same form do not pick a duplicate language.
    const usedSlotLanguages = new Set();
    for (let i = 0; i < resolved.length; i++) {
      if (!isPairedLanguageSlot(i)) continue;
      if (resolved[i] === 'nativeLanguage') {
        usedSlotLanguages.add('spanish');
        continue;
      }
      const existingLang = detectExplicitLanguageName(fields[i] && fields[i].currentValue, true);
      if (existingLang === 'spanish' || existingLang === 'english') {
        usedSlotLanguages.add(existingLang);
      }
    }

    // Pair Language rows with their immediately following subfields (I am fluent / Comprehension / Overall / Reading / Speaking / Writing)
    // and strictly reset when leaving the language block so unrelated form fields are never touched.
    let activeLanguage = null;
    let activeSectionToken = '';
    let activeGroupLabel = '';
    let seenSubRoles = new Set();

    const resetActiveBlock = () => {
      activeLanguage = null;
      activeSectionToken = '';
      activeGroupLabel = '';
      seenSubRoles = new Set();
    };

    for (let i = 0; i < resolved.length; i++) {
      const kind = resolved[i];
      const f = fields[i] || {};
      const fSection = getFieldSectionToken(f);
      const fGroup = normalizeText(f.groupLabel || '');

      if (isPairedLanguageSlot(i)) {
        const canUseSpanish = Boolean(profile && profile.career && profile.career.spanishLevel);
        const canUseEnglish = Boolean(profile && profile.career && profile.career.englishLevel);
        let slotLang = null;
        if (kind === 'nativeLanguage') {
          slotLang = canUseSpanish ? 'spanish' : 'other';
          if (slotLang === 'spanish') {
            usedSlotLanguages.add('spanish');
          } else {
            resolved[i] = null;
          }
        } else {
          const existingLang = detectExplicitLanguageName(f.currentValue, true);
          if (existingLang) {
            slotLang = existingLang;
            if (slotLang === 'spanish' || slotLang === 'english') {
              usedSlotLanguages.add(slotLang);
            }
          } else if (canUseSpanish && !usedSlotLanguages.has('spanish')) {
            slotLang = 'spanish';
            usedSlotLanguages.add('spanish');
          } else if (canUseEnglish && !usedSlotLanguages.has('english')) {
            slotLang = 'english';
            usedSlotLanguages.add('english');
          } else {
            slotLang = 'other';
          }

          if (slotLang === 'spanish' && canUseSpanish) {
            resolved[i] = 'languageSlotSpanish';
          } else if (slotLang === 'english' && canUseEnglish) {
            resolved[i] = 'languageSlotEnglish';
          } else {
            resolved[i] = null;
          }
        }

        activeLanguage = slotLang;
        activeSectionToken = fSection;
        activeGroupLabel = fGroup;
        seenSubRoles = new Set();
        continue;
      }

      if (activeLanguage !== null) {
        if ((activeSectionToken && fSection && fSection !== activeSectionToken) ||
            (activeGroupLabel && fGroup && fGroup !== activeGroupLabel)) {
          resetActiveBlock();
        }
      }

      const subRole = getLanguageSubfieldRole(f);
      if (kind === 'languageFluentCheck' || subRole === 'fluent') {
        if (activeLanguage !== null && !seenSubRoles.has('fluent')) {
          seenSubRoles.add('fluent');
          if ((activeLanguage === 'spanish' || activeLanguage === 'english') && isProfileLanguageFluent(profile, activeLanguage)) {
            resolved[i] = 'languageFluentYes';
          } else {
            resolved[i] = null;
          }
        } else {
          const explicitHeaderLang = detectExplicitLanguageName(f.sectionHeader || f.groupLabel, false);
          if ((explicitHeaderLang === 'spanish' || explicitHeaderLang === 'english') && isProfileLanguageFluent(profile, explicitHeaderLang)) {
            resolved[i] = 'languageFluentYes';
          } else {
            resolved[i] = null;
            resetActiveBlock();
          }
        }
        continue;
      }

      if (kind === 'languageProficiency' || subRole !== null) {
        const roleKey = subRole || 'generic';
        if (activeLanguage !== null) {
          if (roleKey !== 'generic' && seenSubRoles.has(roleKey)) {
            resetActiveBlock();
            resolved[i] = 'customCheck';
          } else {
            seenSubRoles.add(roleKey);
            if (activeLanguage === 'spanish') {
              resolved[i] = 'spanishLevel';
            } else if (activeLanguage === 'english') {
              resolved[i] = 'englishLevel';
            } else {
              resolved[i] = 'customCheck';
            }
          }
        } else {
          const explicitHeaderLang = detectExplicitLanguageName(f.sectionHeader || f.groupLabel, false);
          if (explicitHeaderLang === 'spanish') {
            resolved[i] = 'spanishLevel';
          } else if (explicitHeaderLang === 'english') {
            resolved[i] = 'englishLevel';
          } else {
            resolved[i] = 'customCheck';
          }
        }
        continue;
      }

      resetActiveBlock();
    }

    return resolved;
  }

  function matchCustomRule(profile, field) {
    const rules = Array.isArray(profile.customRules) ? profile.customRules : [];
    const blob = buildSearchBlob(field);
    for (const rule of rules) {
      if (!rule || !rule.pattern || !rule.answer) continue;
      const parts = String(rule.pattern)
        .split('|')
        .map((p) => normalizeText(p))
        .filter(Boolean);
      for (const p of parts) {
        if (blob.includes(p)) {
          return String(rule.answer);
        }
      }
    }
    return null;
  }

  const DEGREE_RANK = {
    high_school: 1,
    bachelors: 2,
    masters: 3,
    phd: 4
  };

  function pickHigherDegree(completed, expected) {
    const comp = normalizeText(completed).replace(/\s+/g, '_');
    const exp = normalizeText(expected).replace(/\s+/g, '_');
    if (!exp) return completed || '';
    if (!comp) return expected;
    const compRank = DEGREE_RANK[comp] || 0;
    const expRank = DEGREE_RANK[exp] || 0;
    return expRank >= compRank ? expected : completed;
  }

  function formatDegreeDisplay(value, lang) {
    const map = {
      high_school: lang === 'es' ? 'Bachillerato' : 'High School',
      bachelors: lang === 'es' ? 'Grado universitario' : "Bachelor's Degree",
      masters: lang === 'es' ? 'Máster universitario' : "Master's Degree",
      phd: lang === 'es' ? 'Doctorado' : 'PhD / Doctorate'
    };
    return map[value] || String(value || '');
  }

  function getHighestDegreeCandidateTiers(value) {
    const map = {
      high_school: {
        primary: [
          'high school diploma', 'high school', 'ged', 'bachillerato',
          'secondary school', 'secondary', 'high school or equivalent'
        ],
        fallback: ['secondary education', 'educacion secundaria']
      },
      bachelors: {
        primary: [
          'bachelor s degree', 'bachelors degree', 'bachelor of science', 'bachelor of engineering',
          'bachelor of arts', 'bachelor degree', 'bachelor', 'bachelors', 'bachelor s',
          'bs', 'bsc', 'b.s.', 'b.sc.', 'b.eng.', 'b.a.', 'bs/ba', 'ba/bs',
          'grado universitario', 'grado', 'licenciatura', 'ingenieria'
        ],
        fallback: [
          'undergraduate degree', 'undergraduate', '4-year degree', '4 year degree',
          'college degree', 'university degree'
        ]
      },
      masters: {
        primary: [
          'master s degree', 'masters degree', 'master of science', 'master of engineering',
          'master of arts', 'master degree', 'master', 'masters', 'master s',
          'ms', 'msc', 'm.s.', 'm.sc.', 'm.eng.',
          'master universitario', 'maestria', 'magister'
        ],
        fallback: [
          'postgraduate degree', 'postgraduate', 'graduate degree',
          'posgrado', 'postgrado', 'mba'
        ]
      },
      phd: {
        primary: [
          'doctor of philosophy', 'ph.d.', 'phd', 'doctorate', 'doctoral degree', 'doctorado'
        ],
        fallback: ['postdoctoral', 'post-doctoral']
      }
    };
    const entry = map[value];
    return entry || { primary: [value].filter(Boolean), fallback: [] };
  }

  /**
   * Builds primary and fallback option candidate tiers for referralSource so exact
   * source matches take precedence, broader-category substitutions are ordered
   * appropriately (e.g. Social Media before Job Board for LinkedIn) and flagged,
   * and multi-variant options stay unambiguous.
   */
  function getReferralSourceCandidateTiers(value) {
    const raw = String(value || '').trim();
    if (!raw) return { primary: [], fallback: [], fallbackTiers: [] };
    const norm = normalizeText(raw);
    const dedupe = (items) => Array.from(new Set(items.filter(Boolean)));
    const socialMediaCandidates = [
      'Social Media', 'Social Network', 'Social Networks', 'Social Networking',
      'Redes sociales', 'Red social', 'Medios sociales'
    ];
    const jobBoardCandidates = [
      'Job Board', 'Online Job Board', 'Job Portal', 'Job Site',
      'Portal de empleo', 'Bolsa de empleo', 'Portal de trabajo'
    ];

    if (norm.includes('linkedin')) {
      if (norm === 'linkedin' || norm === 'linkedin com') {
        return {
          primary: ['LinkedIn', 'LinkedIn.com'],
          fallbackTiers: [
            { candidates: socialMediaCandidates, isSubstitution: true },
            { candidates: jobBoardCandidates, isSubstitution: true }
          ],
          fallback: dedupe(socialMediaCandidates.concat(jobBoardCandidates)),
          searchTerms: ['LinkedIn', 'Social Media', 'Redes sociales', 'Job Board', 'Portal de empleo']
        };
      }
      return {
        primary: [raw],
        fallbackTiers: [
          { candidates: ['LinkedIn', 'LinkedIn.com'], isSubstitution: false },
          { candidates: socialMediaCandidates, isSubstitution: true },
          { candidates: jobBoardCandidates, isSubstitution: true }
        ],
        fallback: dedupe(['LinkedIn', 'LinkedIn.com'].concat(socialMediaCandidates, jobBoardCandidates)),
        searchTerms: dedupe([raw, 'LinkedIn', 'Social Media', 'Redes sociales', 'Job Board'])
      };
    }

    if (norm.includes('referral') || norm.includes('referido') || norm.includes('recomendacion')) {
      if (norm === 'referral' || norm === 'referido' || norm === 'recomendacion') {
        const fb = ['Employee Referral', 'Referido por empleado'];
        return {
          primary: dedupe([raw, 'Referral', 'Referido', 'Recomendacion']),
          fallbackTiers: [{ candidates: fb, isSubstitution: false }],
          fallback: fb
        };
      }
      return {
        primary: dedupe([raw, 'Employee Referral', 'Referido por empleado', 'Referral', 'Referido', 'Recomendacion']),
        fallbackTiers: [],
        fallback: []
      };
    }

    if (
      ['indeed', 'glassdoor', 'infojobs', 'infoempleo', 'tecnoempleo', 'wellfound', 'angellist', 'monster', 'stepstone'].some((jb) =>
        norm.includes(jb)
      )
    ) {
      return {
        primary: [raw],
        fallbackTiers: [{ candidates: jobBoardCandidates, isSubstitution: true }],
        fallback: jobBoardCandidates,
        searchTerms: dedupe([raw, 'Job Board', 'Online Job Board', 'Portal de empleo', 'Bolsa de empleo'])
      };
    }

    if (['twitter', 'facebook', 'instagram', 'tiktok', 'youtube', 'xing'].some((sm) => norm.includes(sm))) {
      return {
        primary: [raw],
        fallbackTiers: [{ candidates: socialMediaCandidates, isSubstitution: true }],
        fallback: socialMediaCandidates,
        searchTerms: dedupe([raw, 'Social Media', 'Redes sociales'])
      };
    }

    if (socialMediaCandidates.some((c) => normalizeText(c) === norm)) {
      return {
        primary: dedupe([raw].concat(socialMediaCandidates)),
        fallbackTiers: [],
        fallback: []
      };
    }

    if (jobBoardCandidates.some((c) => normalizeText(c) === norm)) {
      return {
        primary: dedupe([raw].concat(jobBoardCandidates)),
        fallbackTiers: [],
        fallback: []
      };
    }

    if (norm.includes('website') || norm.includes('careers') || norm.includes('company') || /\bweb\b/.test(norm)) {
      const siteCandidates = ['Company Website', 'Careers Page', 'Careers Site', 'Web de la empresa', 'Pagina de empleo'];
      if (norm === 'website' || norm === 'web' || norm === 'sitio web' || norm === 'pagina web') {
        return {
          primary: [raw],
          fallbackTiers: [{ candidates: siteCandidates, isSubstitution: false }],
          fallback: siteCandidates
        };
      }
      return {
        primary: dedupe([raw].concat(siteCandidates)),
        fallbackTiers: [],
        fallback: []
      };
    }

    return { primary: [raw], fallbackTiers: [], fallback: [] };
  }

  function getEnglishLevelCandidateTiers(value) {
    const normVal = normalizeText(value);
    if (!normVal) return { primary: [], fallback: [] };
    const isC1 = /\b(c1|advanced|avanzado|avanzada|fluent|fluido|fluida)\b/.test(normVal);
    const isNativeOrC2 = /\b(c2|native|nativo|nativa|bilingual|bilingue|mastery)\b/.test(normVal);
    if (isNativeOrC2 && !/\bc1\b/.test(normVal)) {
      return {
        primary: [
          value, 'c2', 'c2 mastery', 'c2 proficient',
          'native', 'nativo', 'nativa',
          'native bilingual', 'native or bilingual', 'native or bilingual proficiency',
          'nativo o bilingue', 'nativo bilingue',
          'bilingual', 'bilingue', 'mastery', 'maestria',
          'mother tongue', 'lengua materna', 'fluent', 'fluido'
        ].filter(Boolean),
        fallback: ['proficient', 'advanced', 'avanzado', 'yes', 'si']
      };
    }
    if (isC1) {
      return {
        primary: [
          value,
          'c1', 'c1 advanced', 'c1 effective operational proficiency',
          'advanced', 'avanzado', 'avanzada', 'fluent', 'fluido', 'fluida',
          'full professional', 'full professional proficiency',
          'profesional completo', 'competencia profesional completa',
          'professional working', 'professional working proficiency',
          'alto', 'nivel alto', 'nivel avanzado',
          'effective operational proficiency', 'dominio operativo eficaz'
        ].filter(Boolean),
        fallback: [
          'c1 proficient', 'proficient', 'professional', 'profesional',
          'competent', 'competente', 'high', 'very good', 'muy bueno', 'excellent', 'excelente',
          'yes', 'si'
        ]
      };
    }
    if (/\bproficient\b/.test(normVal)) {
      return {
        primary: [value, 'proficient', 'c2', 'c2 proficient', 'advanced', 'fluent'].filter(Boolean),
        fallback: ['native', 'native or bilingual', 'yes', 'si']
      };
    }
    if (/b2|upper/.test(normVal)) {
      return {
        primary: [
          value, 'b2', 'b2 upper intermediate', 'upper intermediate', 'upper-intermediate',
          'intermedio alto', 'nivel medio alto', 'medio alto',
          'limited working', 'limited working proficiency',
          'conversational', 'conversacional', 'independent user', 'usuario independiente'
        ].filter(Boolean),
        fallback: ['intermediate', 'intermedio', 'medium', 'medio', 'yes', 'si']
      };
    }
    if (/b1|lower|intermed/.test(normVal)) {
      const isLower = /b1|lower|pre/.test(normVal);
      return {
        primary: (isLower
          ? [
              value, 'b1', 'lower intermediate', 'lower-intermediate',
              'pre intermediate', 'pre-intermediate', 'intermediate', 'intermedio',
              'intermedio bajo', 'conversational', 'conversacional', 'medio'
            ]
          : [
              value, 'b1', 'intermediate', 'intermedio',
              'lower intermediate', 'lower-intermediate', 'medio', 'nivel medio',
              'conversational', 'conversacional'
            ]
        ).filter(Boolean),
        fallback: ['limited working', 'limited working proficiency', 'yes', 'si']
      };
    }
    if (/\b(a1|a2|basic|basico|basica|elementary|beginner|principiante)\b/.test(normVal)) {
      return {
        primary: [
          value, 'a2', 'a1', 'basic', 'basico', 'basica',
          'elementary', 'elementary proficiency', 'beginner', 'principiante',
          'bajo', 'nivel bajo', 'inicial'
        ].filter(Boolean),
        fallback: ['yes', 'si']
      };
    }
    return { primary: [value].filter(Boolean), fallback: ['yes', 'si'] };
  }

  function getSpanishLevelCandidateTiers(value) {
    const normVal = normalizeText(value);
    if (!normVal) return { primary: [], fallback: [] };
    if (/native|nativ|biling|c2|materna/.test(normVal)) {
      return {
        primary: [
          value,
          'native', 'nativo', 'nativa',
          'native or bilingual', 'native or bilingual proficiency',
          'native bilingual', 'native bilingual proficiency',
          'nativo o bilingue', 'nativo bilingue', 'competencia bilingue o nativa',
          'bilingual', 'bilingue',
          'mother tongue', 'lengua materna', 'idioma nativo',
          'native speaker', 'hablante nativo', 'first language', 'primary language',
          'c2', 'c2 mastery', 'c2 proficient', 'mastery', 'maestria'
        ].filter(Boolean),
        fallback: [
          'fluent', 'fluido', 'fluida',
          'full professional', 'full professional proficiency',
          'proficient', 'advanced', 'avanzado', 'avanzada',
          'high', 'alto', 'muy alto', 'very good', 'muy bueno',
          'excellent', 'excelente',
          'yes', 'si'
        ]
      };
    }
    return getEnglishLevelCandidateTiers(value);
  }

  const PREFER_NOT_TO_SAY_SYNONYMS = [
    'prefer not to say',
    'i prefer not to say',
    'prefer not to disclose',
    'i prefer not to disclose',
    'prefer not to answer',
    'i prefer not to answer',
    'prefer not to state',
    'i prefer not to state',
    'prefer not to provide',
    'prefer not to self-identify',
    'prefer not to self identify',
    'i prefer not to self-identify',
    'i prefer not to self identify',
    'decline to self-identify',
    'decline to self identify',
    'i decline to self-identify',
    'i decline to self identify',
    'decline to answer',
    'i decline to answer',
    'decline to state',
    'i decline to state',
    'decline to disclose',
    'i decline to disclose',
    'choose not to self-identify',
    'choose not to self identify',
    'i do not wish to answer',
    'do not wish to answer',
    'i don t wish to answer',
    'i dont wish to answer',
    'i do not wish to say',
    'i don t wish to say',
    'i dont wish to say',
    'i do not wish to disclose',
    'do not wish to disclose',
    'i do not wish to self-identify',
    'i do not wish to self identify',
    'i do not wish to provide this information',
    'i do not want to answer',
    'do not want to answer',
    'i don t want to answer',
    'i dont want to answer',
    'i choose not to disclose',
    'choose not to disclose',
    'i choose not to answer',
    'choose not to answer',
    'i would rather not say',
    'i d rather not say',
    'rather not say',
    'prefiero no responder',
    'prefiero no contestar',
    'prefiero no decirlo',
    'prefiero no decir',
    'prefiero no especificar',
    'prefiero no indicarlo',
    'prefiero no divulgarlo',
    'prefiero no revelarlo',
    'no deseo responder',
    'no deseo contestar',
    'no quiero responder',
    'no quiero contestar',
    'declino responder',
    'declino contestar',
    'declino autoidentificarme',
    'rechazo autoidentificarme',
    'no contesta',
    'no responde',
    'decline'
  ];

  function getOptionSynonyms(kind, value, lang) {
    if (kind === 'gender') {
      if (!value) return [];
      const map = {
        male: ['male', 'man', 'hombre', 'masculino', 'varon', 'm'],
        female: ['female', 'woman', 'mujer', 'femenino', 'f'],
        non_binary: ['non-binary', 'non binary', 'no binario', 'other', 'otro'],
        prefer_not_to_say: PREFER_NOT_TO_SAY_SYNONYMS
      };
      return map[value] || [value];
    }

    if (kind === 'pronouns') {
      if (!value) return [];
      const map = {
        he_him: [
          'he/him', 'he him', 'he/him/his', 'he him his',
          'he/him/himself', 'he him himself', 'he-him', 'he-him-his',
          'he, him', 'he, him, his', 'el/him', 'el/el', 'el', 'masculino',
          'him', 'he', 'his'
        ],
        she_her: [
          'she/her', 'she her', 'she/her/hers', 'she her hers',
          'she/her/herself', 'she her herself', 'she-her', 'she-her-hers',
          'she, her', 'she, her, hers', 'ella/her', 'ella', 'femenino',
          'her', 'she', 'hers'
        ],
        they_them: [
          'they/them', 'they them', 'they/them/theirs', 'they them theirs',
          'they/them/themselves', 'they them themselves', 'they-them',
          'they, them', 'they, them, theirs', 'elle/them', 'elle', 'neutro',
          'them', 'they', 'theirs'
        ],
        prefer_not_to_say: PREFER_NOT_TO_SAY_SYNONYMS
      };
      return map[value] || [value];
    }

    if (kind === 'nonCompeteAgreement') {
      if (value === 'yes') {
        return ['yes', 'si', 'true', 'i do', 'yes, i do'];
      }
      if (value === 'no') {
        return [
          'no', 'false', 'i do not', 'i don t', 'no, i do not', 'no, i don t',
          'none', 'not applicable', 'n/a', 'no tengo', 'ninguno', 'ninguna'
        ];
      }
      return [];
    }

    if (kind === 'authorizedToWork') {
      if (value === 'yes') {
        return [
          'yes', 'si', 'true', 'i am', 'yes, i am', 'i do', 'yes, i do',
          'i have', 'yes, i have', 'i was', 'yes, i was', 'i did', 'yes, i did',
          'authorized', 'i am authorized', 'authorized to work', 'autorizado', 'si, estoy autorizado'
        ];
      }
      if (value === 'no') {
        return [
          'no', 'false', 'i do not', 'i don t', 'i dont', 'no, i do not', 'no, i don t',
          'i am not', 'no, i am not', 'not authorized', 'no estoy autorizado', 'no tengo autorizacion',
          'i do not currently have', 'i do not have'
        ];
      }
    }

    if (kind === 'requireSponsorship') {
      if (value === 'yes') {
        return [
          'yes', 'si', 'true', 'i do', 'yes, i do', 'i will', 'yes, i will',
          'i require sponsorship', 'i need sponsorship', 'sponsorship required',
          'necesito patrocinio', 'requiero patrocinio'
        ];
      }
      if (value === 'no') {
        return [
          'no', 'false', 'not required', 'not needed', 'no sponsorship needed',
          'no sponsorship required', 'no support needed', 'no support required',
          'no assistance needed', 'no assistance required',
          'no necesito', 'no necesito patrocinio', 'no necesito apoyo', 'no requiero', 'no requerire',
          'i do not', 'i don t', 'i dont', 'no, i do not', 'no, i don t',
          'i do not require', 'i do not need', 'i don t need',
          'will not require', 'i will not', 'i will not need', 'i won t', 'i wont'
        ];
      }
    }

    if (['willingToRelocate', 'workedBefore', 'over18', 'drivingLicense'].includes(kind)) {
      if (value === 'yes') {
        return [
          'yes', 'si', 'true', 'i am', 'yes, i am', 'i do', 'yes, i do',
          'i have', 'yes, i have', 'i was', 'yes, i was', 'i did', 'yes, i did'
        ];
      }
      if (value === 'no') {
        return [
          'no', 'false', 'not required', 'not needed',
          'i do not', 'i don t', 'i dont', 'no, i do not', 'no, i don t',
          'i do not require', 'i do not need', 'i don t need',
          'will not require', 'i will not', 'i will not need', 'i won t', 'i wont',
          'no, i have not', 'no, i haven t', 'no, i havent', 'i have not', 'i haven t', 'i havent',
          'no, i was not', 'no, i wasn t', 'no, i wasnt', 'i was not', 'i wasn t', 'i wasnt',
          'no, i did not', 'no, i didn t', 'no, i didnt', 'i did not', 'i didn t', 'i didnt',
          'no he trabajado', 'no he sido', 'no trabaje', 'never', 'nunca'
        ];
      }
    }

    if (kind === 'phoneDeviceType') {
      return ['mobile', 'mobile phone', 'cell', 'cell phone', 'movil', 'telefono movil', 'celular', 'personal'];
    }

    if (kind === 'streetType') {
      return lang === 'es'
        ? ['Calle', 'CL', 'C/', 'Street', 'St.', 'St', 'STR']
        : ['Street', 'St.', 'St', 'STR', 'Calle', 'CL', 'C/'];
    }

    if (kind === 'noticePeriod') {
      const raw = String(value || '').trim();
      const norm = normalizeText(raw);
      const extra = [raw];
      if (/immediate|asap|inmediat|0\s*(week|semana|day|dia|month|mes)/.test(norm)) {
        extra.push('immediate', 'immediately', 'inmediata', 'inmediato', 'asap', 'now', '0 weeks');
      } else if (/2\s*(week|semana)|14\s*(day|dia)|15\s*(day|dia)/.test(norm)) {
        extra.push(
          '2 weeks', 'two weeks', '14 days', '15 days', '2 semanas', '15 dias',
          'within 2 weeks', '2-4 weeks', '1-2 weeks', 'less than 1 month'
        );
      } else if (/1\s*(month|mes)|30\s*(day|dia)|4\s*(week|semana)/.test(norm)) {
        extra.push('1 month', 'one month', '30 days', '4 weeks', '1 mes', '30 dias');
      } else if (/1\s*(week|semana)|7\s*(day|dia)/.test(norm)) {
        extra.push('1 week', 'one week', '7 days', '1 semana', '7 dias');
      }
      return extra.filter(Boolean);
    }

    if (kind === 'yearsOfExperience') {
      const raw = String(value || '').trim();
      const n = parseInt(raw, 10);
      if (!Number.isFinite(n)) return [raw].filter(Boolean);
      const list = [
        String(n),
        n + ' years',
        n + ' anos',
        n + '+'
      ];
      if (n <= 1) {
        list.push(
          '0-1', '0-2', '1-2', '0-1 years', '0-2 years', '1-2 years',
          '0 to 1', '0 to 2', '1 to 2', 'less than 1 year', 'less than 2 years',
          'entry level', 'junior'
        );
      } else {
        list.push(
          (n - 1) + '-' + n,
          (n - 1) + '-' + (n + 1),
          n + '-' + (n + 1),
          n + '-' + (n + 2),
          n + '-' + (n + 3),
          (n - 1) + ' to ' + n,
          (n - 1) + ' to ' + (n + 1),
          n + ' to ' + (n + 1),
          n + ' to ' + (n + 2),
          n + ' to ' + (n + 3),
          (n - 1) + '-' + n + ' years',
          (n - 1) + '-' + (n + 1) + ' years',
          n + '-' + (n + 1) + ' years',
          n + '-' + (n + 2) + ' years',
          n + '-' + (n + 3) + ' years',
          (n - 1) + ' to ' + (n + 1) + ' years',
          n + ' to ' + (n + 2) + ' years',
          n + ' to ' + (n + 3) + ' years'
        );
        if (n <= 3) {
          list.push('less than 3 years', '1-3', '1-3 years', 'junior', 'entry level');
        }
      }
      return list;
    }

    if (kind === 'veteranStatus') {
      if (!value) return [];
      if (value === 'no') {
        return ['i am not a protected veteran', 'not a veteran', 'no', 'not a protected veteran'];
      }
      if (value === 'yes') {
        return ['i identify as one or more', 'protected veteran', 'yes', 'si'];
      }
      if (value === 'prefer_not_to_say') {
        return PREFER_NOT_TO_SAY_SYNONYMS;
      }
      return [value];
    }

    if (kind === 'disabilityStatus') {
      if (!value) return [];
      if (value === 'no') {
        return ['no, i do not have a disability', 'no, i don t have a disability', 'i do not have a disability', 'no'];
      }
      if (value === 'yes') {
        return ['yes, i have a disability', 'yes', 'si'];
      }
      if (value === 'prefer_not_to_say') {
        return PREFER_NOT_TO_SAY_SYNONYMS;
      }
      return [value];
    }

    if (kind === 'ethnicity') {
      if (!value) return [];
      const map = {
        hispanic_latino: ['hispanic or latino', 'hispanic', 'latino', 'hispano'],
        white: ['white', 'caucasian', 'blanco'],
        prefer_not_to_say: PREFER_NOT_TO_SAY_SYNONYMS
      };
      return map[value] || [value];
    }

    if (kind === 'workMode') {
      if (!value) return [];
      const map = {
        remote: ['remote', 'remoto', 'teletrabajo', '100% remote', 'full remote'],
        hybrid: ['hybrid', 'hibrido', 'semi-presencial', 'semipresencial'],
        onsite: ['on-site', 'onsite', 'in-person', 'presencial', 'office']
      };
      return map[value] || [value];
    }

    if (kind === 'highestDegree' || kind === 'expectedHighestDegree') {
      return getHighestDegreeCandidateTiers(value).primary;
    }

    if (kind === 'referralSource') {
      const tiers = getReferralSourceCandidateTiers(value);
      return Array.from(new Set(tiers.primary.concat(tiers.fallback).filter(Boolean)));
    }

    if (kind === 'university' || kind === 'expectedUniversity') {
      const raw = String(value || '').trim();
      if (!raw) return [];
      const list = [raw];
      const parenMatch = raw.match(/^([^(]+?)\s*\(([^)]+)\)\s*$/);
      if (parenMatch) {
        const left = parenMatch[1].trim();
        const right = parenMatch[2].trim();
        list.push(right, `${right} (${left})`, left);
      }
      const uniPrefixFamilies = [
        ['Open University of ', 'Universidad Abierta de ', 'Universitat Oberta de '],
        ['Autonomous University of ', 'Universidad Autonoma de ', 'Universidad Autónoma de ', 'Universitat Autonoma de ', 'Universitat Autònoma de '],
        ['Polytechnic University of ', 'Universidad Politecnica de ', 'Universidad Politécnica de ', 'Universitat Politecnica de ', 'Universitat Politècnica de '],
        ['University of ', 'Universidad de ', 'Universitat de ']
      ];
      for (const family of uniPrefixFamilies) {
        const matchedPrefix = family.find((prefix) => raw.toLowerCase().startsWith(prefix.toLowerCase()));
        if (matchedPrefix) {
          const rest = raw.slice(matchedPrefix.length).trim();
          if (rest) {
            for (const altPrefix of family) {
              list.push(altPrefix + rest);
            }
            list.push(rest);
          }
          break;
        }
      }
      return Array.from(new Set(list.filter(Boolean)));
    }

    if (kind === 'fieldOfStudy' || kind === 'expectedFieldOfStudy') {
      const raw = String(value || '').trim();
      if (!raw) return [];
      const list = [raw];
      const norm = normalizeText(raw);
      const parts = raw
        .split(/\s+(?:and|&|y)\s+|[,/]+/i)
        .map((p) => p.trim())
        .filter((p) => p.length >= 4);
      for (const p of parts) list.push(p);
      if (norm.includes('data science') || norm.includes('ciencia de datos')) {
        list.push(
          'Data Science', 'Ciencia de Datos', 'Data Analytics', 'Analitica de Datos',
          'Computer Science', 'Ingenieria Informatica', 'Information Technology', 'Engineering', 'Ingenieria'
        );
      } else if (norm.includes('cybersecurity') || norm.includes('ciberseguridad')) {
        list.push(
          'Cybersecurity', 'Ciberseguridad', 'Information Security', 'Seguridad de la Informacion',
          'Computer Security', 'Seguridad Informatica', 'Computer Science', 'Information Technology'
        );
      } else if (norm.includes('computer science') || norm.includes('informatica')) {
        list.push(
          'Computer Science', 'Ingenieria Informatica', 'Informatica',
          'Software Engineering', 'Ingenieria de Software', 'Information Technology', 'Engineering', 'Ingenieria'
        );
      }
      return Array.from(new Set(list.filter(Boolean)));
    }

    if (kind === 'englishLevel') {
      return getEnglishLevelCandidateTiers(value).primary;
    }

    if (kind === 'spanishLevel') {
      const tiers = getSpanishLevelCandidateTiers(value);
      return Array.from(new Set(tiers.primary.concat(['yes', 'si'])));
    }

    if (kind === 'nativeLanguage' || kind === 'languageSlotSpanish') {
      return lang === 'es'
        ? ['Español', 'Castellano', 'Spanish', 'es']
        : ['Spanish', 'Español', 'Castellano', 'es'];
    }

    if (kind === 'languageSlotEnglish') {
      return lang === 'es'
        ? ['Inglés', 'English', 'en']
        : ['English', 'Inglés', 'en'];
    }

    if (kind === 'country') {
      const iso3 = normalizeText(value.countryIso) === 'es' ? 'ESP' : '';
      return lang === 'es'
        ? [value.countryEs, value.countryEn, value.countryIso, iso3].filter(Boolean)
        : [value.countryEn, value.countryEs, value.countryIso, iso3].filter(Boolean);
    }

    if (kind === 'nationality') {
      return lang === 'es'
        ? [value.nationalityEs, value.nationalityEn, value.countryEs, value.countryEn].filter(Boolean)
        : [value.nationalityEn, value.nationalityEs, value.countryEn, value.countryEs].filter(Boolean);
    }

    if (kind === 'autonomousCommunity' || kind === 'state' || kind === 'province') {
      const rawList = [
        value.autonomousCommunity,
        value.state,
        value.province
      ].filter(Boolean);
      const list = rawList.slice();
      const regionPrefixPairs = [
        ['Comunidad Foral de ', 'Chartered Community of '],
        ['Comunidad de ', 'Community of '],
        ['Comunitat ', 'Community of '],
        ['Comunidad ', 'Community of '],
        ['Principado de ', 'Principality of '],
        ['Region de ', 'Region of '],
        ['Región de ', 'Region of '],
        ['Provincia de ', 'Province of '],
        ['State of ', 'Estado de ']
      ];
      for (const entry of rawList) {
        const trimmed = String(entry).trim();
        let matchedPrefix = false;
        for (const pair of regionPrefixPairs) {
          const hit = pair.find((p) => trimmed.toLowerCase().startsWith(p.toLowerCase()));
          if (hit) {
            const base = trimmed.slice(hit.length).trim();
            if (base) {
              for (const alt of pair) list.push(alt + base);
              list.push(base);
            }
            matchedPrefix = true;
            break;
          }
        }
        if (!matchedPrefix) {
          list.push('Comunidad de ' + trimmed, 'Community of ' + trimmed);
        }
      }
      return Array.from(new Set(list.filter(Boolean)));
    }

    if (kind === 'phoneCountryCode') {
      const code = String(value.phoneCountryCode || '').trim();
      if (!code) return [];
      const digits = cleanDigits(code);
      const nameEn = value.phoneCountryNameEn || '';
      const nameEs = value.phoneCountryNameEs || '';
      const iso = digits === '34' ? 'ES' : '';
      return Array.from(new Set([
        nameEn ? nameEn + ' (' + code + ')' : '',
        nameEs ? nameEs + ' (' + code + ')' : '',
        nameEn ? code + ' ' + nameEn : '',
        nameEs ? code + ' ' + nameEs : '',
        code,
        nameEn,
        nameEs,
        iso ? iso + ' (' + code + ')' : '',
        iso ? iso + ' ' + code : '',
        digits ? '+' + digits : '',
        digits
      ].filter(Boolean)));
    }

    return [String(value || '')].filter(Boolean);
  }

  function isPlaceholderOption(optText, optVal, optDisabled) {
    if (optDisabled) return true;
    if (!optText && !optVal) return true;
    const isEmptyOrDummyVal =
      !optVal || /^(?:-1|0|null|undefined|placeholder|default|select|choose)$/i.test(optVal);
    if (
      isEmptyOrDummyVal &&
      (!optText || /^(select|choose|selecciona|elige|please|pick|--+|—|\.\.\.)/i.test(optText))
    ) {
      return true;
    }
    if (
      /^(select\s+(an?\s+option|one|yes\s+or\s+no|your\b|pronouns|gender|country|\.\.\.)|choose\s+(an?\s+option|one|your\b|\.\.\.)|selecciona\s+una|elige\s+una|please\s+select|--+\s*select|--+\s*choose)/i.test(
        optText
      )
    ) {
      return true;
    }
    return false;
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function compactApostrophe(str) {
    return String(str || '').replace(/['’]s\b/g, 's').replace(/['’]/g, '');
  }

  function isNegatedCandidate(cand) {
    return /\b(?:no|not|never|neither|nor|without|don\s*t|dont|doesn\s*t|doesnt|didn\s*t|didnt|haven\s*t|havent|hasn\s*t|hasnt|wasn\s*t|wasnt|weren\s*t|werent|aren\s*t|arent|isn\s*t|isnt|won\s*t|wont|can\s*t|cant|cannot|sin|nunca|jamas|tampoco|ningun|ninguna)\b/.test(
      cand
    );
  }

  function isMatchLocallyNegated(hay, cand) {
    if (!hay || !cand) return false;
    const escaped = escapeRegex(cand);
    const negBeforeRx = new RegExp(
      '\\b(?:no|not|never|neither|nor|without|don\\s*t|dont|didn\\s*t|didnt|haven\\s*t|havent|wasn\\s*t|wasnt|aren\\s*t|arent|isn\\s*t|isnt|sin|nunca|jamas|tampoco|ningun|ninguna)\\b(?:\\s+(?:a|an|un|una|yet|currently|still|ever|now|aun|todavia|actualmente|estoy|soy|tengo|he|estaba|fui|am|is|are|was|were|have|has|had|do|does|did)){0,2}\\s+' +
        escaped +
        '(?:$|\\s)'
    );
    if (negBeforeRx.test(hay)) return true;

    const negAfterRx = new RegExp(
      '(?:^|\\s)' +
        escaped +
        '(?:\\s+(?:currently|ever|still|really|actualmente|aun|todavia))?\\s+(?:not|never|no|none|nunca|jamas|tampoco)(?:$|\\s)'
    );
    if (negAfterRx.test(hay)) return true;

    return false;
  }

  function isBarePronounAuxCandidate(cand) {
    return /^(?:(?:yes|si)\s+)?(?:i\s+(?:am|do|have|was|did|will)|yo\s+(?:soy|estoy|tengo|he)|estoy|tengo|he|soy)$/.test(
      cand
    );
  }

  function pickBestOptionSingleWithStatus(optionsList, candidates, opts) {
    if (!Array.isArray(optionsList) || optionsList.length === 0) return { match: null, ambiguous: false };
    if (!Array.isArray(candidates) || candidates.length === 0) return { match: null, ambiguous: false };
    const rejectAmbiguous = Boolean(opts && opts.rejectAmbiguous);
    const normCandidates = [];
    for (const raw of candidates) {
      const n1 = normalizeText(raw);
      if (n1 && !normCandidates.includes(n1)) normCandidates.push(n1);
      const n2 = normalizeText(compactApostrophe(raw));
      if (n2 && !normCandidates.includes(n2)) normCandidates.push(n2);
    }
    if (normCandidates.length === 0) return { match: null, ambiguous: false };

    const prepared = optionsList
      .map((opt) => {
        const optText = normalizeText(opt.text);
        const optVal = normalizeText(opt.value);
        const optCompact = normalizeText(compactApostrophe(opt.text));
        return {
          opt,
          optText,
          optVal,
          optCompact,
          optTextSpaces: optText.replace(/-/g, ' ').replace(/\s+/g, ' ').trim()
        };
      })
      .filter((entry) => !isPlaceholderOption(entry.optText, entry.optVal, Boolean(entry.opt.disabled)));

    // Tier 1: Exact match
    for (const cand of normCandidates) {
      const isPureNumber = /^\d+$/.test(cand);
      for (const entry of prepared) {
        if (
          entry.optText === cand ||
          entry.optVal === cand ||
          entry.optCompact === cand ||
          (!isPureNumber && entry.optTextSpaces === cand)
        ) {
          return { match: entry.opt, ambiguous: false };
        }
      }
    }

    // Tier 2: Word-boundary match (reject locally negated matches for affirmative candidates; prefer prefix matches on ties)
    for (const cand of normCandidates) {
      const isPureNumber = /^\d+$/.test(cand);
      const candNegated = isNegatedCandidate(cand);
      const rx = new RegExp('(^|\\s)' + escapeRegex(cand) + '($|\\s)');
      const matches = [];
      for (const entry of prepared) {
        const hitTexts = [];
        if (rx.test(entry.optText)) hitTexts.push(entry.optText);
        if (rx.test(entry.optVal)) hitTexts.push(entry.optVal);
        if (rx.test(entry.optCompact)) hitTexts.push(entry.optCompact);
        if (!isPureNumber && rx.test(entry.optTextSpaces)) hitTexts.push(entry.optTextSpaces);
        if (hitTexts.length === 0) continue;

        if (!candNegated && hitTexts.every((h) => isMatchLocallyNegated(h, cand))) {
          continue;
        }
        matches.push(entry);
      }
      if (matches.length === 1) {
        return { match: matches[0].opt, ambiguous: false };
      }
      if (matches.length > 1) {
        if (rejectAmbiguous) {
          return { match: null, ambiguous: true };
        }
        matches.sort((a, b) => {
          const aStart = (a.optTextSpaces.startsWith(cand) || a.optText.startsWith(cand) || a.optVal.startsWith(cand)) ? 0 : 1;
          const bStart = (b.optTextSpaces.startsWith(cand) || b.optText.startsWith(cand) || b.optVal.startsWith(cand)) ? 0 : 1;
          if (aStart !== bStart) return aStart - bStart;
          return a.optText.length - b.optText.length;
        });
        return { match: matches[0].opt, ambiguous: false };
      }
    }

    // Tier 3: Substring match (only for multi-word or >= 6 char candidates to avoid false positives like male/female or her/other)
    for (const cand of normCandidates) {
      if (!cand.includes(' ') && cand.length < 6) continue;
      if (isBarePronounAuxCandidate(cand)) continue;
      const candNegated = isNegatedCandidate(cand);
      const matches = [];
      for (const entry of prepared) {
        const hitTexts = [];
        if (entry.optText.includes(cand)) hitTexts.push(entry.optText);
        if (entry.optVal.includes(cand)) hitTexts.push(entry.optVal);
        if (entry.optCompact.includes(cand)) hitTexts.push(entry.optCompact);
        if (hitTexts.length === 0) continue;
        if (!candNegated && hitTexts.every((h) => isMatchLocallyNegated(h, cand))) {
          continue;
        }
        matches.push(entry);
      }
      if (matches.length === 1) {
        return { match: matches[0].opt, ambiguous: false };
      }
      if (matches.length > 1) {
        if (rejectAmbiguous) {
          return { match: null, ambiguous: true };
        }
        return { match: matches[0].opt, ambiguous: false };
      }
    }

    // Tier 4: All significant tokens match (for multi-word candidates like "Madrid, Spain" matching "Madrid, Community of Madrid, Spain")
    for (const cand of normCandidates) {
      const tokens = cand.split(/\s+/).filter((t) => t.length >= 3);
      if (tokens.length < 2) continue;
      const candNegated = isNegatedCandidate(cand);
      const matches = [];
      for (const entry of prepared) {
        const hay = entry.optTextSpaces;
        if (!candNegated && isMatchLocallyNegated(hay, cand)) continue;
        const allHit = tokens.every((tok) => {
          const rx = new RegExp('(^|\\s)' + escapeRegex(tok) + '($|\\s)');
          return rx.test(hay) && (candNegated || !isMatchLocallyNegated(hay, tok));
        });
        if (allHit) {
          matches.push(entry);
        }
      }
      if (matches.length === 1) {
        return { match: matches[0].opt, ambiguous: false };
      }
      if (matches.length > 1) {
        if (rejectAmbiguous) {
          return { match: null, ambiguous: true };
        }
        matches.sort((a, b) => a.optText.length - b.optText.length);
        return { match: matches[0].opt, ambiguous: false };
      }
    }

    return { match: null, ambiguous: false };
  }

  function pickBestOption(optionsList, candidates, fallbackCandidates, opts) {
    const primaryRes = pickBestOptionSingleWithStatus(optionsList, candidates, opts);
    if (primaryRes.match) return primaryRes.match;
    if (primaryRes.ambiguous) return null;
    if (Array.isArray(fallbackCandidates) && fallbackCandidates.length > 0) {
      return pickBestOptionSingleWithStatus(optionsList, fallbackCandidates, opts).match;
    }
    return null;
  }

  function pickOptionForResolvedWithMeta(optionsList, resolved) {
    if (!resolved) return { match: null, isSubstitution: false, ambiguous: false };
    const primary = resolved.primaryOptionCandidates && resolved.primaryOptionCandidates.length
      ? resolved.primaryOptionCandidates
      : (resolved.optionCandidates && resolved.optionCandidates.length
          ? resolved.optionCandidates
          : [resolved.value].filter(Boolean));
    const opts = resolved.rejectAmbiguousOptions ? { rejectAmbiguous: true } : undefined;
    const primaryRes = pickBestOptionSingleWithStatus(optionsList, primary, opts);
    if (primaryRes.match) {
      return { match: primaryRes.match, isSubstitution: false, ambiguous: false };
    }
    if (primaryRes.ambiguous) {
      return { match: null, isSubstitution: false, ambiguous: true };
    }

    const fallbackTiers = Array.isArray(resolved.fallbackOptionTiers) && resolved.fallbackOptionTiers.length > 0
      ? resolved.fallbackOptionTiers
      : (Array.isArray(resolved.fallbackOptionCandidates) && resolved.fallbackOptionCandidates.length > 0
          ? [{ candidates: resolved.fallbackOptionCandidates, isSubstitution: Boolean(resolved.flagFallbackAsSubstitution) }]
          : []);

    for (const rawTier of fallbackTiers) {
      const candidates = Array.isArray(rawTier) ? rawTier : (rawTier && rawTier.candidates);
      const isSub = Array.isArray(rawTier)
        ? Boolean(resolved.flagFallbackAsSubstitution)
        : Boolean(rawTier && rawTier.isSubstitution);
      if (!Array.isArray(candidates) || candidates.length === 0) continue;
      const tierRes = pickBestOptionSingleWithStatus(optionsList, candidates, opts);
      if (tierRes.match) {
        return { match: tierRes.match, isSubstitution: isSub, ambiguous: false };
      }
      if (tierRes.ambiguous) {
        return { match: null, isSubstitution: false, ambiguous: true };
      }
    }

    return { match: null, isSubstitution: false, ambiguous: false };
  }

  function pickOptionForResolved(optionsList, resolved) {
    return pickOptionForResolvedWithMeta(optionsList, resolved).match;
  }

  function pickMatchingOptions(optionsList, candidates) {
    if (!Array.isArray(optionsList) || optionsList.length === 0) return [];
    const normCandidates = candidates.map(normalizeText).filter(Boolean);
    if (normCandidates.length === 0) return [];

    const compoundCands = normCandidates.filter((c) => c.includes(' ') || c.includes('-'));
    if (compoundCands.length > 0) {
      const compoundMatch = pickBestOption(optionsList, compoundCands);
      if (compoundMatch) return [compoundMatch];
    }

    const prepared = optionsList
      .map((opt) => ({
        opt,
        optText: normalizeText(opt.text),
        optVal: normalizeText(opt.value)
      }))
      .filter((entry) => !isPlaceholderOption(entry.optText, entry.optVal, Boolean(entry.opt.disabled)));

    const matched = [];
    for (const entry of prepared) {
      for (const cand of normCandidates) {
        const rx = new RegExp('(^|\\s)' + escapeRegex(cand) + '($|\\s)');
        if (entry.optText === cand || entry.optVal === cand || rx.test(entry.optText)) {
          matched.push(entry.opt);
          break;
        }
      }
    }
    return matched;
  }

  function pickOptionsFromGroups(optionsList, optionGroups) {
    if (!Array.isArray(optionsList) || optionsList.length === 0) return [];
    if (!Array.isArray(optionGroups) || optionGroups.length === 0) return [];

    const matched = [];
    const seen = new Set();

    for (const group of optionGroups) {
      if (!group) continue;
      const qualified = Array.isArray(group.qualified) ? group.qualified.filter(Boolean) : [];
      const base = Array.isArray(group.base) ? group.base.filter(Boolean) : [];

      let picked = qualified.length > 0 ? pickBestOption(optionsList, qualified) : null;
      if (!picked && base.length > 0) {
        const normBase = base.map(normalizeText).filter(Boolean);
        let baseMatchCount = 0;
        for (const opt of optionsList) {
          const optText = normalizeText(opt.text);
          const optVal = normalizeText(opt.value);
          if (isPlaceholderOption(optText, optVal, Boolean(opt.disabled))) continue;
          const hitsBase = normBase.some((b) => {
            const rx = new RegExp('(^|\\s)' + escapeRegex(b) + '($|\\s)');
            return optText === b || optVal === b || rx.test(optText) || rx.test(optVal);
          });
          if (hitsBase) baseMatchCount++;
        }
        if (baseMatchCount <= 1) {
          picked = pickBestOption(optionsList, base);
        }
      }

      if (picked && !seen.has(picked)) {
        seen.add(picked);
        matched.push(picked);
      }
    }

    return matched;
  }

  function formatPronounsValue(value, lang, blob) {
    const useEs = lang === 'es' && !hasAny(blob, ['he him', 'he/him', 'she her', 'they them']);
    switch (value) {
      case 'he_him':
        return useEs ? 'Él' : 'He/Him';
      case 'she_her':
        return useEs ? 'Ella' : 'She/Her';
      case 'they_them':
        return useEs ? 'Elle' : 'They/Them';
      case 'prefer_not_to_say':
        return useEs ? 'Prefiero no responder' : 'Prefer not to say';
      default:
        return String(value || '');
    }
  }

  function resolveDemographicChoice(kind, rawValue, lang) {
    const val = String(rawValue || '').trim();
    if (!val) {
      return { kind, value: '', optionCandidates: [] };
    }
    const displayValue = val === 'prefer_not_to_say'
      ? (lang === 'es' ? 'Prefiero no responder' : 'Prefer not to say')
      : val;
    return {
      kind,
      value: displayValue,
      optionCandidates: getOptionSynonyms(kind, val, lang)
    };
  }

  function formatYesNoValue(value, lang) {
    if (value === 'yes') return lang === 'es' ? 'Sí' : 'Yes';
    if (value === 'no') return 'No';
    return String(value || '');
  }

  function computeNoticeDate(noticeStr) {
    const norm = normalizeText(noticeStr);
    if (!norm) return '';
    let days = 0;
    const match = norm.match(/(\d+)\s*(day|dia|dias|week|semana|semanas|month|mes|meses)/);
    if (match) {
      const n = parseInt(match[1], 10);
      const unit = match[2];
      if (unit.startsWith('day') || unit.startsWith('dia')) days = n;
      else if (unit.startsWith('week') || unit.startsWith('semana')) days = n * 7;
      else if (unit.startsWith('month') || unit.startsWith('mes')) days = n * 30;
    } else if (!/immediate|asap|inmediat|now/.test(norm)) {
      return '';
    }
    const target = new Date(Date.now() + days * 86400000);
    return target.toISOString().slice(0, 10);
  }

  function resolveFieldValue(kind, profile, field, options) {
    if (kind && (kind.startsWith('exp') || kind.startsWith('edu'))) {
      const repVal = resolveRepeatableFieldValue(kind, profile, field, options);
      if (repVal !== null) return repVal;
    }

    const p = profile.personal || {};
    const l = profile.location || {};
    const c = profile.career || {};
    const s = profile.screening || {};
    const blob = buildSearchBlob(field);
    const lang = detectLanguage(blob);

    const bothSurnames = [p.firstSurname, p.secondSurname].filter(Boolean).join(' ').trim();
    const fullName = [p.firstName, p.middleName, p.firstSurname, p.secondSurname].filter(Boolean).join(' ').trim();
    const effectiveCity = l.city || l.state || l.province || '';
    const effectiveCountry = lang === 'es' ? (l.countryEs || l.countryEn || '') : (l.countryEn || l.countryEs || '');

    switch (kind) {
      case 'fullName':
        return { kind, value: fullName };
      case 'firstName':
        return { kind, value: p.firstName || '' };
      case 'preferredName':
        return { kind, value: p.preferredName || p.firstName || '' };
      case 'middleName':
        return { kind, value: p.middleName || '' };
      case 'firstSurname':
        return { kind, value: p.firstSurname || '' };
      case 'secondSurname':
        return { kind, value: p.secondSurname || '' };
      case 'lastName':
        return {
          kind,
          value: p.useBothSurnamesInSingleField ? bothSurnames : (p.firstSurname || '')
        };
      case 'email':
        return { kind, value: p.email || '' };
      case 'phoneCountryCode': {
        const code = String(p.phoneCountryCode || '').trim();
        if (!code) return { kind, value: '', optionCandidates: [], searchTerms: [] };
        return {
          kind,
          value: code,
          optionCandidates: getOptionSynonyms('phoneCountryCode', p, lang),
          searchTerms: Array.from(new Set([code, p.phoneCountryNameEn, p.phoneCountryNameEs].filter(Boolean)))
        };
      }
      case 'phoneDeviceType':
        return {
          kind,
          value: lang === 'es' ? 'Móvil' : 'Mobile',
          optionCandidates: getOptionSynonyms('phoneDeviceType', 'mobile', lang)
        };
      case 'phone':
        return { kind, value: formatPhone(profile, field, options) };
      case 'linkedin':
        return { kind, value: p.linkedin || '' };
      case 'github':
        return { kind, value: p.github || '' };
      case 'portfolio':
        return { kind, value: p.portfolio || '' };
      case 'portfolioOrGithub':
        return { kind, value: p.portfolio || p.github || '' };
      case 'pronouns':
        if (!p.pronouns) {
          return { kind, value: '', optionCandidates: [] };
        }
        return {
          kind,
          value: formatPronounsValue(p.pronouns, lang, blob),
          optionCandidates: getOptionSynonyms('pronouns', p.pronouns, lang)
        };

      // Location granularities
      case 'country':
        return {
          kind,
          value: effectiveCountry,
          optionCandidates: getOptionSynonyms('country', l, lang)
        };
      case 'nationality':
        return {
          kind,
          value: lang === 'es' ? (l.nationalityEs || l.countryEs || '') : (l.nationalityEn || l.countryEn || ''),
          optionCandidates: getOptionSynonyms('nationality', l, lang)
        };
      case 'autonomousCommunity':
        return {
          kind,
          value: l.autonomousCommunity || l.state || '',
          optionCandidates: getOptionSynonyms('autonomousCommunity', l, lang)
        };
      case 'province':
        return {
          kind,
          value: l.province || l.state || '',
          optionCandidates: getOptionSynonyms('province', l, lang)
        };
      case 'state':
        return {
          kind,
          value: l.state || l.autonomousCommunity || '',
          optionCandidates: getOptionSynonyms('state', l, lang)
        };
      case 'city': {
        const cityWithCountry = [effectiveCity, effectiveCountry].filter(Boolean).join(', ');
        const cityWithCountryEn = [effectiveCity, l.countryEn].filter(Boolean).join(', ');
        const cityWithCountryEs = [effectiveCity, l.countryEs].filter(Boolean).join(', ');
        const cityWithCountryIso = [effectiveCity, l.countryIso].filter(Boolean).join(', ');
        const isDropdownLike = Boolean(field && (field.isCustomSelect || (field.tagName || '').toLowerCase() === 'select'));
        return {
          kind,
          value: effectiveCity,
          searchTerms: isDropdownLike
            ? Array.from(new Set([effectiveCity, cityWithCountry].filter(Boolean)))
            : undefined,
          optionCandidates: isDropdownLike
            ? Array.from(new Set([
                cityWithCountry,
                cityWithCountryEn,
                cityWithCountryEs,
                cityWithCountryIso,
                effectiveCity,
                l.city,
                l.state,
                l.province
              ].filter(Boolean)))
            : Array.from(new Set([l.city, l.state, l.province, cityWithCountry].filter(Boolean)))
        };
      }
      case 'cityState': {
        const parts = [];
        if (l.city) parts.push(l.city);
        if (l.state && normalizeText(l.state) !== normalizeText(l.city)) parts.push(l.state);
        const val = parts.join(', ');
        return { kind, value: val, optionCandidates: [val, l.city, l.state].filter(Boolean) };
      }
      case 'postalCode':
        return { kind, value: l.postalCode || '' };
      case 'streetType': {
        const questionText = [field.label, field.ariaLabel, field.placeholder, field.title, field.groupLabel]
          .filter(Boolean)
          .join(' ');
        const streetLang = questionText ? detectLanguage(questionText) : lang;
        return {
          kind,
          value: streetLang === 'es' ? 'Calle' : 'Street',
          optionCandidates: getOptionSynonyms('streetType', '', streetLang)
        };
      }
      case 'address':
        return { kind, value: l.address || '' };
      case 'addressLine2':
        return { kind, value: l.addressLine2 || '' };
      case 'location': {
        const geoCtx = analyzeGeoIdentityContext(field, blob);
        if (geoCtx.isCompoundCityAndCountry) {
          if (!effectiveCity || !effectiveCountry) {
            return { kind, value: '', optionCandidates: [] };
          }
          const cityCountry = [effectiveCity, effectiveCountry].join(', ');
          return {
            kind,
            value: cityCountry,
            optionCandidates: [cityCountry]
          };
        }
        const parts = [];
        if (l.city) parts.push(l.city);
        if (l.state && normalizeText(l.state) !== normalizeText(l.city)) parts.push(l.state);
        if (effectiveCountry) parts.push(effectiveCountry);
        const composite = parts.join(', ');
        return {
          kind,
          value: composite,
          optionCandidates: [
            composite,
            [l.city, effectiveCountry].filter(Boolean).join(', '),
            [l.state, effectiveCountry].filter(Boolean).join(', '),
            l.city,
            l.state,
            effectiveCountry
          ].filter(Boolean)
        };
      }

      // Career & Education
      case 'currentCompany':
        return { kind, value: c.currentCompany || '' };
      case 'currentTitle':
        return { kind, value: c.currentTitle || '' };
      case 'yearsOfExperience':
        return {
          kind,
          value: c.yearsOfExperience || '',
          optionCandidates: getOptionSynonyms('yearsOfExperience', c.yearsOfExperience, lang)
        };
      case 'highestDegree':
      case 'expectedHighestDegree': {
        const deg = kind === 'expectedHighestDegree'
          ? pickHigherDegree(c.highestDegree, c.expectedDegree)
          : (c.highestDegree || '');
        const tiers = getHighestDegreeCandidateTiers(deg);
        return {
          kind,
          value: formatDegreeDisplay(deg, lang),
          optionCandidates: tiers.primary,
          fallbackOptionCandidates: tiers.fallback
        };
      }
      case 'university':
      case 'expectedUniversity': {
        const uni = kind === 'expectedUniversity'
          ? (c.expectedUniversity || c.university || '')
          : (c.university || '');
        return {
          kind,
          value: uni,
          optionCandidates: getOptionSynonyms('university', uni, lang)
        };
      }
      case 'fieldOfStudy':
      case 'expectedFieldOfStudy': {
        const fos = kind === 'expectedFieldOfStudy'
          ? (c.expectedFieldOfStudy || c.fieldOfStudy || '')
          : (c.fieldOfStudy || '');
        return {
          kind,
          value: fos,
          optionCandidates: getOptionSynonyms('fieldOfStudy', fos, lang)
        };
      }
      case 'graduationYear':
      case 'expectedGraduationYear': {
        const year = kind === 'expectedGraduationYear'
          ? (c.expectedGraduationYear || c.graduationYear || '')
          : (c.graduationYear || '');
        if (!year) return { kind, value: '', optionCandidates: [] };
        const fieldType = (field.type || '').toLowerCase();
        let formatted = year;
        if (fieldType === 'month' && /^\d{4}$/.test(year)) {
          formatted = `${year}-06`;
        } else if (fieldType === 'date' && /^\d{4}$/.test(year)) {
          formatted = `${year}-06-01`;
        }
        return {
          kind,
          value: formatted,
          optionCandidates: [year],
          fallbackOptionCandidates: [`${year}+`, `${year} or later`, `${year} or after`]
        };
      }
      case 'gpa':
        return { kind, value: c.gpa || '' };
      case 'englishLevel': {
        const tiers = getEnglishLevelCandidateTiers(c.englishLevel);
        const isFluentOrAffirmative = /\b(do you speak|can you speak|are you able to speak|are you fluent|are you proficient|hablas|dominas)\b/.test(blob);
        const isA1A2 = /\b(a1|a2|basic|basico|basica|elementary|beginner|principiante)\b/.test(normalizeText(c.englishLevel || ''));
        const isAskingFluent = /\b(fluent|fluido|fluida|advanced|avanzado|proficient)\b/.test(blob);
        const fallback = tiers.fallback.filter((cand) => {
          if (cand === 'yes' || cand === 'si') {
            if (isA1A2 && isAskingFluent) return false;
            return isFluentOrAffirmative || !hasLanguageProficiencyOptions(field);
          }
          return true;
        });
        return {
          kind,
          value: c.englishLevel || '',
          optionCandidates: tiers.primary,
          fallbackOptionCandidates: fallback
        };
      }
      case 'nativeEnglishCheck': {
        if (!c.englishLevel) return { kind, value: '', optionCandidates: [] };
        const normEng = normalizeText(c.englishLevel);
        const isNativeEng = /\b(c2|native|nativo|nativa|bilingual|bilingue)\b/.test(normEng);
        return {
          kind,
          value: formatYesNoValue(isNativeEng ? 'yes' : 'no', lang),
          optionCandidates: isNativeEng ? ['yes', 'si', 'true'] : ['no', 'false']
        };
      }
      case 'spanishLevel': {
        const rawSpan = c.spanishLevel || '';
        if (!rawSpan) return { kind, value: '', optionCandidates: [], fallbackOptionCandidates: [] };
        const displaySpan = lang === 'es' && /^native$/i.test(rawSpan.trim()) ? 'Nativo' : rawSpan;
        const tiers = getSpanishLevelCandidateTiers(rawSpan);
        return {
          kind,
          value: displaySpan,
          optionCandidates: tiers.primary,
          fallbackOptionCandidates: tiers.fallback
        };
      }
      case 'nativeLanguage':
      case 'languageSlotSpanish':
        if (!c.spanishLevel) return { kind, value: '', optionCandidates: [], fallbackOptionCandidates: [] };
        return {
          kind,
          value: lang === 'es' ? 'Español' : 'Spanish',
          optionCandidates: getOptionSynonyms(kind, '', lang),
          fallbackOptionCandidates: lang === 'es'
            ? ['Español (España)', 'Spanish (Spain)']
            : ['Spanish (Spain)', 'Español (España)']
        };
      case 'languageSlotEnglish':
        if (!c.englishLevel) return { kind, value: '', optionCandidates: [], fallbackOptionCandidates: [] };
        return {
          kind,
          value: lang === 'es' ? 'Inglés' : 'English',
          optionCandidates: getOptionSynonyms(kind, '', lang),
          fallbackOptionCandidates: lang === 'es'
            ? ['Inglés (Reino Unido)', 'Inglés (Estados Unidos)', 'English (United Kingdom)', 'English (United States)']
            : ['English (United Kingdom)', 'English (United States)', 'Inglés (Reino Unido)', 'Inglés (Estados Unidos)']
        };
      case 'languageFluentYes': {
        if (!isProfileLanguageFluent(profile, 'spanish') && !isProfileLanguageFluent(profile, 'english')) {
          return { kind, checked: false, value: '', optionCandidates: [] };
        }
        return {
          kind,
          checked: true,
          value: lang === 'es' ? 'Sí' : 'Yes',
          optionCandidates: ['yes', 'si', 'true']
        };
      }
      case 'languages': {
        const spanRaw = c.spanishLevel || '';
        const engDisplay = c.englishLevel || '';
        if (!spanRaw && !engDisplay) {
          return { kind, value: '', optionCandidates: [], optionGroups: [] };
        }
        const spanDisplay = lang === 'es' && /^native$/i.test(spanRaw.trim()) ? 'Nativo' : spanRaw;
        const summaryParts = [];
        if (spanDisplay) summaryParts.push(lang === 'es' ? `Español (${spanDisplay})` : `Spanish (${spanDisplay})`);
        if (engDisplay) summaryParts.push(lang === 'es' ? `Inglés (${engDisplay})` : `English (${engDisplay})`);
        const textSummary = summaryParts.join(', ');

        const spanSyns = spanRaw ? getOptionSynonyms('spanishLevel', spanRaw, lang).slice(0, 12) : [];
        const engSyns = engDisplay ? getOptionSynonyms('englishLevel', engDisplay, lang).slice(0, 10) : [];

        const buildQualified = (names, levels) => {
          const out = [];
          for (const n of names) {
            for (const lv of levels) {
              out.push(n + ' ' + lv);
              out.push(lv + ' ' + n);
            }
          }
          return out;
        };

        const optionGroups = [];
        if (spanRaw) {
          optionGroups.push({
            qualified: buildQualified(['spanish', 'espanol', 'castellano'], spanSyns),
            base: ['spanish', 'espanol', 'castellano', 'es']
          });
        }
        if (engDisplay) {
          optionGroups.push({
            qualified: buildQualified(['english', 'ingles'], engSyns),
            base: ['english', 'ingles', 'en']
          });
        }

        const singleSelectCandidates = [];
        if (spanRaw && engDisplay) {
          singleSelectCandidates.push(
            'spanish and english',
            'english and spanish',
            'espanol e ingles',
            'espanol y ingles',
            'ingles y espanol',
            'spanish english',
            'english spanish',
            'espanol ingles',
            'bilingual spanish english',
            'bilingual',
            'bilingue'
          );
        }
        const spanQualified = spanRaw ? buildQualified(['spanish', 'espanol', 'castellano'], spanSyns) : [];
        const engQualified = engDisplay ? buildQualified(['english', 'ingles'], engSyns) : [];
        if (lang === 'es') {
          if (spanRaw) singleSelectCandidates.push(...spanQualified, 'espanol', 'castellano', 'spanish');
          if (engDisplay) singleSelectCandidates.push(...engQualified, 'ingles', 'english');
        } else {
          if (engDisplay) singleSelectCandidates.push(...engQualified, 'english', 'ingles');
          if (spanRaw) singleSelectCandidates.push(...spanQualified, 'spanish', 'espanol');
        }

        return {
          kind,
          value: textSummary,
          optionCandidates: Array.from(new Set(singleSelectCandidates)),
          optionGroups
        };
      }

      // Screening, Legal & EEO
      case 'gender':
        return resolveDemographicChoice(kind, s.gender, lang);
      case 'authorizedToWork':
      case 'requireSponsorship': {
        const specificity = analyzeWorkAuthSpecificity(field);
        const formCountryScoped = Boolean(options && options.workAuthContext && options.workAuthContext.hasCountryScope);
        if (specificity.isSpecific || formCountryScoped) {
          return { kind, value: '', optionCandidates: [] };
        }
        const rawAnswer = kind === 'authorizedToWork' ? s.authorizedToWork : s.requireSponsorship;
        return {
          kind,
          value: formatYesNoValue(rawAnswer, lang),
          optionCandidates: getOptionSynonyms(kind, rawAnswer, lang)
        };
      }
      case 'nonCompeteAgreement':
        return {
          kind,
          value: formatYesNoValue(s.nonCompeteAgreement, lang),
          optionCandidates: getOptionSynonyms('nonCompeteAgreement', s.nonCompeteAgreement, lang)
        };
      case 'willingToRelocate':
        return {
          kind,
          value: formatYesNoValue(s.willingToRelocate, lang),
          optionCandidates: getOptionSynonyms('willingToRelocate', s.willingToRelocate, lang)
        };
      case 'workMode':
        return {
          kind,
          value: s.workMode || '',
          optionCandidates: getOptionSynonyms('workMode', s.workMode, lang)
        };
      case 'noticePeriod': {
        const isDate = (field.type || '').toLowerCase() === 'date';
        return {
          kind,
          value: isDate ? computeNoticeDate(s.noticePeriod) : (s.noticePeriod || ''),
          optionCandidates: getOptionSynonyms('noticePeriod', s.noticePeriod, lang)
        };
      }
      case 'salaryExpectation':
        return { kind, value: s.salaryExpectation || '' };
      case 'referralSource': {
        const tiers = getReferralSourceCandidateTiers(s.referralSource);
        return {
          kind,
          value: s.referralSource || '',
          primaryOptionCandidates: tiers.primary,
          fallbackOptionTiers: tiers.fallbackTiers || [],
          fallbackOptionCandidates: tiers.fallback,
          optionCandidates: Array.from(new Set(tiers.primary.concat(tiers.fallback).filter(Boolean))),
          searchTerms: tiers.searchTerms,
          rejectAmbiguousOptions: true
        };
      }
      case 'workedBefore':
        return {
          kind,
          value: formatYesNoValue(s.workedBefore, lang),
          optionCandidates: getOptionSynonyms('workedBefore', s.workedBefore, lang)
        };
      case 'over18':
        return {
          kind,
          value: formatYesNoValue(s.over18, lang),
          optionCandidates: getOptionSynonyms('over18', s.over18, lang)
        };
      case 'veteranStatus':
        return resolveDemographicChoice(kind, s.veteranStatus, lang);
      case 'disabilityStatus':
        return resolveDemographicChoice(kind, s.disabilityStatus, lang);
      case 'ethnicity':
        return resolveDemographicChoice(kind, s.ethnicity, lang);
      case 'drivingLicense':
        return {
          kind,
          value: formatYesNoValue(s.drivingLicense, lang),
          optionCandidates: getOptionSynonyms('drivingLicense', s.drivingLicense, lang)
        };
      case 'privacyConsent':
        if (!s.autoCheckPrivacyConsent) {
          return { kind, checked: false, value: '', optionCandidates: [] };
        }
        return {
          kind,
          checked: true,
          value: lang === 'es' ? 'Sí' : 'Yes',
          optionCandidates: [
            'yes', 'si', 'i agree', 'agree', 'i consent', 'consent',
            'i accept', 'accept', 'acepto', 'consiento', 'i acknowledge', 'acknowledge', 'true'
          ]
        };
      case 'customCheck': {
        const customAnswer = matchCustomRule(profile, field);
        if (customAnswer !== null) {
          return { kind: 'customRule', value: customAnswer, optionCandidates: [customAnswer] };
        }
        return null;
      }
      default:
        return null;
    }
  }

  const CORE_CORRECTION_KINDS = new Set([
    'firstName',
    'preferredName',
    'middleName',
    'lastName',
    'firstSurname',
    'secondSurname',
    'fullName',
    'email',
    'phone',
    'phoneCountryCode',
    'linkedin',
    'github',
    'portfolio',
    'portfolioOrGithub',
    'city',
    'province',
    'state',
    'autonomousCommunity',
    'country',
    'postalCode'
  ]);

  function normalizeForComparison(kind, value) {
    if (!value) return '';
    const raw = String(value).trim();
    if (kind === 'linkedin' || kind === 'github' || kind === 'portfolio' || kind === 'portfolioOrGithub') {
      return raw.toLowerCase().replace(/\/+$/, '');
    }
    if (kind === 'phone') {
      return raw.replace(/\s+/g, ' ').trim();
    }
    return normalizeText(raw);
  }

  function shouldCorrectParsedValue(fieldKind, currentVal, resolved, opts, provenance) {
    if (!opts || !opts.correctParsedCoreFields) return false;
    if (!fieldKind || !CORE_CORRECTION_KINDS.has(fieldKind)) return false;
    if (!provenance || provenance.fromAtsParser !== true || provenance.userTouched) return false;
    const curr = String(currentVal || '').trim();
    if (!curr) return false;
    if (provenance.parsedValue !== undefined && String(provenance.parsedValue).trim() !== curr) {
      return false;
    }
    if (!resolved || !resolved.value) return false;
    const expected = String(resolved.value).trim();
    if (!expected) return false;

    const normCurr = normalizeForComparison(fieldKind, curr);
    const normExp = normalizeForComparison(fieldKind, expected);
    if (!normExp || normCurr === normExp) return false;

    // For URL fields, preserve exact scheme/format from profile if ATS stripped https:// or trailing path
    if (fieldKind === 'linkedin' || fieldKind === 'github' || fieldKind === 'portfolio' || fieldKind === 'portfolioOrGithub') {
      return normCurr !== normExp;
    }

    // For phone, allow exact formatting correction (prefix, spacing)
    if (fieldKind === 'phone') {
      return curr !== expected;
    }

    return normCurr !== normExp;
  }

  function normalizeFileBlob(parts) {
    const splitCamel = (s) => String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    return toSemanticText(parts.filter(Boolean).map(splitCamel).join(' '));
  }

  const FILE_COVER_LETTER_RX = /\b(cover letter|covering letter|coverletter|motivation letter|letter of motivation|letter of interest|application letter|carta de presentacion|carta de motivacion|carta presentacion|carta motivacion|carta de interes)\b/;
  const FILE_NON_RESUME_RX = /\b(photo|photograph|picture|avatar|headshot|image|foto|fotografia|imagen|transcript|academic record|expediente|expediente academico|notas|diploma|degree certificate|certificate|certificado|certificado academico|titulo academico|portfolio|portafolio|work sample|muestra|writing sample|id card|identity|documento de identidad|dni|nie|passport|pasaporte|visa|work permit|permiso de trabajo|driver.?s? license|carnet de conducir|permiso de conducir|reference|referencia|reference letter|carta de referencia|recommendation|recomendacion|recommendation letter|carta de recomendacion|additional documents?|other documents?|supporting documents?|other files?|additional files?|otros documentos?|otro documento|documentos? adicionales?|documentacion adicional|otros archivos|archivos? adicionales?|anexo|anexos)\b/;
  const FILE_RESUME_RX = /\b(resume|cv|c\.v\.?|curriculum|curriculo|curriculum vitae|hoja de vida|vida laboral|sintesis curricular|resumen curricular|resumen profesional|adjuntar cv|subir cv|cargar cv|adjuntar curriculum|subir curriculum|cargar curriculum|adjuntar hoja de vida|subir hoja de vida|upload resume|attach resume|upload cv|attach cv|drop your resume|drop your cv|arrastra tu cv|selecciona tu cv|autofill with resume|autocompletar con cv|rellenar con cv)\b/;
  const FILE_EXPLICIT_DOC_ACCEPT_RX = /\b(pdf|doc|docx|rtf|odt|msword|wordprocessingml)\b/;
  const FILE_MEDIA_ACCEPT_RX = /\b(image|png|jpg|jpeg|gif|webp|svg|bmp|tiff|video|mp4|webm|mov|audio|mp3|wav)\b/;

  function isMediaOnlyFileAccept(acceptRaw) {
    const accept = normalizeText(acceptRaw || '');
    if (!accept) return false;
    if (FILE_EXPLICIT_DOC_ACCEPT_RX.test(accept)) return false;
    return FILE_MEDIA_ACCEPT_RX.test(accept);
  }

  function matchExplicitFileCategory(meta, allowShortCoverAttr) {
    const f = meta || {};
    const primaryBlob = normalizeFileBlob([
      f.label,
      f.ariaLabel,
      f.name,
      f.id,
      f.placeholder,
      f.dataAutomationId,
      f.dataTestId
    ]);
    const fullBlob = normalizeFileBlob([
      f.label,
      f.ariaLabel,
      f.name,
      f.id,
      f.placeholder,
      f.dataAutomationId,
      f.dataTestId,
      f.sectionHeader,
      f.groupLabel,
      f.nearbyText
    ]);
    const shortCoverAttr =
      Boolean(allowShortCoverAttr) &&
      /^(cover|carta)$/.test(normalizeFileBlob([f.name, f.id, f.dataAutomationId, f.dataTestId]));

    // Check explicit field attributes before section/container context so a shared header
    // like "Resume & Cover Letter" never misclassifies an explicit Resume/CV input.
    if (shortCoverAttr || FILE_COVER_LETTER_RX.test(primaryBlob)) return 'cover_letter';
    if (FILE_NON_RESUME_RX.test(primaryBlob)) return 'ignore';
    if (FILE_RESUME_RX.test(primaryBlob)) return 'resume';

    if (FILE_COVER_LETTER_RX.test(fullBlob)) return 'cover_letter';
    if (FILE_NON_RESUME_RX.test(fullBlob)) return 'ignore';
    if (FILE_RESUME_RX.test(fullBlob)) return 'resume';

    return '';
  }

  function classifyUploadControl(meta) {
    return matchExplicitFileCategory(meta, false) || 'ignore';
  }

  function classifyFileInput(meta, totalFileInputs) {
    const explicit = matchExplicitFileCategory(meta, true);
    if (explicit) return explicit;

    const accept = normalizeText((meta && meta.accept) || '');
    // Fallback: if there is a single document-capable file input on the page with no conflicting label
    const acceptsExplicitDoc = FILE_EXPLICIT_DOC_ACCEPT_RX.test(accept);
    const acceptsPdf = !accept || acceptsExplicitDoc || accept.includes('*');
    if (totalFileInputs === 1 && acceptsPdf && !isMediaOnlyFileAccept(accept)) {
      return 'resume';
    }

    return 'ignore';
  }

  function isAtsParsingText(text) {
    const norm = normalizeText(text || '');
    if (!norm) return false;
    return /\b(parsing|extracting|uploading|processing|reading|analyzing|autofilling|importing|analizando|extrayendo|subiendo|procesando|leyendo|autocompletando|importando)\b/.test(norm) &&
      /\b(resume|cv|curriculum|curriculo|file|archivo|document|documento|profile|perfil|application|solicitud)\b/.test(norm);
  }

  const DOC_EXAMPLE_CONTEXT_RX =
    /\b(?:e\.?\s*g\.?|eg|ej\.?|example|ejemplo|sample|muestra|like|como|such\s+as|format|formats|formato|formatos|accepted|aceptados?|supported|soportados?|allowed|permitidos?|types?|tipos?)\s*[:(]?\s*$/i;
  const DOC_GENERIC_STEM_RX =
    /^(?:example|sample|ejemplo|template|plantilla|resume|cv|curriculum|curriculo|document|documento|file|archivo|my[_-]?cv|mi[_-]?cv|my[_-]?resume|myfile|firstname[_-]?lastname|nombre[_-]?apellido)$/i;

  function extractAttachedDocumentFilename(rawText, options) {
    const opts = options || {};
    const allowTxt = Boolean(opts.allowTxt);
    const allowSpaces = Boolean(opts.allowSpaces);
    let text = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';

    const extGroup = allowTxt ? 'pdf|docx?|rtf|odt|txt' : 'pdf|docx?|rtf|odt';

    if (allowSpaces) {
      const stripped = text.replace(
        /^(?:selected\s+file|uploaded\s+file|attached\s+file|current\s+(?:resume|cv|file)|resume|cv|file|archivo(?:\s+adjunto|\s+seleccionado|\s+subido)?|fichero|documento|curr[ií]culum)\s*[:\-]\s*/i,
        ''
      );
      const spacedRx = new RegExp(
        `([A-Za-z0-9\\u00C0-\\u024F][A-Za-z0-9\\u00C0-\\u024F._() \\-+]{0,120}\\.(?:${extGroup}))\\b`,
        'gi'
      );
      let m;
      while ((m = spacedRx.exec(stripped)) !== null) {
        const candidate = m[1].trim();
        const stem = candidate.replace(/\.[^.]+$/, '').trim();
        const prefix = stripped.slice(Math.max(0, m.index - 45), m.index);
        if (/(?:https?:\/\/|www\.|@)\S*$/i.test(prefix)) continue;
        if (DOC_EXAMPLE_CONTEXT_RX.test(prefix) && DOC_GENERIC_STEM_RX.test(stem)) continue;
        return candidate;
      }
      return '';
    }

    const tokenRx = new RegExp(
      `(^|[\\s:;,(\\[{"'\\u2018\\u201C])([A-Za-z0-9\\u00C0-\\u024F][A-Za-z0-9\\u00C0-\\u024F._\\-+]*\\.(?:${extGroup}))\\b`,
      'gi'
    );
    let m;
    while ((m = tokenRx.exec(text)) !== null) {
      const candidate = m[2].trim();
      const stem = candidate.replace(/\.[^.]+$/, '').trim();
      const matchStart = m.index + m[1].length;
      const prefix = text.slice(Math.max(0, matchStart - 45), matchStart);
      if (/(?:https?:\/\/|www\.|@)\S*$/i.test(prefix)) continue;
      if (DOC_EXAMPLE_CONTEXT_RX.test(prefix) && DOC_GENERIC_STEM_RX.test(stem)) continue;
      return candidate;
    }
    return '';
  }

  const FILE_ACTION_NEGATIVE_RX =
    /\b(?:experience|education|school|university|employment|work\s+history|job|position|role|language|languages|skill|skills|certification|award|project|reference|experiencia|educacion|formacion|estudios|universidad|empleo|puesto|idioma|idiomas|habilidad|habilidades|certificacion|proyecto|referencia|cancel|cancelar|close|cerrar|submit|enviar|apply|aplicar|next|siguiente|continue|continuar|save|guardar|back|atras)\b/;
  const FILE_ACTION_VERB_RX =
    /\b(?:remove|delete|clear|discard|detach|replace|change|swap|reupload|re\s+upload|download|eliminar|borrar|quitar|descartar|desadjuntar|reemplazar|sustituir|cambiar|descargar)\b/;
  const FILE_ACTION_NOUN_RX =
    /\b(?:resume|cv|c\.v\.?|curriculum|curriculo|hoja\s+de\s+vida|file|attachment|document|upload|archivo|fichero|adjunto|documento)\b/;
  const FILE_ACTION_REUPLOAD_RX =
    /\b(?:reupload|re\s+upload|volver\s+a\s+subir|(?:upload|attach|subir|adjuntar|cargar)\s+(?:a\s+|an\s+|un\s+|una\s+)?(?:new|another|different|otro|otra|nuevo|nueva|diferente)\s+(?:resume|cv|curriculum|file|document|archivo|documento))\b/;
  const FILE_ACTION_GENERIC_RX =
    /^(?:remove|delete|replace|clear|change|eliminar|borrar|quitar|reemplazar|sustituir|cambiar)$/;

  function isFileAttachmentActionLabel(rawText) {
    const sem = toSemanticText(rawText || '');
    if (!sem || sem.length > 90) return { matched: false, kind: '' };
    if (FILE_ACTION_NEGATIVE_RX.test(sem)) return { matched: false, kind: '' };
    if (FILE_ACTION_REUPLOAD_RX.test(sem)) return { matched: true, kind: 'explicit' };
    if (FILE_ACTION_VERB_RX.test(sem) && FILE_ACTION_NOUN_RX.test(sem)) {
      return { matched: true, kind: 'explicit' };
    }
    if (FILE_ACTION_GENERIC_RX.test(sem)) {
      return { matched: true, kind: 'generic' };
    }
    return { matched: false, kind: '' };
  }

  const ATTACHED_STATUS_NEGATIVE_RX =
    /\b(?:not|no|never|failed|fail|error|unable|cannot|cant|invalid|please|must|required|mandatory|max|maximum|limit|size|sin|fallo|fallido|invalido|por\s+favor|debe|obligatorio|requerido|tamano|maximo|arrastra|drag|drop|select|choose|selecciona|elige)\b/;
  const ATTACHED_STATUS_POSITIVE_RX =
    /\b(?:(?:resume|cv|curriculum|curriculo|hoja\s+de\s+vida|file|document|archivo|fichero|documento)\s+(?:uploaded|attached|added|saved|selected|received|ready|subido|adjuntado|adjunto|cargado|anadido|agregado|guardado|seleccionado|recibido|listo)|(?:successfully|already)\s+(?:uploaded|attached)|(?:subido|adjuntado|cargado)\s+(?:correctamente|con\s+exito|exitosamente))\b/;

  function isAttachedDocumentStatusText(rawText) {
    const sem = toSemanticText(rawText || '');
    if (!sem || sem.length > 120) return false;
    if (ATTACHED_STATUS_NEGATIVE_RX.test(sem)) return false;
    return ATTACHED_STATUS_POSITIVE_RX.test(sem);
  }

  const MONTH_NAMES_EN = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const MONTH_NAMES_ES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  function parseMonthNumber(raw) {
    const norm = normalizeText(raw || '');
    if (!norm) return null;
    const num = parseInt(norm, 10);
    if (Number.isFinite(num) && num >= 1 && num <= 12) return num;
    for (let i = 0; i < 12; i++) {
      const en = normalizeText(MONTH_NAMES_EN[i]);
      const es = normalizeText(MONTH_NAMES_ES[i]);
      if (norm === en || norm === es || norm === en.slice(0, 3) || norm === es.slice(0, 3)) {
        return i + 1;
      }
    }
    return null;
  }

  function buildMonthCandidates(monthRaw, lang) {
    const num = parseMonthNumber(monthRaw);
    if (!num) return monthRaw ? [String(monthRaw)] : [];
    const pad = String(num).padStart(2, '0');
    const en = MONTH_NAMES_EN[num - 1];
    const es = MONTH_NAMES_ES[num - 1];
    const primary = lang === 'es' ? [es, es.slice(0, 3), en, en.slice(0, 3)] : [en, en.slice(0, 3), es, es.slice(0, 3)];
    return Array.from(new Set([...primary, pad, String(num)]));
  }

  function formatRepeatableDate(monthRaw, yearRaw, field) {
    const year = String(yearRaw || '').trim();
    if (!year) return '';
    const mNum = parseMonthNumber(monthRaw);
    const pad = mNum ? String(mNum).padStart(2, '0') : '01';
    const type = ((field && field.type) || '').toLowerCase();
    const ph = normalizeText((field && field.placeholder) || '');
    const isDatePicker = Boolean(
      field &&
      (field.isDatePicker || /\b(pick a date|elegir fecha|seleccionar fecha|select a date|choose a date)\b/.test(ph))
    );
    if (type === 'month') return `${year}-${pad}`;
    if (type === 'date') return `${year}-${pad}-01`;
    if (isDatePicker) return `${pad}/${year}`;
    if (ph.includes('yyyy') && ph.includes('mm') && ph.indexOf('yyyy') < ph.indexOf('mm')) {
      return `${year}-${pad}`;
    }
    return mNum ? `${pad}/${year}` : year;
  }

  function detectRepeatableContext(field) {
    if (!field) return null;
    if (
      (field.entryGroup === 'experience' || field.entryGroup === 'education') &&
      Number.isInteger(field.entryIndex) &&
      field.entryIndex >= 0
    ) {
      return { group: field.entryGroup, index: field.entryIndex };
    }

    const techStr = [field.name, field.id, field.dataAutomationId].filter(Boolean).join(' ');
    const techExp = techStr.match(/(?:work[\s_-]*experience|experience|employment|employer|job[\s_-]*history)[\s._\-\[]*(\d+)/i);
    if (techExp) {
      return { group: 'experience', index: Math.max(0, parseInt(techExp[1], 10)) };
    }
    const techEdu = techStr.match(/(?:education|academic|school|university|degree)[\s._\-\[]*(\d+)/i);
    if (techEdu) {
      return { group: 'education', index: Math.max(0, parseInt(techEdu[1], 10)) };
    }

    const headerStr = normalizeText([field.sectionHeader, field.groupLabel].filter(Boolean).join(' '));
    const hdrExp = headerStr.match(/\b(?:work experience|experience|employment|experiencia laboral|experiencia profesional|experiencia)\s*(?:#|n\.?|no\.?)?\s*(\d+)\b/);
    if (hdrExp) {
      return { group: 'experience', index: Math.max(0, parseInt(hdrExp[1], 10) - 1) };
    }
    const hdrEdu = headerStr.match(/\b(?:education|academic|educacion|formacion academica|formacion|estudios)\s*(?:#|n\.?|no\.?)?\s*(\d+)\b/);
    if (hdrEdu) {
      return { group: 'education', index: Math.max(0, parseInt(hdrEdu[1], 10) - 1) };
    }

    return null;
  }

  function classifyRepeatableField(field, context) {
    if (!field || !context) return null;
    const blob = normalizeText(
      [field.label, field.ariaLabel, field.placeholder, field.name, field.id, field.dataAutomationId]
        .filter(Boolean)
        .join(' ')
    );
    const type = (field.type || '').toLowerCase();
    const tag = (field.tagName || '').toLowerCase();

    if (context.group === 'experience') {
      if (
        type === 'checkbox' &&
        /\b(currently work|current role|current job|present|still work|trabajo actual|actualmente|sigo trabajando|en curso)\b/.test(blob)
      ) {
        return 'expCurrent';
      }
      if (/\b(job title|role title|position title|position|role|title|puesto|cargo|titulo del puesto|titulo)\b/.test(blob) && !/\b(description|descripcion)\b/.test(blob)) {
        return 'expJobTitle';
      }
      if (/\b(company|employer|organization|organisation|empresa|empleador|compania|organizacion)\b/.test(blob)) {
        return 'expCompany';
      }
      if (/\b(office location|work location|location|city|ubicacion de la oficina|ubicacion|ciudad|localidad)\b/.test(blob)) {
        return 'expLocation';
      }
      if (/\b(description|responsibilities|summary|achievements|role description|descripcion|funciones|responsabilidades|logros)\b/.test(blob) || tag === 'textarea') {
        return 'expDescription';
      }
      const isStart = /\b(start|from|begin|inicio|desde|comienzo)\b/.test(blob);
      const isEnd = /\b(end|to|until|fin|hasta|termino|final)\b/.test(blob);
      const isMonth = /\b(month|mes)\b/.test(blob);
      const isYear = /\b(year|ano|anio)\b/.test(blob);
      if (isStart) {
        if (isMonth) return 'expStartMonth';
        if (isYear) return 'expStartYear';
        return 'expStartDate';
      }
      if (isEnd) {
        if (isMonth) return 'expEndMonth';
        if (isYear) return 'expEndYear';
        return 'expEndDate';
      }
      return null;
    }

    if (context.group === 'education') {
      if (
        type === 'checkbox' &&
        /\b(currently attend|currently study|currently enrolled|still studying|en curso|estudiando actualmente|cursando actualmente)\b/.test(blob)
      ) {
        return 'eduCurrent';
      }
      if (/\b(location|city|ubicacion|ciudad|localidad)\b/.test(blob)) {
        return 'eduLocation';
      }
      if (/\b(school|university|institution|college|universidad|centro|institucion|escuela)\b/.test(blob)) {
        return 'eduSchool';
      }
      if (/\b(field of study|major|discipline|specialization|specialisation|area of study|campo de estudio|especialidad|rama|carrera)\b/.test(blob)) {
        return 'eduFieldOfStudy';
      }
      if (/\b(degree|qualification|diploma|titulacion|titulo|grado|nivel educativo)\b/.test(blob)) {
        return 'eduDegree';
      }
      if (/\b(gpa|grade|average|nota media|calificacion|promedio)\b/.test(blob)) {
        return 'eduGpa';
      }
      const phNorm = normalizeText((field && field.placeholder) || '');
      const isDateLike = Boolean(
        field &&
        (field.isDatePicker ||
          type === 'date' ||
          type === 'month' ||
          /\b(pick a date|elegir fecha|seleccionar fecha|select a date|choose a date)\b|mm\/yyyy|yyyy-mm/.test(phNorm))
      );
      if (/\b(start|from|begin|inicio|desde)\b/.test(blob)) {
        return isDateLike ? 'eduStartDate' : 'eduStartYear';
      }
      if (/\b(end|to|graduat|finish|fin|hasta|graduacion|final)\b/.test(blob)) {
        return isDateLike ? 'eduEndDate' : 'eduEndYear';
      }
      return null;
    }

    return null;
  }

  function resolveRepeatableFieldValue(kind, profile, field, _options) {
    const ctx = detectRepeatableContext(field);
    if (!ctx) return null;
    const blob = buildSearchBlob(field);
    const lang = detectLanguage(blob);

    const buildLocationAutocompleteResult = (rawLoc, kindName) => {
      const l = (profile && profile.location) || {};
      const trimmed = String(rawLoc || '').trim();
      const baseCity = trimmed || l.city || '';
      if (!baseCity) return null;
      const isDropdownLike = Boolean(field && (field.isCustomSelect || (field.tagName || '').toLowerCase() === 'select'));
      if (!isDropdownLike) {
        return { kind: kindName, value: baseCity };
      }
      const effectiveCountry = lang === 'es' ? (l.countryEs || l.countryEn || '') : (l.countryEn || l.countryEs || '');
      const hasComma = baseCity.includes(',');
      const cityPart = hasComma ? baseCity.split(',')[0].trim() : baseCity;
      const cityWithCountry = !hasComma && effectiveCountry ? `${baseCity}, ${effectiveCountry}` : baseCity;
      const cityWithCountryEn = !hasComma && l.countryEn ? `${baseCity}, ${l.countryEn}` : '';
      const cityWithCountryEs = !hasComma && l.countryEs ? `${baseCity}, ${l.countryEs}` : '';
      const cityWithCountryIso = !hasComma && l.countryIso ? `${baseCity}, ${l.countryIso}` : '';
      return {
        kind: kindName,
        value: baseCity,
        searchTerms: Array.from(new Set([cityPart, cityWithCountry, baseCity].filter(Boolean))),
        optionCandidates: Array.from(new Set([
          cityWithCountry,
          cityWithCountryEn,
          cityWithCountryEs,
          cityWithCountryIso,
          baseCity,
          cityPart,
          !trimmed ? l.state : '',
          !trimmed ? l.province : ''
        ].filter(Boolean)))
      };
    };

    if (ctx.group === 'experience') {
      const list = Array.isArray(profile && profile.experience) ? profile.experience : [];
      const entry = list[ctx.index];
      if (!entry) return null;
      switch (kind) {
        case 'expJobTitle':
          return entry.title
            ? (field && field.isCustomSelect
                ? { kind, value: entry.title, optionCandidates: [entry.title], searchTerms: [entry.title] }
                : { kind, value: entry.title })
            : null;
        case 'expCompany':
          return entry.company
            ? (field && field.isCustomSelect
                ? { kind, value: entry.company, optionCandidates: [entry.company], searchTerms: [entry.company] }
                : { kind, value: entry.company })
            : null;
        case 'expLocation':
          return entry.location ? buildLocationAutocompleteResult(entry.location, kind) : null;
        case 'expCurrent':
          return { kind, checked: Boolean(entry.current), value: entry.current ? (lang === 'es' ? 'Sí' : 'Yes') : 'No' };
        case 'expStartMonth': {
          const cands = buildMonthCandidates(entry.startMonth, lang);
          return cands.length ? { kind, value: cands[0], optionCandidates: cands } : null;
        }
        case 'expStartYear':
          return entry.startYear ? { kind, value: entry.startYear, optionCandidates: [entry.startYear] } : null;
        case 'expStartDate': {
          const formatted = formatRepeatableDate(entry.startMonth, entry.startYear, field);
          return formatted ? { kind, value: formatted } : null;
        }
        case 'expEndMonth': {
          if (entry.current) return null;
          const cands = buildMonthCandidates(entry.endMonth, lang);
          return cands.length ? { kind, value: cands[0], optionCandidates: cands } : null;
        }
        case 'expEndYear':
          if (entry.current) return null;
          return entry.endYear ? { kind, value: entry.endYear, optionCandidates: [entry.endYear] } : null;
        case 'expEndDate': {
          if (entry.current) return null;
          const formatted = formatRepeatableDate(entry.endMonth, entry.endYear, field);
          return formatted ? { kind, value: formatted } : null;
        }
        case 'expDescription':
          return entry.description ? { kind, value: entry.description } : null;
        default:
          return null;
      }
    }

    if (ctx.group === 'education') {
      const list = Array.isArray(profile && profile.education) ? profile.education : [];
      const entry = list[ctx.index];
      if (!entry) return null;
      switch (kind) {
        case 'eduSchool':
          return entry.school
            ? {
                kind,
                value: entry.school,
                optionCandidates: getOptionSynonyms('university', entry.school, lang),
                searchTerms: field && field.isCustomSelect ? [entry.school] : undefined
              }
            : null;
        case 'eduLocation':
          return buildLocationAutocompleteResult(entry.location || '', kind);
        case 'eduDegree':
          return entry.degree
            ? { kind, value: entry.degree, optionCandidates: getOptionSynonyms('highestDegree', entry.degree, lang) }
            : null;
        case 'eduFieldOfStudy':
          return entry.fieldOfStudy
            ? { kind, value: entry.fieldOfStudy, optionCandidates: getOptionSynonyms('fieldOfStudy', entry.fieldOfStudy, lang) }
            : null;
        case 'eduCurrent':
          return { kind, checked: Boolean(entry.current), value: entry.current ? (lang === 'es' ? 'Sí' : 'Yes') : 'No' };
        case 'eduStartYear':
          return entry.startYear ? { kind, value: entry.startYear, optionCandidates: [entry.startYear] } : null;
        case 'eduStartDate': {
          const formatted = formatRepeatableDate(entry.startMonth || '', entry.startYear, field);
          return formatted ? { kind, value: formatted } : null;
        }
        case 'eduEndYear':
          return entry.endYear ? { kind, value: entry.endYear, optionCandidates: [entry.endYear] } : null;
        case 'eduEndDate': {
          if (entry.current) return null;
          const formatted = formatRepeatableDate(entry.endMonth || '', entry.endYear, field);
          return formatted ? { kind, value: formatted } : null;
        }
        case 'eduGpa':
          return entry.gpa ? { kind, value: entry.gpa } : null;
        default:
          return null;
      }
    }

    return null;
  }

  const api = {
    normalizeText,
    detectLanguage,
    buildSearchBlob,
    isDeclarationField,
    isMarketingOptInField,
    formatPhone,
    classifyFieldRaw,
    classifyFileInput,
    classifyUploadControl,
    isMediaOnlyFileAccept,
    extractAttachedDocumentFilename,
    isFileAttachmentActionLabel,
    isAttachedDocumentStatusText,
    detectRepeatableContext,
    classifyRepeatableField,
    resolveRepeatableFieldValue,
    isAtsParsingText,
    shouldCorrectParsedValue,
    CORE_CORRECTION_KINDS,
    isLanguageSubfieldCandidate,
    analyzeWorkAuthSpecificity,
    analyzeFormWorkAuthContext,
    analyzeGeoIdentityContext,
    resolveFormClassifications,
    resolveFieldValue,
    pickBestOption,
    pickOptionForResolved,
    pickOptionForResolvedWithMeta,
    pickMatchingOptions,
    pickOptionsFromGroups
  };

  root.JobAutofillEngine = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);

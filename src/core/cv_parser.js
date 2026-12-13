// Deterministic 100% local CV/Resume parser (PDF, DOCX, TXT) with high-confidence
// bilingual (EN/ES) extraction into JobAutofillProfile patches.
// Zero external dependencies; uses native DecompressionStream in Chrome/Brave and Node.js.

(function (root) {
  'use strict';

  const CALLING_CODE_MAP = {
    '+34': { en: 'Spain', es: 'Espana', iso: 'ES' },
    '+1': { en: 'United States', es: 'Estados Unidos', iso: 'US' },
    '+44': { en: 'United Kingdom', es: 'Reino Unido', iso: 'GB' },
    '+33': { en: 'France', es: 'Francia', iso: 'FR' },
    '+49': { en: 'Germany', es: 'Alemania', iso: 'DE' },
    '+39': { en: 'Italy', es: 'Italia', iso: 'IT' },
    '+351': { en: 'Portugal', es: 'Portugal', iso: 'PT' },
    '+31': { en: 'Netherlands', es: 'Paises Bajos', iso: 'NL' },
    '+41': { en: 'Switzerland', es: 'Suiza', iso: 'CH' },
    '+32': { en: 'Belgium', es: 'Belgica', iso: 'BE' },
    '+353': { en: 'Ireland', es: 'Irlanda', iso: 'IE' },
    '+43': { en: 'Austria', es: 'Austria', iso: 'AT' },
    '+46': { en: 'Sweden', es: 'Suecia', iso: 'SE' },
    '+47': { en: 'Norway', es: 'Noruega', iso: 'NO' },
    '+45': { en: 'Denmark', es: 'Dinamarca', iso: 'DK' },
    '+48': { en: 'Poland', es: 'Polonia', iso: 'PL' },
    '+52': { en: 'Mexico', es: 'Mexico', iso: 'MX' },
    '+54': { en: 'Argentina', es: 'Argentina', iso: 'AR' },
    '+55': { en: 'Brazil', es: 'Brasil', iso: 'BR' },
    '+56': { en: 'Chile', es: 'Chile', iso: 'CL' },
    '+57': { en: 'Colombia', es: 'Colombia', iso: 'CO' },
    '+51': { en: 'Peru', es: 'Peru', iso: 'PE' },
    '+61': { en: 'Australia', es: 'Australia', iso: 'AU' },
    '+81': { en: 'Japan', es: 'Japon', iso: 'JP' },
    '+91': { en: 'India', es: 'India', iso: 'IN' }
  };

  const COUNTRY_ALIASES = [
    { en: 'Spain', es: 'Espana', iso: 'ES', aliases: ['spain', 'espana', 'espa\u00f1a'] },
    { en: 'United Kingdom', es: 'Reino Unido', iso: 'GB', aliases: ['united kingdom', 'uk', 'reino unido', 'great britain', 'england'] },
    { en: 'United States', es: 'Estados Unidos', iso: 'US', aliases: ['united states', 'united states of america', 'usa', 'u.s.a.', 'u.s.', 'estados unidos', 'eeuu'] },
    { en: 'Germany', es: 'Alemania', iso: 'DE', aliases: ['germany', 'alemania', 'deutschland'] },
    { en: 'France', es: 'Francia', iso: 'FR', aliases: ['france', 'francia'] },
    { en: 'Italy', es: 'Italia', iso: 'IT', aliases: ['italy', 'italia'] },
    { en: 'Portugal', es: 'Portugal', iso: 'PT', aliases: ['portugal'] },
    { en: 'Netherlands', es: 'Paises Bajos', iso: 'NL', aliases: ['netherlands', 'the netherlands', 'paises bajos', 'pa\u00edses bajos', 'holanda', 'holland'] },
    { en: 'Switzerland', es: 'Suiza', iso: 'CH', aliases: ['switzerland', 'suiza', 'schweiz', 'suisse'] },
    { en: 'Ireland', es: 'Irlanda', iso: 'IE', aliases: ['ireland', 'irlanda'] },
    { en: 'Belgium', es: 'Belgica', iso: 'BE', aliases: ['belgium', 'belgica', 'b\u00e9lgica'] },
    { en: 'Austria', es: 'Austria', iso: 'AT', aliases: ['austria'] },
    { en: 'Sweden', es: 'Suecia', iso: 'SE', aliases: ['sweden', 'suecia'] },
    { en: 'Norway', es: 'Noruega', iso: 'NO', aliases: ['norway', 'noruega'] },
    { en: 'Denmark', es: 'Dinamarca', iso: 'DK', aliases: ['denmark', 'dinamarca'] },
    { en: 'Poland', es: 'Polonia', iso: 'PL', aliases: ['poland', 'polonia'] },
    { en: 'Canada', es: 'Canada', iso: 'CA', aliases: ['canada', 'canad\u00e1'] },
    { en: 'Mexico', es: 'Mexico', iso: 'MX', aliases: ['mexico', 'm\u00e9xico'] },
    { en: 'Argentina', es: 'Argentina', iso: 'AR', aliases: ['argentina'] },
    { en: 'Colombia', es: 'Colombia', iso: 'CO', aliases: ['colombia'] },
    { en: 'Chile', es: 'Chile', iso: 'CL', aliases: ['chile'] },
    { en: 'Peru', es: 'Peru', iso: 'PE', aliases: ['peru', 'per\u00fa'] },
    { en: 'Brazil', es: 'Brasil', iso: 'BR', aliases: ['brazil', 'brasil'] },
    { en: 'Australia', es: 'Australia', iso: 'AU', aliases: ['australia'] }
  ];

  const MONTH_MAP = {
    jan: '01', january: '01', ene: '01', enero: '01',
    feb: '02', february: '02', febrero: '02',
    mar: '03', march: '03', marzo: '03',
    apr: '04', april: '04', abr: '04', abril: '04',
    may: '05', mayo: '05',
    jun: '06', june: '06', junio: '06',
    jul: '07', july: '07', julio: '07',
    aug: '08', august: '08', ago: '08', agosto: '08',
    sep: '09', sept: '09', september: '09', septiembre: '09', setiembre: '09',
    oct: '10', october: '10', octubre: '10',
    nov: '11', november: '11', noviembre: '11',
    dec: '12', december: '12', dic: '12', diciembre: '12'
  };

  const NAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'da', 'das', 'do', 'dos', 'van', 'von', 'di', 'le', 'y']);
  const COMPOUND_FIRST_STARTERS = new Set([
    'juan', 'jose', 'maria', 'ana', 'luis', 'miguel', 'carlos', 'pedro', 'david',
    'francisco', 'antonio', 'manuel', 'jesus', 'angel', 'jorge', 'victor', 'rosa',
    'carmen', 'laura', 'sofia', 'paula', 'lucia', 'diego', 'javier'
  ]);

  const NON_NAME_WORDS = new Set([
    'curriculum', 'vitae', 'resume', 'cv', 'profile', 'perfil', 'summary', 'resumen',
    'experience', 'experiencia', 'education', 'educacion', 'formacion', 'skills',
    'habilidades', 'languages', 'idiomas', 'contact', 'contacto', 'projects', 'proyectos',
    'engineer', 'ingeniero', 'ingeniera', 'developer', 'desarrollador', 'desarrolladora',
    'scientist', 'cientifico', 'cientifica', 'analyst', 'analista', 'manager', 'director',
    'consultant', 'consultor', 'designer', 'architect', 'arquitecto', 'intern', 'becario',
    'student', 'estudiante', 'software', 'data', 'machine', 'learning', 'senior', 'junior',
    'full', 'stack', 'frontend', 'backend', 'devops', 'product', 'research', 'researcher'
  ]);

  const PORTFOLIO_IGNORED_HOSTS = new Set([
    'linkedin.com', 'github.com', 'gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com',
    'twitter.com', 'x.com', 'facebook.com', 'instagram.com', 'youtube.com', 'tiktok.com',
    'google.com', 'docs.google.com', 'drive.google.com', 'apple.com', 'microsoft.com',
    'adobe.com', 'overleaf.com', 'creativecommons.org', 'w3.org', 'schemas.openxmlformats.org',
    'schemas.microsoft.com', 'purl.org', 'orcid.org', 'doi.org', 'arxiv.org', 'ieee.org',
    'springer.com', 'acm.org', 'example.com'
  ]);

  function stripAccents(str) {
    return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function normLower(str) {
    return stripAccents(str).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function bytesToLatin1(bytes) {
    const chunkSize = 0x8000;
    let out = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return out;
  }

  function decodeUtf8(bytes) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }

  async function inflateBytes(compressedBytes, format) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('DecompressionStream is not supported in this environment.');
    }
    const ds = new DecompressionStream(format);
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();

    const writePromise = writer
      .write(compressedBytes)
      .then(() => writer.close())
      .catch(() => {});

    const chunks = [];
    let total = 0;
    while (true) {
      const res = await reader.read();
      if (res.done) break;
      chunks.push(res.value);
      total += res.value.byteLength;
    }
    await writePromise;

    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }

  // -------------------- DOCX (ZIP + XML) extraction --------------------

  function decodeXmlEntities(str) {
    return String(str || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)));
  }

  function xmlToPlainText(xml) {
    return decodeXmlEntities(
      String(xml || '')
        .replace(/<w:tab\b[^>]*\/>/gi, ' ')
        .replace(/<w:br\b[^>]*\/>/gi, '\n')
        .replace(/<\/w:p>/gi, '\n')
        .replace(/<\/w:tr>/gi, '\n')
        .replace(/<\/w:tc>/gi, ' | ')
        .replace(/<[^>]+>/g, '')
    )
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function readUint16LE(view, offset) {
    return view.getUint16(offset, true);
  }

  function readUint32LE(view, offset) {
    return view.getUint32(offset, true);
  }

  async function extractTextFromDocxBytes(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Find End of Central Directory (EOCD) signature 0x06054b50
    let eocdOffset = -1;
    const minOffset = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minOffset; i--) {
      if (readUint32LE(view, i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) {
      throw new Error('Invalid DOCX/ZIP archive.');
    }

    const totalEntries = readUint16LE(view, eocdOffset + 10);
    const cdOffset = readUint32LE(view, eocdOffset + 16);
    const entries = [];
    let pos = cdOffset;

    for (let i = 0; i < totalEntries && pos + 46 <= bytes.length; i++) {
      if (readUint32LE(view, pos) !== 0x02014b50) break;
      const compressionMethod = readUint16LE(view, pos + 10);
      const compressedSize = readUint32LE(view, pos + 20);
      const nameLen = readUint16LE(view, pos + 28);
      const extraLen = readUint16LE(view, pos + 30);
      const commentLen = readUint16LE(view, pos + 32);
      const localHeaderOffset = readUint32LE(view, pos + 42);
      const name = decodeUtf8(bytes.subarray(pos + 46, pos + 46 + nameLen));
      entries.push({ name, compressionMethod, compressedSize, localHeaderOffset });
      pos += 46 + nameLen + extraLen + commentLen;
    }

    async function readEntryText(entry) {
      const lh = entry.localHeaderOffset;
      if (lh + 30 > bytes.length || readUint32LE(view, lh) !== 0x04034b50) return '';
      const lhNameLen = readUint16LE(view, lh + 26);
      const lhExtraLen = readUint16LE(view, lh + 28);
      const dataStart = lh + 30 + lhNameLen + lhExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + entry.compressedSize);
      if (entry.compressionMethod === 0) {
        return decodeUtf8(slice);
      }
      if (entry.compressionMethod === 8) {
        const inflated = await inflateBytes(slice, 'deflate-raw');
        return decodeUtf8(inflated);
      }
      return '';
    }

    const headerEntries = entries.filter((e) => /^word\/header\d*\.xml$/i.test(e.name));
    const docEntry = entries.find((e) => /^word\/document\.xml$/i.test(e.name));
    const footerEntries = entries.filter((e) => /^word\/footer\d*\.xml$/i.test(e.name));
    const relsEntries = entries.filter((e) => /^word\/_rels\/(document|header\d*|footer\d*)\.xml\.rels$/i.test(e.name));

    const parts = [];
    for (const e of [...headerEntries, ...(docEntry ? [docEntry] : []), ...footerEntries]) {
      const xml = await readEntryText(e);
      const txt = xmlToPlainText(xml);
      if (txt) parts.push(txt);
    }

    const uris = [];
    const targetRe = /Target="((?:https?:\/\/|mailto:)[^"]+)"/gi;
    for (const e of relsEntries) {
      const xml = await readEntryText(e);
      let m;
      while ((m = targetRe.exec(xml)) !== null) {
        uris.push(decodeXmlEntities(m[1]));
      }
    }

    return { text: parts.join('\n'), uris };
  }

  // -------------------- PDF extraction --------------------

  function parsePdfLiteralString(str, startIdx) {
    // startIdx points at '('
    let i = startIdx + 1;
    let depth = 1;
    const bytes = [];
    while (i < str.length && depth > 0) {
      const ch = str[i];
      if (ch === '\\') {
        i++;
        if (i >= str.length) break;
        const esc = str[i];
        if (esc === 'n') { bytes.push(10); i++; }
        else if (esc === 'r') { bytes.push(13); i++; }
        else if (esc === 't') { bytes.push(9); i++; }
        else if (esc === 'b') { bytes.push(8); i++; }
        else if (esc === 'f') { bytes.push(12); i++; }
        else if (esc === '(' || esc === ')' || esc === '\\') { bytes.push(esc.charCodeAt(0)); i++; }
        else if (esc === '\r' || esc === '\n') {
          i++;
          if (esc === '\r' && str[i] === '\n') i++;
        } else if (esc >= '0' && esc <= '7') {
          let oct = esc;
          i++;
          for (let k = 0; k < 2 && i < str.length && str[i] >= '0' && str[i] <= '7'; k++) {
            oct += str[i++];
          }
          bytes.push(parseInt(oct, 8) & 0xff);
        } else {
          bytes.push(esc.charCodeAt(0) & 0xff);
          i++;
        }
      } else if (ch === '(') {
        depth++;
        bytes.push(40);
        i++;
      } else if (ch === ')') {
        depth--;
        if (depth > 0) bytes.push(41);
        i++;
      } else {
        bytes.push(ch.charCodeAt(0) & 0xff);
        i++;
      }
    }
    return { bytes: new Uint8Array(bytes), endIdx: i };
  }

  function decodePdfStringBytes(bytes, cmap) {
    if (!bytes || bytes.length === 0) return '';
    // UTF-16BE BOM
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      let out = '';
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
      }
      return out;
    }
    if (cmap && cmap.size > 0) {
      let mapped = '';
      let hits = 0;
      for (let i = 0; i < bytes.length; i++) {
        const k1 = bytes[i].toString(16).toUpperCase().padStart(2, '0');
        if (cmap.has(k1)) {
          mapped += cmap.get(k1);
          hits++;
        } else {
          mapped += String.fromCharCode(bytes[i]);
        }
      }
      if (hits > 0 && hits >= bytes.length * 0.5) {
        return mapped;
      }
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  }

  function decodeHexToUnicode(hexStr) {
    const clean = hexStr.replace(/\s+/g, '');
    if (!clean) return '';
    if (clean.length % 4 === 0 && clean.length >= 4) {
      let out = '';
      for (let i = 0; i < clean.length; i += 4) {
        const code = parseInt(clean.slice(i, i + 4), 16);
        if (code > 0) out += String.fromCharCode(code);
      }
      return out;
    }
    let out = '';
    for (let i = 0; i + 1 < clean.length; i += 2) {
      const code = parseInt(clean.slice(i, i + 2), 16);
      if (code > 0) out += String.fromCharCode(code);
    }
    return out;
  }

  function decodePdfHexString(hexContent, cmap) {
    const clean = hexContent.replace(/\s+/g, '').toUpperCase();
    if (!clean) return '';
    if (clean.startsWith('FEFF') && clean.length >= 8) {
      return decodeHexToUnicode(clean.slice(4));
    }
    if (cmap && cmap.size > 0) {
      // Try 4-hex-digit (2-byte CID) then 2-hex-digit (1-byte)
      if (clean.length % 4 === 0) {
        let out4 = '';
        let hits4 = 0;
        const total4 = clean.length / 4;
        for (let i = 0; i < clean.length; i += 4) {
          const key = clean.slice(i, i + 4);
          if (cmap.has(key)) {
            out4 += cmap.get(key);
            hits4++;
          }
        }
        if (hits4 > 0 && hits4 >= total4 * 0.5) return out4;
      }
      if (clean.length % 2 === 0) {
        let out2 = '';
        let hits2 = 0;
        const total2 = clean.length / 2;
        for (let i = 0; i < clean.length; i += 2) {
          const key = clean.slice(i, i + 2);
          if (cmap.has(key)) {
            out2 += cmap.get(key);
            hits2++;
          }
        }
        if (hits2 > 0 && hits2 >= total2 * 0.5) return out2;
      }
    }
    // Fallback ASCII/Latin-1 bytes
    let out = '';
    for (let i = 0; i + 1 < clean.length; i += 2) {
      const code = parseInt(clean.slice(i, i + 2), 16);
      if (code >= 32 && code <= 255) out += String.fromCharCode(code);
    }
    return out;
  }

  function parseCMapInto(text, cmap) {
    const bfcharBlocks = text.match(/beginbfchar[\s\S]*?endbfchar/g) || [];
    for (const block of bfcharBlocks) {
      const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
      let m;
      while ((m = pairRe.exec(block)) !== null) {
        const key = m[1].toUpperCase();
        const val = decodeHexToUnicode(m[2]);
        if (val) cmap.set(key, val);
      }
    }

    const bfrangeBlocks = text.match(/beginbfrange[\s\S]*?endbfrange/g) || [];
    for (const block of bfrangeBlocks) {
      const rangeRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]+)>|\[([^\]]+)\])/g;
      let m;
      while ((m = rangeRe.exec(block)) !== null) {
        const start = parseInt(m[1], 16);
        const end = parseInt(m[2], 16);
        const keyLen = m[1].length;
        if (end < start || end - start > 512) continue;
        if (m[4]) {
          let dst = parseInt(m[4], 16);
          for (let code = start; code <= end; code++, dst++) {
            const key = code.toString(16).toUpperCase().padStart(keyLen, '0');
            cmap.set(key, String.fromCharCode(dst));
          }
        } else if (m[5]) {
          const hexItems = m[5].match(/<([0-9a-fA-F]+)>/g) || [];
          for (let idx = 0; idx < hexItems.length && start + idx <= end; idx++) {
            const key = (start + idx).toString(16).toUpperCase().padStart(keyLen, '0');
            const val = decodeHexToUnicode(hexItems[idx].slice(1, -1));
            if (val) cmap.set(key, val);
          }
        }
      }
    }
  }

  function extractTextFromPdfContentStream(streamText, cmap) {
    const out = [];
    const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
    let blockMatch;

    while ((blockMatch = btRe.exec(streamText)) !== null) {
      const block = blockMatch[1];
      let i = 0;
      let lastY = null;
      const numStack = [];
      let blockBuf = '';

      while (i < block.length) {
        const ch = block[i];
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
          i++;
          continue;
        }
        if (ch === '%') {
          while (i < block.length && block[i] !== '\n' && block[i] !== '\r') i++;
          continue;
        }
        if (ch === '(') {
          const parsed = parsePdfLiteralString(block, i);
          i = parsed.endIdx;
          const decoded = decodePdfStringBytes(parsed.bytes, cmap);
          // Peek operator after whitespace
          let j = i;
          while (j < block.length && /\s/.test(block[j])) j++;
          if (block.slice(j, j + 2) === 'Tj') {
            blockBuf += decoded;
            i = j + 2;
          } else if (block[j] === "'" || block[j] === '"') {
            blockBuf += '\n' + decoded;
            i = j + 1;
          }
          numStack.length = 0;
          continue;
        }
        if (ch === '<' && block[i + 1] !== '<') {
          const close = block.indexOf('>', i + 1);
          if (close === -1) break;
          const decoded = decodePdfHexString(block.slice(i + 1, close), cmap);
          i = close + 1;
          let j = i;
          while (j < block.length && /\s/.test(block[j])) j++;
          if (block.slice(j, j + 2) === 'Tj') {
            blockBuf += decoded;
            i = j + 2;
          } else if (block[j] === "'" || block[j] === '"') {
            blockBuf += '\n' + decoded;
            i = j + 1;
          }
          numStack.length = 0;
          continue;
        }
        if (ch === '[') {
          // TJ array
          i++;
          let arrText = '';
          while (i < block.length && block[i] !== ']') {
            const c = block[i];
            if (c === '(') {
              const parsed = parsePdfLiteralString(block, i);
              arrText += decodePdfStringBytes(parsed.bytes, cmap);
              i = parsed.endIdx;
            } else if (c === '<' && block[i + 1] !== '<') {
              const close = block.indexOf('>', i + 1);
              if (close === -1) break;
              arrText += decodePdfHexString(block.slice(i + 1, close), cmap);
              i = close + 1;
            } else if (c === '-' || c === '+' || (c >= '0' && c <= '9') || c === '.') {
              let startN = i;
              i++;
              while (i < block.length && /[0-9.]/.test(block[i])) i++;
              const num = parseFloat(block.slice(startN, i));
              if (Number.isFinite(num) && num < -120 && !arrText.endsWith(' ')) {
                arrText += ' ';
              }
            } else {
              i++;
            }
          }
          if (block[i] === ']') i++;
          let j = i;
          while (j < block.length && /\s/.test(block[j])) j++;
          if (block.slice(j, j + 2) === 'TJ') {
            blockBuf += arrText;
            i = j + 2;
          }
          numStack.length = 0;
          continue;
        }

        // Number or operator token
        let start = i;
        while (i < block.length && !/[\s()<>[\]/%]/.test(block[i])) i++;
        if (i === start) {
          i++;
          continue;
        }
        const tok = block.slice(start, i);
        if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(tok)) {
          numStack.push(parseFloat(tok));
          continue;
        }

        if (tok === 'T*') {
          blockBuf += '\n';
        } else if (tok === 'Td' || tok === 'TD') {
          const ty = numStack.length >= 1 ? numStack[numStack.length - 1] : 0;
          const tx = numStack.length >= 2 ? numStack[numStack.length - 2] : 0;
          if (Math.abs(ty) > 2) {
            blockBuf += '\n';
          } else if (Math.abs(tx) > 10 && blockBuf && !blockBuf.endsWith(' ') && !blockBuf.endsWith('\n')) {
            blockBuf += ' ';
          }
        } else if (tok === 'Tm' && numStack.length >= 6) {
          const curY = numStack[numStack.length - 1];
          if (lastY !== null && Math.abs(curY - lastY) > 3) {
            blockBuf += '\n';
          } else if (lastY !== null && blockBuf && !blockBuf.endsWith(' ') && !blockBuf.endsWith('\n')) {
            blockBuf += ' ';
          }
          lastY = curY;
        }
        numStack.length = 0;
      }

      if (blockBuf.trim()) {
        out.push(blockBuf.trim());
      }
    }

    return out.join('\n');
  }

  function extractPdfUrisFromRaw(rawText) {
    const uris = [];
    const seen = new Set();
    const literalRe = /\/URI\s*\(([^)]{4,400})\)/g;
    let m;
    while ((m = literalRe.exec(rawText)) !== null) {
      const uri = m[1].replace(/\\([()\\])/g, '$1').trim();
      if (uri && !seen.has(uri)) {
        seen.add(uri);
        uris.push(uri);
      }
    }
    const hexRe = /\/URI\s*<([0-9a-fA-F\s]{8,800})>/g;
    while ((m = hexRe.exec(rawText)) !== null) {
      const uri = decodePdfHexString(m[1], null).trim();
      if (uri && !seen.has(uri)) {
        seen.add(uri);
        uris.push(uri);
      }
    }
    return uris;
  }

  async function extractTextFromPdfBytes(bytes) {
    const raw = bytesToLatin1(bytes);
    const uris = extractPdfUrisFromRaw(raw);
    const cmap = new Map();
    const contentStreams = [];

    const streamToken = 'stream';
    const endToken = 'endstream';
    let pos = 0;

    while (pos < raw.length) {
      const sIdx = raw.indexOf(streamToken, pos);
      if (sIdx === -1) break;
      // Ensure token boundary before 'stream'
      const prevCh = sIdx > 0 ? raw[sIdx - 1] : '\n';
      if (/[a-zA-Z0-9_]/.test(prevCh)) {
        pos = sIdx + streamToken.length;
        continue;
      }
      let dataStart = sIdx + streamToken.length;
      if (raw[dataStart] === '\r' && raw[dataStart + 1] === '\n') {
        dataStart += 2;
      } else if (raw[dataStart] === '\n' || raw[dataStart] === '\r') {
        dataStart += 1;
      } else {
        pos = sIdx + streamToken.length;
        continue;
      }

      const eIdx = raw.indexOf(endToken, dataStart);
      if (eIdx === -1) break;

      const dictWindow = raw.slice(Math.max(0, sIdx - 800), sIdx);
      const isImage = /\/Subtype\s*\/Image\b/.test(dictWindow);
      const isFlate = /\/FlateDecode\b/.test(dictWindow);

      if (!isImage) {
        let dataEnd = eIdx;
        if (dataEnd > dataStart && raw[dataEnd - 1] === '\n') dataEnd--;
        if (dataEnd > dataStart && raw[dataEnd - 1] === '\r') dataEnd--;

        const slice = bytes.subarray(dataStart, dataEnd);
        let decodedStream = '';
        if (isFlate) {
          try {
            const inflated = await inflateBytes(slice, 'deflate');
            decodedStream = bytesToLatin1(inflated);
          } catch (_e1) {
            try {
              const inflatedRaw = await inflateBytes(slice, 'deflate-raw');
              decodedStream = bytesToLatin1(inflatedRaw);
            } catch (_e2) {
              decodedStream = '';
            }
          }
        } else {
          decodedStream = bytesToLatin1(slice);
        }

        if (decodedStream) {
          if (/beginbfchar|beginbfrange/.test(decodedStream)) {
            parseCMapInto(decodedStream, cmap);
          }
          if (/\bBT\b[\s\S]*?\bET\b/.test(decodedStream)) {
            contentStreams.push(decodedStream);
          }
          if (/\/URI\s*[<(]/.test(decodedStream)) {
            for (const u of extractPdfUrisFromRaw(decodedStream)) {
              if (!uris.includes(u)) uris.push(u);
            }
          }
        }
      }

      pos = eIdx + endToken.length;
    }

    const textParts = [];
    for (const cs of contentStreams) {
      const extracted = extractTextFromPdfContentStream(cs, cmap);
      if (extracted) textParts.push(extracted);
    }

    const cleaned = textParts
      .join('\n')
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return { text: cleaned, uris };
  }

  async function extractTextFromResumeFile(bytesInput, filename, mimeType) {
    const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
    const lowerName = String(filename || '').toLowerCase();
    const lowerMime = String(mimeType || '').toLowerCase();

    if (lowerName.endsWith('.txt') || lowerMime === 'text/plain') {
      return { text: decodeUtf8(bytes), uris: [] };
    }
    if (
      lowerName.endsWith('.docx') ||
      lowerMime.includes('wordprocessingml.document') ||
      (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)
    ) {
      return await extractTextFromDocxBytes(bytes);
    }
    if (
      lowerName.endsWith('.pdf') ||
      lowerMime.includes('pdf') ||
      (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)
    ) {
      return await extractTextFromPdfBytes(bytes);
    }

    // Fallback plain text
    return { text: decodeUtf8(bytes), uris: [] };
  }

  // -------------------- High-confidence ATS field extraction --------------------

  function toTitleCaseWord(word) {
    const lower = word.toLowerCase();
    if (NAME_PARTICLES.has(lower)) return lower;
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }

  function normalizeNameCasing(tokens) {
    const allUpper = tokens.every((t) => t === t.toUpperCase() && /[A-Z\u00c0-\u00de]/.test(t));
    if (!allUpper) return tokens;
    return tokens.map((t, idx) => (idx === 0 ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : toTitleCaseWord(t)));
  }

  function extractName(lines) {
    const topLines = lines.slice(0, 7);
    const wordRe = /^[A-Za-z\u00c0-\u00ff][A-Za-z\u00c0-\u00ff'-]*\.?$/;

    for (const rawLine of topLines) {
      const clean = rawLine.replace(/^[\s|*\u2022\u00b7-]+|[\s|*\u2022\u00b7-]+$/g, '').trim();
      if (!clean || clean.length < 4 || clean.length > 60) continue;
      if (/[@:/\\0-9]/.test(clean)) continue;
      if (/[|\u2022\u00b7,;]/.test(clean)) continue;

      const tokens = clean.split(/\s+/).filter(Boolean);
      if (tokens.length < 2 || tokens.length > 4) continue;
      if (!tokens.every((t) => wordRe.test(t))) continue;

      const lowerTokens = tokens.map((t) => normLower(t.replace(/\.$/, '')));
      if (lowerTokens.some((lt) => NON_NAME_WORDS.has(lt))) continue;

      // Require at least 2 capitalized words (ignoring particles)
      const capCount = tokens.filter((t) => {
        const lt = normLower(t);
        if (NAME_PARTICLES.has(lt)) return false;
        return /^[A-Z\u00c0-\u00de]/.test(t);
      }).length;
      if (capCount < 2) continue;

      const normTokens = normalizeNameCasing(tokens);
      if (normTokens.length === 2) {
        return { firstName: normTokens[0], middleName: '', firstSurname: normTokens[1], secondSurname: '' };
      }
      if (normTokens.length === 3) {
        if (/^[A-Za-z]\.?$/.test(normTokens[1])) {
          return {
            firstName: normTokens[0],
            middleName: normTokens[1].replace(/\.$/, ''),
            firstSurname: normTokens[2],
            secondSurname: ''
          };
        }
        if (NAME_PARTICLES.has(normLower(normTokens[1]))) {
          return {
            firstName: normTokens[0],
            middleName: '',
            firstSurname: `${normTokens[1]} ${normTokens[2]}`,
            secondSurname: ''
          };
        }
        return {
          firstName: normTokens[0],
          middleName: '',
          firstSurname: normTokens[1],
          secondSurname: normTokens[2]
        };
      }
      // 4 tokens
      if (NAME_PARTICLES.has(normLower(normTokens[1])) && NAME_PARTICLES.has(normLower(normTokens[2]))) {
        // e.g. Alex de la Cruz
        return {
          firstName: normTokens[0],
          middleName: '',
          firstSurname: `${normTokens[1]} ${normTokens[2]} ${normTokens[3]}`,
          secondSurname: ''
        };
      }
      if (COMPOUND_FIRST_STARTERS.has(normLower(normTokens[0]))) {
        return {
          firstName: `${normTokens[0]} ${normTokens[1]}`,
          middleName: '',
          firstSurname: normTokens[2],
          secondSurname: normTokens[3]
        };
      }
      return {
        firstName: normTokens[0],
        middleName: '',
        firstSurname: normTokens[1],
        secondSurname: `${normTokens[2]} ${normTokens[3]}`
      };
    }

    return null;
  }

  function extractEmail(text, uris) {
    for (const u of uris || []) {
      const m = /^mailto:([^\s?]+)/i.exec(String(u || '').trim());
      if (m && m[1] && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(m[1])) {
        return m[1].trim();
      }
    }
    const emailRe = /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g;
    const matches = [];
    let m;
    while ((m = emailRe.exec(text)) !== null) {
      matches.push(m[1]);
    }
    if (matches.length === 0) return '';
    return matches[0];
  }

  function normalizeUrlCandidate(raw) {
    let s = String(raw || '').trim().replace(/[),.;:]+$/, '');
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) {
      s = 'https://' + s;
    }
    try {
      const u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.href.replace(/\/+$/, '');
    } catch (_err) {
      return '';
    }
  }

  function extractUrls(text, lines, uris) {
    const out = { linkedin: '', github: '', portfolio: '' };
    const candidates = [];

    for (const u of uris || []) {
      if (/^https?:\/\//i.test(String(u || '').trim())) {
        candidates.push({ url: String(u).trim(), fromHeader: true });
      }
    }

    const headerText = lines.slice(0, 18).join('\n');
    const urlRe = /\b((?:https?:\/\/)?(?:www\.)?(?:linkedin\.com\/in\/[a-zA-Z0-9._%-]+|github\.com\/[a-zA-Z0-9-]+(?:\/[a-zA-Z0-9._-]+)?|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.(?:com|dev|io|es|org|net|me|co|ai|tech|app|eu|uk)(?:\/[^\s|,;)"]*)?))/gi;

    let m;
    while ((m = urlRe.exec(headerText)) !== null) {
      const raw = m[1];
      if (m.index > 0 && /[@.\w]/.test(headerText[m.index - 1])) continue;
      candidates.push({ url: raw, fromHeader: true });
    }
    while ((m = urlRe.exec(text)) !== null) {
      const raw = m[1];
      if (m.index > 0 && /[@.\w]/.test(text[m.index - 1])) continue;
      candidates.push({ url: raw, fromHeader: false });
    }

    const githubReserved = new Set(['features', 'topics', 'about', 'pricing', 'enterprise', 'login', 'join', 'explore', 'marketplace', 'sponsors']);

    for (const item of candidates) {
      const normalized = normalizeUrlCandidate(item.url);
      if (!normalized) continue;
      let parsed;
      try {
        parsed = new URL(normalized);
      } catch (_err) {
        continue;
      }
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const pathParts = parsed.pathname.split('/').filter(Boolean);

      if (!out.linkedin && host === 'linkedin.com' && pathParts[0] === 'in' && pathParts[1]) {
        out.linkedin = `https://www.linkedin.com/in/${pathParts[1]}`;
        continue;
      }
      if (!out.github && host === 'github.com' && pathParts[0] && !githubReserved.has(pathParts[0].toLowerCase())) {
        out.github = `https://github.com/${pathParts[0]}`;
        continue;
      }
      if (!out.portfolio && item.fromHeader && !PORTFOLIO_IGNORED_HOSTS.has(host) && !host.endsWith('.linkedin.com')) {
        out.portfolio = normalized;
      }
    }

    return out;
  }

  function extractPhone(lines) {
    const topLines = lines.slice(0, 16);
    const intlRe = /(\+\d{1,3})[\s().-]*(\d[\d\s().-]{6,14}\d)/;
    const labeledRe = /(?:phone|tel(?:efono|ephone)?|movil|mobile|cel(?:ular)?)\s*[:\-]?\s*(\+?\d[\d\s().-]{7,15}\d)/i;

    for (const line of topLines) {
      const m = intlRe.exec(line);
      if (m) {
        const rawCode = m[1];
        const digits = m[2].replace(/\D/g, '');
        if (digits.length >= 7 && digits.length <= 12) {
          // Match longest calling code prefix (3, 2, 1 digits)
          let code = rawCode;
          let localDigits = digits;
          if (!CALLING_CODE_MAP[code] && code.length > 2) {
            const c2 = code.slice(0, 3);
            const c1 = code.slice(0, 2);
            if (CALLING_CODE_MAP[c2]) {
              localDigits = code.slice(3) + digits;
              code = c2;
            } else if (CALLING_CODE_MAP[c1]) {
              localDigits = code.slice(2) + digits;
              code = c1;
            }
          }
          const meta = CALLING_CODE_MAP[code] || null;
          return {
            phoneCountryCode: code,
            phoneNumber: localDigits,
            phoneCountryNameEn: meta ? meta.en : '',
            phoneCountryNameEs: meta ? meta.es : ''
          };
        }
      }
    }

    for (const line of topLines) {
      const m = labeledRe.exec(line);
      if (m) {
        const raw = m[1].trim();
        if (raw.startsWith('+')) continue;
        const digits = raw.replace(/\D/g, '');
        if (digits.length >= 8 && digits.length <= 12) {
          return {
            phoneCountryCode: '',
            phoneNumber: digits,
            phoneCountryNameEn: '',
            phoneCountryNameEs: ''
          };
        }
      }
    }

    return null;
  }

  function findCountryMatch(token) {
    const low = normLower(token);
    if (!low) return null;
    for (const c of COUNTRY_ALIASES) {
      if (c.aliases.includes(low)) return c;
    }
    return null;
  }

  function extractLocation(lines) {
    const topLines = lines.slice(0, 15);
    const invalidCityWords = new Set(['remote', 'remoto', 'hybrid', 'hibrido', 'onsite', 'presencial', 'email', 'phone', 'tel', 'linkedin', 'github', 'portfolio', 'location', 'ubicacion', 'address', 'direccion']);

    for (const rawLine of topLines) {
      const segments = rawLine.split(/[|\u2022\u00b7;]+/);
      for (let seg of segments) {
        seg = seg.replace(/^(?:location|ubicacion|ubicaci\u00f3n|address|direccion|direcci\u00f3n|residence|residencia)\s*[:\-]\s*/i, '').trim();
        if (!seg || seg.length > 80 || /[@/]/.test(seg)) continue;

        const commaParts = seg.split(',').map((p) => p.trim()).filter(Boolean);
        if (commaParts.length >= 2) {
          const lastCountry = findCountryMatch(commaParts[commaParts.length - 1]);
          if (lastCountry) {
            let cityRaw = commaParts[0];
            let postalCode = '';
            const zipMatch = /^(\d{4,6})\s+(.+)$/.exec(cityRaw);
            if (zipMatch) {
              postalCode = zipMatch[1];
              cityRaw = zipMatch[2].trim();
            }
            const cleanCity = cityRaw.replace(/^(?:remote\s*[-/]\s*|remoto\s*[-/]\s*)/i, '').trim();
            const cityLow = normLower(cleanCity);
            const validCity =
              cleanCity &&
              cleanCity.length >= 2 &&
              cleanCity.length <= 40 &&
              !/\d/.test(cleanCity) &&
              !invalidCityWords.has(cityLow);

            const state = commaParts.length === 3 && commaParts[1].length <= 30 && !/\d/.test(commaParts[1])
              ? commaParts[1]
              : '';

            return {
              city: validCity ? cleanCity : '',
              state,
              postalCode,
              countryEn: lastCountry.en,
              countryEs: lastCountry.es,
              countryIso: lastCountry.iso
            };
          }
        }
      }
    }
    return null;
  }

  function splitSections(lines) {
    const sections = { header: [], experience: [], education: [], languages: [], other: [] };
    let current = 'header';

    const headerMatchers = [
      { key: 'experience', re: /^(?:work\s+experience|professional\s+experience|experience|employment(?:\s+history)?|career\s+history|experiencia(?:\s+laboral|\s+profesional)?)$/i },
      { key: 'education', re: /^(?:education|academic\s+background|academic\s+qualifications|educacion|formacion(?:\s+academica)?|estudios)$/i },
      { key: 'languages', re: /^(?:languages?|idiomas?)$/i },
      { key: 'other', re: /^(?:skills|technical\s+skills|habilidades|competencias|projects|proyectos|certifications?|certificaciones?|awards?|premios?|publications?|publicaciones?|summary|profile|about\s+me|resumen|perfil|volunteer|voluntariado|interests|intereses)$/i }
    ];

    for (const line of lines) {
      const cleanedHeading = normLower(line.replace(/[:_\-=\u2022|]+/g, ' ').trim());
      if (cleanedHeading.length >= 4 && cleanedHeading.length <= 42) {
        let matchedKey = null;
        for (const hm of headerMatchers) {
          if (hm.re.test(cleanedHeading)) {
            matchedKey = hm.key;
            break;
          }
        }
        if (matchedKey) {
          current = matchedKey;
          continue;
        }
      }
      sections[current].push(line);
    }

    return sections;
  }

  function normalizeLanguageLevel(rawLevel) {
    const low = normLower(rawLevel);
    if (!low) return '';
    const cefr = /\b(c2|c1|b2|b1|a2|a1)\b/i.exec(low);
    if (/\b(native|nativo|nativa|mother\s+tongue|lengua\s+materna|bilingual|bilingue)\b/.test(low)) {
      return 'Native';
    }
    if (cefr) return cefr[1].toUpperCase();
    if (/\b(fluent|fluido|fluida|full\s+professional|proficiency|cpe)\b/.test(low)) return 'C2';
    if (/\b(advanced|avanzado|avanzada|professional|profesional|cae|ielts\s*(?:7|8|9))\b/.test(low)) return 'C1';
    if (/\b(upper[\s-]?intermediate|intermedio[\s-]?alto|fce)\b/.test(low)) return 'B2';
    if (/\b(intermediate|intermedio|intermedia|working\s+proficiency)\b/.test(low)) return 'B1';
    if (/\b(basic|basico|basica|elementary|beginner|principiante)\b/.test(low)) return 'A2';
    return '';
  }

  function extractLanguages(sections, allLines) {
    const out = { englishLevel: '', spanishLevel: '' };
    const pool = sections.languages.length > 0 ? sections.languages : allLines;

    const engRe = /\b(?:english|ingles|ingl\u00e9s)\b\s*(?:[:\-|]|\()\s*([^|,;\n)]+)/i;
    const espRe = /\b(?:spanish|espanol|espa\u00f1ol|castellano)\b\s*(?:[:\-|]|\()\s*([^|,;\n)]+)/i;

    for (const line of pool) {
      if (!out.englishLevel) {
        const m = engRe.exec(line);
        if (m) {
          const lvl = normalizeLanguageLevel(m[1]);
          if (lvl) out.englishLevel = lvl;
        }
      }
      if (!out.spanishLevel) {
        const m = espRe.exec(line);
        if (m) {
          const lvl = normalizeLanguageLevel(m[1]);
          if (lvl) out.spanishLevel = lvl;
        }
      }
    }

    return out;
  }

  function classifyDegreeCode(text) {
    const low = normLower(text);
    if (/\b(ph\.?d|doctorate|doctorado|doctoral)\b/.test(low)) return 'phd';
    if (/\b(master|m\.?sc|m\.?s\.|m\.?a\.|m\.?eng|mba|postgraduate|posgrado|maestria)\b/.test(low)) return 'masters';
    if (/\b(bachelor|b\.?sc|b\.?s\.|b\.?a\.|b\.?eng|grado|licenciatura|ingenieria|doble\s+grado)\b/.test(low)) return 'bachelors';
    if (/\b(high\s+school|bachillerato)\b/.test(low)) return 'high_school';
    return '';
  }

  function degreeRank(code) {
    if (code === 'phd') return 4;
    if (code === 'masters') return 3;
    if (code === 'bachelors') return 2;
    if (code === 'high_school') return 1;
    return 0;
  }

  function extractFieldOfStudy(line) {
    const m = /\b(?:in|en|of|de)\s+([A-Za-z\u00c0-\u00ff][A-Za-z\u00c0-\u00ff\s&/+-]{2,60})/i.exec(line);
    if (!m) return '';
    return m[1]
      .replace(/\s*(?:[-|,(]|\b(?:19|20)\d{2}\b).*$/, '')
      .trim();
  }

  function parseDateRange(text) {
    // Supports: "Sep 2024 - Present", "09/2023 - 06/2025", "2021 - 2025", "Expected 2027"
    const presentRe = /\b(present|current|now|actualidad|actual|presente|en\s+curso|ongoing)\b/i;
    const expectedRe = /\b(expected|previsto|prevista|estimated|en\s+curso)\b/i;

    const monthNames = Object.keys(MONTH_MAP).join('|');
    const fullRe = new RegExp(
      `(?:(${monthNames})\\.?\\s+)?((?:19|20)\\d{2})\\s*(?:[-\\u2013\\u2014]|to|a)\\s*(?:(${monthNames})\\.?\\s+)?((?:19|20)\\d{2}|present|current|now|actualidad|actual|presente|ongoing)`,
      'i'
    );
    const m = fullRe.exec(text);
    if (m) {
      const startMonth = m[1] ? MONTH_MAP[m[1].toLowerCase()] || '' : '';
      const startYear = m[2];
      const isCurrent = presentRe.test(m[4]);
      const endMonth = !isCurrent && m[3] ? MONTH_MAP[m[3].toLowerCase()] || '' : '';
      const endYear = isCurrent ? '' : m[4];
      return {
        startMonth,
        startYear,
        endMonth,
        endYear,
        current: isCurrent,
        expected: expectedRe.test(text),
        rawMatch: m[0]
      };
    }

    const slashRe = /\b(\d{1,2})\/((?:19|20)\d{2})\s*(?:[-\u2013\u2014]|to|a)\s*(?:(\d{1,2})\/((?:19|20)\d{2})|(present|current|actualidad|actual))/i;
    const sm = slashRe.exec(text);
    if (sm) {
      const isCurrent = Boolean(sm[5]);
      return {
        startMonth: sm[1].padStart(2, '0'),
        startYear: sm[2],
        endMonth: isCurrent ? '' : sm[3].padStart(2, '0'),
        endYear: isCurrent ? '' : sm[4],
        current: isCurrent,
        expected: expectedRe.test(text),
        rawMatch: sm[0]
      };
    }

    const expYear = /\b(?:expected|previsto|graduation|graduacion)\s*[:\-]?\s*(?:[a-z]+\s+)?((?:19|20)\d{2})\b/i.exec(text);
    if (expYear) {
      return {
        startMonth: '',
        startYear: '',
        endMonth: '',
        endYear: expYear[1],
        current: false,
        expected: true,
        rawMatch: expYear[0]
      };
    }

    return null;
  }

  function isSchoolLine(line) {
    return /\b(university|universidad|institute|instituto|college|school|escuela|polytechnic|politecnica|facultad|academy|academia|mit|eth|ucl|uc3m|upm|uam|ucm|upc)\b/i.test(normLower(line));
  }

  function extractEducation(eduLines) {
    const entries = [];
    const currentYear = new Date().getFullYear();

    let current = null;
    const flush = () => {
      if (current && (current.school || current.degree)) {
        entries.push(current);
      }
      current = null;
    };

    for (const rawLine of eduLines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^[-*\u2022\u00b7]\s*/.test(line)) {
        // Bullet line: only extract explicit GPA if present
        if (current && !current.gpa) {
          const gpaM = /\b(?:gpa|nota\s+media|grade)\s*[:\-]?\s*(\d(?:[.,]\d{1,2})?(?:\s*\/\s*(?:4(?:\.0)?|10(?:\.0)?|5(?:\.0)?))?)/i.exec(line);
          if (gpaM) current.gpa = gpaM[1].replace(/\s+/g, '');
        }
        continue;
      }

      const degCode = classifyDegreeCode(line);
      const hasSchool = isSchoolLine(line);
      const dateInfo = parseDateRange(line);

      if (degCode || hasSchool) {
        const cleanText = dateInfo ? line.replace(dateInfo.rawMatch, '').replace(/[|,;\-\u2013\u2014\s]+$/g, '').trim() : line;

        if (!current || (degCode && current.degree) || (hasSchool && current.school && !degCode)) {
          flush();
          current = {
            school: '',
            degree: '',
            fieldOfStudy: '',
            startYear: '',
            endYear: '',
            gpa: '',
            inProgress: false
          };
        }

        if (hasSchool && degCode) {
          // Both on same line, e.g. "BSc in Computer Science - University of Example"
          const parts = cleanText.split(/\s*(?:\||\u2014|\u2013| - |,)\s*/);
          const schoolPart = parts.find((p) => isSchoolLine(p)) || '';
          const degPart = parts.find((p) => classifyDegreeCode(p)) || cleanText;
          if (!current.school && schoolPart) current.school = schoolPart.trim();
          if (!current.degree) current.degree = degCode;
          if (!current.fieldOfStudy) current.fieldOfStudy = extractFieldOfStudy(degPart);
        } else if (hasSchool) {
          const parts = cleanText.split(/\s*(?:\||\u2014|\u2013| - )\s*/);
          const schoolPart = parts.find((p) => isSchoolLine(p)) || cleanText;
          if (!current.school) current.school = schoolPart.replace(/,\s*[A-Za-z\s]+$/, '').trim();
        } else if (degCode) {
          if (!current.degree) current.degree = degCode;
          if (!current.fieldOfStudy) current.fieldOfStudy = extractFieldOfStudy(cleanText);
        }

        if (dateInfo) {
          if (dateInfo.startYear && !current.startYear) current.startYear = dateInfo.startYear;
          if (dateInfo.endYear && !current.endYear) current.endYear = dateInfo.endYear;
          if (dateInfo.current || dateInfo.expected || (dateInfo.endYear && Number(dateInfo.endYear) > currentYear)) {
            current.inProgress = true;
          }
        }

        const gpaM = /\b(?:gpa|nota\s+media)\s*[:\-]?\s*(\d(?:[.,]\d{1,2})?(?:\s*\/\s*(?:4(?:\.0)?|10(?:\.0)?|5(?:\.0)?))?)/i.exec(line);
        if (gpaM && !current.gpa) current.gpa = gpaM[1].replace(/\s+/g, '');
      } else if (current && dateInfo && !current.startYear && !current.endYear) {
        current.startYear = dateInfo.startYear;
        current.endYear = dateInfo.endYear;
        if (dateInfo.current || dateInfo.expected || (dateInfo.endYear && Number(dateInfo.endYear) > currentYear)) {
          current.inProgress = true;
        }
      }
    }
    flush();

    return entries.slice(0, 5);
  }

  function extractExperience(expLines) {
    const entries = [];
    for (let i = 0; i < expLines.length; i++) {
      const line = expLines[i].trim();
      if (!line || /^[-*\u2022\u00b7]\s*/.test(line)) continue;
      const dateInfo = parseDateRange(line);
      if (!dateInfo) continue;

      const withoutDate = line.replace(dateInfo.rawMatch, '').replace(/[|,;\-\u2013\u2014\s]+$/g, '').replace(/^[|,;\-\u2013\u2014\s]+/g, '').trim();
      let title = '';
      let company = '';
      let location = '';

      const splitHeader = (txt) => {
        const atM = /^(.+?)\s+(?:at|en)\s+(.+)$/i.exec(txt);
        if (atM) return { a: atM[1].trim(), b: atM[2].trim() };
        const sepParts = txt.split(/\s*(?:\||\u2014|\u2013| - )\s*/).map((s) => s.trim()).filter(Boolean);
        if (sepParts.length >= 2) {
          return { a: sepParts[0], b: sepParts[1], c: sepParts[2] || '' };
        }
        return { a: txt, b: '' };
      };

      if (withoutDate) {
        const sp = splitHeader(withoutDate);
        title = sp.a;
        company = sp.b;
        location = sp.c || '';
      }

      // If only one piece on the date line, check previous non-bullet line or next non-bullet line
      if (!company && i > 0) {
        const prev = expLines[i - 1].trim();
        if (prev && !/^[-*\u2022\u00b7]\s*/.test(prev) && !parseDateRange(prev) && prev.length <= 90) {
          if (!title) {
            const sp = splitHeader(prev);
            title = sp.a;
            company = sp.b;
          } else {
            company = title;
            title = prev;
          }
        }
      }
      if (!company && i + 1 < expLines.length) {
        const next = expLines[i + 1].trim();
        if (next && !/^[-*\u2022\u00b7]\s*/.test(next) && !parseDateRange(next) && next.length <= 90) {
          company = next;
        }
      }

      if (title || company) {
        entries.push({
          company,
          title,
          location,
          startMonth: dateInfo.startMonth,
          startYear: dateInfo.startYear,
          endMonth: dateInfo.endMonth,
          endYear: dateInfo.endYear,
          current: Boolean(dateInfo.current),
          description: ''
        });
      }
    }
    return entries.slice(0, 6);
  }

  function estimateYearsOfExperience(experienceEntries) {
    if (!Array.isArray(experienceEntries) || experienceEntries.length === 0) return '';
    const now = new Date();
    const curMonthIndex = now.getFullYear() * 12 + now.getMonth();
    const intervals = [];

    for (const e of experienceEntries) {
      const sy = parseInt(e.startYear, 10);
      if (!Number.isFinite(sy) || sy < 1970 || sy > now.getFullYear() + 1) continue;
      const sm = e.startMonth ? Math.max(0, Math.min(11, parseInt(e.startMonth, 10) - 1)) : 0;
      const startIdx = sy * 12 + sm;

      let endIdx = curMonthIndex;
      if (!e.current && e.endYear) {
        const ey = parseInt(e.endYear, 10);
        if (Number.isFinite(ey) && ey >= sy) {
          const em = e.endMonth ? Math.max(0, Math.min(11, parseInt(e.endMonth, 10) - 1)) : 11;
          endIdx = Math.min(curMonthIndex, ey * 12 + em);
        }
      }
      if (endIdx > startIdx) {
        intervals.push([startIdx, endIdx]);
      }
    }

    if (intervals.length === 0) return '';
    intervals.sort((a, b) => a[0] - b[0]);
    const merged = [intervals[0]];
    for (let i = 1; i < intervals.length; i++) {
      const last = merged[merged.length - 1];
      if (intervals[i][0] <= last[1]) {
        last[1] = Math.max(last[1], intervals[i][1]);
      } else {
        merged.push(intervals[i]);
      }
    }
    const totalMonths = merged.reduce((acc, it) => acc + (it[1] - it[0]), 0);
    const years = Math.max(0, Math.round(totalMonths / 12));
    return String(years);
  }

  function parseCvTextToProfilePatch(rawText, extraUris) {
    const text = String(rawText || '').replace(/\r\n?/g, '\n');
    const lines = text
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    const patch = {
      personal: {},
      location: {},
      career: {},
      experience: [],
      education: []
    };

    const name = extractName(lines);
    if (name) {
      if (name.firstName) patch.personal.firstName = name.firstName;
      if (name.middleName) patch.personal.middleName = name.middleName;
      if (name.firstSurname) patch.personal.firstSurname = name.firstSurname;
      if (name.secondSurname) patch.personal.secondSurname = name.secondSurname;
    }

    const email = extractEmail(text, extraUris);
    if (email) patch.personal.email = email;

    const urls = extractUrls(text, lines, extraUris);
    if (urls.linkedin) patch.personal.linkedin = urls.linkedin;
    if (urls.github) patch.personal.github = urls.github;
    if (urls.portfolio) patch.personal.portfolio = urls.portfolio;

    const phone = extractPhone(lines);
    if (phone) {
      if (phone.phoneCountryCode) patch.personal.phoneCountryCode = phone.phoneCountryCode;
      if (phone.phoneNumber) patch.personal.phoneNumber = phone.phoneNumber;
      if (phone.phoneCountryNameEn) patch.personal.phoneCountryNameEn = phone.phoneCountryNameEn;
      if (phone.phoneCountryNameEs) patch.personal.phoneCountryNameEs = phone.phoneCountryNameEs;
    }

    const loc = extractLocation(lines);
    if (loc) {
      if (loc.city) patch.location.city = loc.city;
      if (loc.state) patch.location.state = loc.state;
      if (loc.postalCode) patch.location.postalCode = loc.postalCode;
      if (loc.countryEn) patch.location.countryEn = loc.countryEn;
      if (loc.countryEs) patch.location.countryEs = loc.countryEs;
      if (loc.countryIso) patch.location.countryIso = loc.countryIso;
    }

    const sections = splitSections(lines);

    const langs = extractLanguages(sections, lines);
    if (langs.englishLevel) patch.career.englishLevel = langs.englishLevel;
    if (langs.spanishLevel) patch.career.spanishLevel = langs.spanishLevel;

    const eduEntries = extractEducation(sections.education);
    if (eduEntries.length > 0) {
      patch.education = eduEntries.map((e) => ({
        school: e.school,
        degree: e.degree,
        fieldOfStudy: e.fieldOfStudy,
        startYear: e.startYear,
        endYear: e.endYear,
        gpa: e.gpa
      }));

      const completed = eduEntries
        .filter((e) => !e.inProgress)
        .sort((a, b) => degreeRank(b.degree) - degreeRank(a.degree));
      const inProgress = eduEntries
        .filter((e) => e.inProgress)
        .sort((a, b) => degreeRank(b.degree) - degreeRank(a.degree));

      const primary = completed[0] || (!inProgress.length ? eduEntries[0] : null);
      if (primary) {
        if (primary.degree) patch.career.highestDegree = primary.degree;
        if (primary.school) patch.career.university = primary.school;
        if (primary.fieldOfStudy) patch.career.fieldOfStudy = primary.fieldOfStudy;
        if (primary.endYear) patch.career.graduationYear = primary.endYear;
        if (primary.gpa) patch.career.gpa = primary.gpa;
      }

      if (inProgress[0]) {
        const expEdu = inProgress[0];
        if (expEdu.degree) patch.career.expectedDegree = expEdu.degree;
        if (expEdu.school) patch.career.expectedUniversity = expEdu.school;
        if (expEdu.fieldOfStudy) patch.career.expectedFieldOfStudy = expEdu.fieldOfStudy;
        if (expEdu.endYear) patch.career.expectedGraduationYear = expEdu.endYear;
        if (!patch.career.gpa && expEdu.gpa) patch.career.gpa = expEdu.gpa;
      }
    }

    const expEntries = extractExperience(sections.experience);
    if (expEntries.length > 0) {
      patch.experience = expEntries;
      const latest = expEntries.find((e) => e.current) || expEntries[0];
      if (latest.company) patch.career.currentCompany = latest.company;
      if (latest.title) patch.career.currentTitle = latest.title;
      const yoe = estimateYearsOfExperience(expEntries);
      if (yoe !== '') patch.career.yearsOfExperience = yoe;
    }

    return patch;
  }

  function mergeParsedCvIntoProfile(currentProfile, patch, options) {
    const opts = Object.assign({ overwrite: false }, options || {});
    const normalizeProfile =
      root.JobAutofillProfile && typeof root.JobAutofillProfile.normalizeProfile === 'function'
        ? root.JobAutofillProfile.normalizeProfile
        : (p) => JSON.parse(JSON.stringify(p || {}));

    const next = normalizeProfile(currentProfile);
    const appliedFields = [];
    const skippedFields = [];

    const scalarSections = ['personal', 'location', 'career'];
    for (const sec of scalarSections) {
      const srcSec = patch && patch[sec] ? patch[sec] : {};
      for (const key of Object.keys(srcSec)) {
        const val = srcSec[key];
        if (val === undefined || val === null || String(val).trim() === '') continue;
        const existing = next[sec] ? String(next[sec][key] || '').trim() : '';
        if (!existing || opts.overwrite) {
          next[sec][key] = val;
          appliedFields.push(`${sec}.${key}`);
        } else {
          skippedFields.push(`${sec}.${key}`);
        }
      }
    }

    if (Array.isArray(patch && patch.experience) && patch.experience.length > 0) {
      if (next.experience.length === 0 || opts.overwrite) {
        next.experience = patch.experience.slice();
        appliedFields.push('experience');
      } else {
        skippedFields.push('experience');
      }
    }

    if (Array.isArray(patch && patch.education) && patch.education.length > 0) {
      if (next.education.length === 0 || opts.overwrite) {
        next.education = patch.education.slice();
        appliedFields.push('education');
      } else {
        skippedFields.push('education');
      }
    }

    return {
      profile: normalizeProfile(next),
      appliedFields,
      skippedFields
    };
  }

  async function parseResumeFile(bytesInput, filename, mimeType) {
    const extracted = await extractTextFromResumeFile(bytesInput, filename, mimeType);
    const patch = parseCvTextToProfilePatch(extracted.text, extracted.uris);
    return {
      text: extracted.text,
      uris: extracted.uris,
      patch
    };
  }

  const api = {
    extractTextFromResumeFile,
    extractTextFromPdfBytes,
    extractTextFromDocxBytes,
    parseCvTextToProfilePatch,
    mergeParsedCvIntoProfile,
    parseResumeFile
  };

  root.JobAutofillCvParser = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);

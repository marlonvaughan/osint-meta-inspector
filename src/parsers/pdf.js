import {
  asciiToBytes,
  findBytes,
  inflateBytes,
  readLatin1,
  readUtf16,
  readUtf8,
  sanitizeText,
} from './utils.js';
import { parseXmpXml } from './xml-xmp.js';

const INFO_KEYS = [
  'Title',
  'Author',
  'Subject',
  'Keywords',
  'Creator',
  'Producer',
  'CreationDate',
  'ModDate',
  'Trapped',
  'Company',
  'SourceModified',
];

function decodePdfBytesString(rawBytes) {
  if (!rawBytes || rawBytes.length === 0) return '';
  if (rawBytes.length >= 2 && rawBytes[0] === 0xfe && rawBytes[1] === 0xff) {
    return sanitizeText(readUtf16(rawBytes, 0, rawBytes.length, false));
  }
  if (rawBytes.length >= 2 && rawBytes[0] === 0xff && rawBytes[1] === 0xfe) {
    return sanitizeText(readUtf16(rawBytes, 0, rawBytes.length, true));
  }
  return sanitizeText(readLatin1(rawBytes));
}

function parsePdfLiteralString(str, startIdx) {
  // str[startIdx] === '('
  const bytes = [];
  let depth = 1;
  let i = startIdx + 1;

  while (i < str.length && depth > 0) {
    const ch = str[i];
    if (ch === '\\') {
      i++;
      if (i >= str.length) break;
      const esc = str[i];
      if (esc === 'n') bytes.push(10);
      else if (esc === 'r') bytes.push(13);
      else if (esc === 't') bytes.push(9);
      else if (esc === 'b') bytes.push(8);
      else if (esc === 'f') bytes.push(12);
      else if (esc === '(' || esc === ')' || esc === '\\') bytes.push(esc.charCodeAt(0));
      else if (esc === '\r') {
        if (str[i + 1] === '\n') i++;
      } else if (esc === '\n') {
        // line continuation
      } else if (esc >= '0' && esc <= '7') {
        let oct = esc;
        if (i + 1 < str.length && str[i + 1] >= '0' && str[i + 1] <= '7') {
          oct += str[++i];
          if (i + 1 < str.length && str[i + 1] >= '0' && str[i + 1] <= '7') {
            oct += str[++i];
          }
        }
        bytes.push(parseInt(oct, 8) & 0xff);
      } else {
        bytes.push(esc.charCodeAt(0) & 0xff);
      }
    } else if (ch === '(') {
      depth++;
      bytes.push(ch.charCodeAt(0) & 0xff);
    } else if (ch === ')') {
      depth--;
      if (depth > 0) bytes.push(ch.charCodeAt(0) & 0xff);
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
    i++;
  }

  return { value: decodePdfBytesString(new Uint8Array(bytes)), endIdx: i };
}

function parsePdfHexString(str, startIdx) {
  const closeIdx = str.indexOf('>', startIdx + 1);
  if (closeIdx === -1) return { value: '', endIdx: startIdx + 1 };
  const hex = str.slice(startIdx + 1, closeIdx).replace(/\s+/g, '');
  const padded = hex.length % 2 === 1 ? `${hex}0` : hex;
  const bytes = new Uint8Array(padded.length / 2);
  for (let i = 0; i < padded.length; i += 2) {
    bytes[i / 2] = parseInt(padded.slice(i, i + 2), 16) || 0;
  }
  return { value: decodePdfBytesString(bytes), endIdx: closeIdx + 1 };
}

export function formatPdfDate(val) {
  if (!val || typeof val !== 'string') return val;
  const m = val.match(
    /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Z+-])?(\d{2})?'?(\d{2})?'?/i
  );
  if (!m) return val;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', tzSign, tzH, tzM] = m;
  let tz = '';
  if (tzSign === 'Z' || tzSign === 'z') tz = ' UTC';
  else if (tzSign && tzH) tz = ` UTC${tzSign}${tzH}:${tzM || '00'}`;
  return `${y}-${mo}-${d} ${h}:${mi}:${s}${tz}`;
}

function extractDictionaryFields(dictText) {
  const fields = {};
  for (const key of INFO_KEYS) {
    const keyRegex = new RegExp(`/${key}\\s*([(<\\/])`, 'g');
    let match;
    while ((match = keyRegex.exec(dictText)) !== null) {
      const tokenStart = match.index + match[0].length - 1;
      const delim = match[1];
      let val = '';
      if (delim === '(') {
        val = parsePdfLiteralString(dictText, tokenStart).value;
      } else if (delim === '<') {
        if (dictText[tokenStart + 1] === '<') continue;
        val = parsePdfHexString(dictText, tokenStart).value;
      } else if (delim === '/') {
        const nameMatch = dictText.slice(tokenStart + 1).match(/^([^\s/<>\[\]()]+)/);
        if (nameMatch) val = nameMatch[1];
      }
      if (val) {
        fields[key] =
          key === 'CreationDate' || key === 'ModDate' || key === 'SourceModified'
            ? formatPdfDate(val)
            : val;
      }
    }
  }
  return fields;
}

/**
 * Parses PDF header, /Info dictionary, security/JS/embedded indicators, URIs, and XMP streams.
 */
export async function parsePdf(bytes) {
  const headText = readLatin1(bytes, 0, Math.min(bytes.length, 1024));
  const pdfIdx = headText.indexOf('%PDF-');
  if (pdfIdx === -1) {
    return { error: 'Assinatura %PDF- não encontrada' };
  }

  const versionMatch = headText.slice(pdfIdx).match(/%PDF-(\d+\.\d+)/);
  const fullText = readLatin1(bytes);

  const out = {
    format: 'PDF',
    summary: {
      pdfVersion: versionMatch ? versionMatch[1] : 'Desconhecida',
      encrypted: /\/Encrypt\b/.test(fullText),
      hasJavaScript: /\/(JavaScript|JS)\b/.test(fullText),
      hasOpenAction: /\/OpenAction\b/.test(fullText),
      hasLaunchAction: /\/Launch\b/.test(fullText),
      hasEmbeddedFiles: /\/EmbeddedFiles\b/.test(fullText),
      hasAcroForm: /\/AcroForm\b/.test(fullText),
    },
    info: {},
    xmp: {},
    uris: [],
  };

  // Approximate page count
  const pageMatches = fullText.match(/\/Type\s*\/Page(?![sA-Za-z0-9_])/g);
  if (pageMatches) {
    out.summary.estimatedPages = pageMatches.length;
  }

  // Locate /Info object reference (prefer last trailer in case of incremental updates)
  const infoRefMatches = [...fullText.matchAll(/\/Info\s+(\d+)\s+(\d+)\s+R/g)];
  if (infoRefMatches.length > 0) {
    for (const ref of infoRefMatches) {
      const objId = ref[1];
      const genId = ref[2];
      const objRegex = new RegExp(`\\b${objId}\\s+${genId}\\s+obj\\b([\\s\\S]{0,8000}?)\\bendobj\\b`, 'g');
      let objMatch;
      while ((objMatch = objRegex.exec(fullText)) !== null) {
        Object.assign(out.info, extractDictionaryFields(objMatch[1]));
      }
    }
  }

  // Fallback: scan dictionaries that look like /Info dicts (contain /Producer or /Creator or /Author)
  if (Object.keys(out.info).length === 0) {
    const fallbackDicts = fullText.matchAll(/<<([\s\S]{10,4000}?)>>/g);
    for (const d of fallbackDicts) {
      if (/\/(Producer|Creator|Author|CreationDate|ModDate)\b/.test(d[1])) {
        Object.assign(out.info, extractDictionaryFields(d[1]));
      }
    }
  }

  // Extract uncompressed XMP packet directly if present
  const xmpStart = findBytes(bytes, asciiToBytes('<x:xmpmeta'));
  if (xmpStart !== -1) {
    const xmpEnd = findBytes(bytes, asciiToBytes('</x:xmpmeta>'), xmpStart);
    if (xmpEnd !== -1) {
      const xmpText = readUtf8(bytes, xmpStart, xmpEnd + '</x:xmpmeta>'.length - xmpStart);
      Object.assign(out.xmp, parseXmpXml(xmpText));
    }
  }

  // Check compressed /Subtype /Metadata streams with /FlateDecode
  const metaStreamRegex = /<<([^<>]*\/Subtype\s*\/Metadata[^<>]*)>>\s*stream\r?\n/g;
  let ms;
  while ((ms = metaStreamRegex.exec(fullText)) !== null) {
    const dict = ms[1];
    const streamDataStart = ms.index + ms[0].length;
    const endStreamIdx = fullText.indexOf('endstream', streamDataStart);
    if (endStreamIdx === -1) continue;

    let rawEnd = endStreamIdx;
    while (rawEnd > streamDataStart && (bytes[rawEnd - 1] === 10 || bytes[rawEnd - 1] === 13)) {
      rawEnd--;
    }
    const streamSlice = bytes.subarray(streamDataStart, rawEnd);
    if (/\/FlateDecode\b/.test(dict)) {
      try {
        const inflated = await inflateBytes(streamSlice, 'deflate');
        Object.assign(out.xmp, parseXmpXml(readUtf8(inflated)));
      } catch {
        // Ignore corrupted compressed metadata stream
      }
    } else {
      Object.assign(out.xmp, parseXmpXml(readUtf8(streamSlice)));
    }
  }

  // Extract unique external URIs embedded in PDF annotations/actions
  const uriSet = new Set();
  const uriRegex = /\/URI\s*\(([^)]{4,500})\)/g;
  let u;
  while ((u = uriRegex.exec(fullText)) !== null) {
    const cleanUri = sanitizeText(u[1]);
    if (cleanUri && !uriSet.has(cleanUri)) {
      uriSet.add(cleanUri);
      if (uriSet.size >= 50) break;
    }
  }
  out.uris = [...uriSet];

  return out;
}

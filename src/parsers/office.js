import { inflateBytes, readAscii, readUint16, readUint32, readUtf8, sanitizeText } from './utils.js';
import { parseOdfUserDefined, parseOfficeCustomXml, parseXmpXml } from './xml-xmp.js';

function locateEocd(bytes) {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

function listZipEntries(bytes) {
  const eocdOffset = locateEocd(bytes);
  if (eocdOffset === -1) return null;

  const totalEntries = readUint16(bytes, eocdOffset + 10, true);
  const cdOffset = readUint32(bytes, eocdOffset + 16, true);
  if (cdOffset >= bytes.length) return null;

  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries && pos + 46 <= bytes.length; i++) {
    if (
      bytes[pos] !== 0x50 ||
      bytes[pos + 1] !== 0x4b ||
      bytes[pos + 2] !== 0x01 ||
      bytes[pos + 3] !== 0x02
    ) {
      break;
    }
    const method = readUint16(bytes, pos + 10, true);
    const compressedSize = readUint32(bytes, pos + 20, true);
    const uncompressedSize = readUint32(bytes, pos + 24, true);
    const nameLen = readUint16(bytes, pos + 28, true);
    const extraLen = readUint16(bytes, pos + 30, true);
    const commentLen = readUint16(bytes, pos + 32, true);
    const localHeaderOffset = readUint32(bytes, pos + 42, true);

    const name = readUtf8(bytes, pos + 46, nameLen);
    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function readZipEntryBytes(bytes, entry) {
  const off = entry.localHeaderOffset;
  if (
    off + 30 > bytes.length ||
    bytes[off] !== 0x50 ||
    bytes[off + 1] !== 0x4b ||
    bytes[off + 2] !== 0x03 ||
    bytes[off + 3] !== 0x04
  ) {
    return null;
  }
  const nameLen = readUint16(bytes, off + 26, true);
  const extraLen = readUint16(bytes, off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) return null;

  const slice = bytes.subarray(dataStart, dataEnd);
  if (entry.method === 0) return slice;
  if (entry.method === 8) {
    return inflateBytes(slice, 'deflate-raw');
  }
  return null;
}

function extractCommentAuthors(xmlText) {
  const authors = new Set();
  const patterns = [
    /\bw:author\s*=\s*["']([^"']+)["']/gi,
    /\bauthor\s*=\s*["']([^"']+)["']/gi,
    /<dc:creator[^>]*>([^<]+)<\/dc:creator>/gi,
  ];
  for (const regex of patterns) {
    let m;
    while ((m = regex.exec(xmlText)) !== null) {
      const a = sanitizeText(m[1]);
      if (a) authors.add(a);
    }
  }
  return [...authors];
}

/**
 * Parses Office Open XML (DOCX/XLSX/PPTX), OpenDocument (ODT/ODS/ODP), and generic ZIP archives.
 */
export async function parseOfficeOrZip(bytes, extensionHint = '') {
  if (bytes.length < 22 || readAscii(bytes, 0, 2) !== 'PK') {
    return { error: 'Assinatura ZIP/Office inválida' };
  }

  const entries = listZipEntries(bytes);
  if (!entries) {
    return { error: 'Diretório central ZIP não localizado' };
  }

  const entryMap = new Map(entries.map((e) => [e.name, e]));
  let detectedType = 'ZIP';
  if (entryMap.has('word/document.xml')) detectedType = 'DOCX';
  else if (entryMap.has('xl/workbook.xml')) detectedType = 'XLSX';
  else if (entryMap.has('ppt/presentation.xml')) detectedType = 'PPTX';
  else if (entryMap.has('META-INF/manifest.xml') || entryMap.has('meta.xml')) {
    detectedType = extensionHint ? extensionHint.toUpperCase() : 'ODF';
  }

  const out = {
    format: detectedType,
    summary: {
      archiveEntries: entries.length,
    },
    coreProps: {},
    appProps: {},
    customProps: {},
    commentAuthors: [],
    embeddedMedia: [],
  };

  // OOXML docProps/core.xml
  if (entryMap.has('docProps/core.xml')) {
    try {
      const data = await readZipEntryBytes(bytes, entryMap.get('docProps/core.xml'));
      if (data) Object.assign(out.coreProps, parseXmpXml(readUtf8(data)));
    } catch {
      // ignore
    }
  }

  // OOXML docProps/app.xml
  if (entryMap.has('docProps/app.xml')) {
    try {
      const data = await readZipEntryBytes(bytes, entryMap.get('docProps/app.xml'));
      if (data) Object.assign(out.appProps, parseXmpXml(readUtf8(data)));
    } catch {
      // ignore
    }
  }

  // OOXML docProps/custom.xml
  if (entryMap.has('docProps/custom.xml')) {
    try {
      const data = await readZipEntryBytes(bytes, entryMap.get('docProps/custom.xml'));
      if (data) Object.assign(out.customProps, parseOfficeCustomXml(readUtf8(data)));
    } catch {
      // ignore
    }
  }

  // OpenDocument meta.xml
  if (entryMap.has('meta.xml')) {
    try {
      const data = await readZipEntryBytes(bytes, entryMap.get('meta.xml'));
      if (data) {
        const xml = readUtf8(data);
        Object.assign(out.coreProps, parseXmpXml(xml));
        Object.assign(out.customProps, parseOdfUserDefined(xml));
      }
    } catch {
      // ignore
    }
  }

  // Comments & embedded media discovery
  const authorSet = new Set();
  for (const entry of entries) {
    if (
      /^(word|xl|ppt)\/media\//i.test(entry.name) ||
      /^Pictures\//i.test(entry.name)
    ) {
      out.embeddedMedia.push(`${entry.name} (${entry.uncompressedSize} B)`);
    }
    if (/comments?\d*\.xml$/i.test(entry.name) || /^word\/people\.xml$/i.test(entry.name)) {
      try {
        const data = await readZipEntryBytes(bytes, entry);
        if (data) {
          for (const a of extractCommentAuthors(readUtf8(data))) {
            authorSet.add(a);
          }
        }
      } catch {
        // ignore
      }
    }
  }
  out.commentAuthors = [...authorSet];
  out.summary.embeddedMediaCount = out.embeddedMedia.length;

  return out;
}

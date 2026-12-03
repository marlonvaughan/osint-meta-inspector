/**
 * Shared binary, encoding, compression, and hashing utilities for OSINT metadata parsers.
 * Runs cleanly in Chrome MV3 Service Worker, Window contexts, and Node.js 20+.
 */

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const latin1Decoder = new TextDecoder('iso-8859-1', { fatal: false });
const utf16BeDecoder = new TextDecoder('utf-16be', { fatal: false });
const utf16LeDecoder = new TextDecoder('utf-16le', { fatal: false });

export function readAscii(bytes, start = 0, length = bytes.length - start) {
  const end = Math.min(bytes.length, start + Math.max(0, length));
  let out = '';
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

export function readAsciiRaw(bytes, start = 0, length = bytes.length - start) {
  const end = Math.min(bytes.length, start + Math.max(0, length));
  let out = '';
  for (let i = start; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

export function readUtf8(bytes, start = 0, length = bytes.length - start) {
  const end = Math.min(bytes.length, start + Math.max(0, length));
  return utf8Decoder.decode(bytes.subarray(start, end)).replace(/\0+$/, '');
}

export function readLatin1(bytes, start = 0, length = bytes.length - start) {
  const end = Math.min(bytes.length, start + Math.max(0, length));
  return latin1Decoder.decode(bytes.subarray(start, end)).replace(/\0+$/, '');
}

export function readUtf16(bytes, start = 0, length = bytes.length - start, littleEndian = false) {
  const end = Math.min(bytes.length, start + Math.max(0, length));
  const slice = bytes.subarray(start, end);
  if (slice.length >= 2) {
    if (slice[0] === 0xfe && slice[1] === 0xff) {
      return utf16BeDecoder.decode(slice.subarray(2)).replace(/\0+$/, '');
    }
    if (slice[0] === 0xff && slice[1] === 0xfe) {
      return utf16LeDecoder.decode(slice.subarray(2)).replace(/\0+$/, '');
    }
  }
  const decoder = littleEndian ? utf16LeDecoder : utf16BeDecoder;
  return decoder.decode(slice).replace(/\0+$/, '');
}

export function readUint16(bytes, offset, littleEndian = false) {
  if (offset + 2 > bytes.length) return 0;
  return littleEndian
    ? bytes[offset] | (bytes[offset + 1] << 8)
    : (bytes[offset] << 8) | bytes[offset + 1];
}

export function readUint32(bytes, offset, littleEndian = false) {
  if (offset + 4 > bytes.length) return 0;
  return littleEndian
    ? (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
        0
    : ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
        0;
}

export function findBytes(haystack, needle, startOffset = 0, maxOffset = haystack.length) {
  const end = Math.min(haystack.length, maxOffset) - needle.length;
  if (needle.length === 0 || end < startOffset) return -1;
  const first = needle[0];
  outer: for (let i = startOffset; i <= end; i++) {
    if (haystack[i] !== first) continue;
    for (let j = 1; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

export function asciiToBytes(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

/**
 * Decompresses zlib ('deflate') or raw deflate ('deflate-raw') streams using Web Compression Streams.
 */
export async function inflateBytes(bytes, format = 'deflate') {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is not supported in this runtime');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  const response = new Response(stream);
  const buffer = await response.arrayBuffer();
  return new Uint8Array(buffer);
}

export async function computeHashes(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return { sha256: null, sha1: null };
  }
  const [sha256Buf, sha1Buf] = await Promise.all([
    crypto.subtle.digest('SHA-256', bytes),
    crypto.subtle.digest('SHA-1', bytes),
  ]);
  return {
    sha256: bufferToHex(sha256Buf),
    sha1: bufferToHex(sha1Buf),
  };
}

export function bufferToHex(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function formatBytes(num) {
  if (!Number.isFinite(num) || num < 0) return '0 B';
  if (num < 1024) return `${num} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = num / 1024;
  let unitIdx = 0;
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024;
    unitIdx++;
  }
  return `${val.toFixed(val >= 100 ? 0 : val >= 10 ? 1 : 2)} ${units[unitIdx]}`;
}

export function decodeXmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function sanitizeText(str, maxLen = 2000) {
  if (str == null) return '';
  const cleaned = String(str)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  if (cleaned.length > maxLen) {
    return `${cleaned.slice(0, maxLen)}… [truncado]`;
  }
  return cleaned;
}

export function extractPrintableStrings(bytes, minLen = 5, maxStrings = 20) {
  const results = [];
  let current = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 32 && b <= 126) {
      current += String.fromCharCode(b);
    } else {
      if (current.length >= minLen) {
        results.push(current.trim());
        if (results.length >= maxStrings) break;
      }
      current = '';
    }
  }
  if (current.length >= minLen && results.length < maxStrings) {
    results.push(current.trim());
  }
  return results.filter(Boolean);
}

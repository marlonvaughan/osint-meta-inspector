import { readAscii, readUint16, readUint32, readUtf8, sanitizeText } from './utils.js';
import { parseTiffExif } from './exif-tiff.js';
import { parseXmpXml } from './xml-xmp.js';

/**
 * Parses WebP (RIFF container: VP8/VP8L/VP8X, EXIF, XMP, ICCP).
 */
export function parseWebp(bytes) {
  if (
    bytes.length < 16 ||
    readAscii(bytes, 0, 4) !== 'RIFF' ||
    readAscii(bytes, 8, 4) !== 'WEBP'
  ) {
    return { error: 'Assinatura WebP RIFF inválida' };
  }

  const out = {
    format: 'WEBP',
    summary: {},
    ifd0: {},
    exif: {},
    gps: null,
    xmp: {},
    chunks: [],
  };

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourcc = readAscii(bytes, offset, 4);
    const size = readUint32(bytes, offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = Math.min(bytes.length, dataStart + size);
    const payload = bytes.subarray(dataStart, dataEnd);
    out.chunks.push(fourcc);

    if (fourcc === 'VP8X' && payload.length >= 10) {
      const w = (payload[4] | (payload[5] << 8) | (payload[6] << 16)) + 1;
      const h = (payload[7] | (payload[8] << 8) | (payload[9] << 16)) + 1;
      out.summary.width = w;
      out.summary.height = h;
      out.summary.hasAlpha = Boolean(payload[0] & 0x10);
      out.summary.hasAnimation = Boolean(payload[0] & 0x02);
    } else if (fourcc === 'VP8 ' && payload.length >= 10 && !out.summary.width) {
      if (payload[3] === 0x9d && payload[4] === 0x01 && payload[5] === 0x2a) {
        out.summary.width = readUint16(payload, 6, true) & 0x3fff;
        out.summary.height = readUint16(payload, 8, true) & 0x3fff;
      }
    } else if (fourcc === 'VP8L' && payload.length >= 5 && !out.summary.width) {
      if (payload[0] === 0x2f) {
        const b1 = payload[1];
        const b2 = payload[2];
        const b3 = payload[3];
        const b4 = payload[4];
        out.summary.width = 1 + (((b2 & 0x3f) << 8) | b1);
        out.summary.height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
      }
    } else if (fourcc === 'EXIF') {
      const tiffStart =
        readAscii(payload, 0, 4) === 'Exif' && payload[4] === 0 && payload[5] === 0 ? 6 : 0;
      const tiff = parseTiffExif(payload, tiffStart);
      if (!tiff.error) {
        Object.assign(out.ifd0, tiff.ifd0);
        Object.assign(out.exif, tiff.exif);
        if (tiff.gps) out.gps = tiff.gps;
      }
    } else if (fourcc === 'XMP ') {
      Object.assign(out.xmp, parseXmpXml(readUtf8(payload)));
    } else if (fourcc === 'ICCP') {
      out.summary.iccProfile = `Presente (${payload.length} bytes)`;
    }

    offset = dataStart + size + (size % 2);
  }

  return out;
}

/**
 * Parses GIF87a/GIF89a header, Comment Extensions, and XMP Application Extensions.
 */
export function parseGif(bytes) {
  const sig = readAscii(bytes, 0, 6);
  if (bytes.length < 14 || (sig !== 'GIF87a' && sig !== 'GIF89a')) {
    return { error: 'Assinatura GIF inválida' };
  }

  const out = {
    format: 'GIF',
    summary: {
      gifVersion: sig,
      width: readUint16(bytes, 6, true),
      height: readUint16(bytes, 8, true),
    },
    comments: [],
    xmp: {},
  };

  const packed = bytes[10];
  const hasGct = Boolean(packed & 0x80);
  const gctSize = hasGct ? 3 * (1 << ((packed & 0x07) + 1)) : 0;
  let offset = 13 + gctSize;

  const readSubBlocks = (pos) => {
    const parts = [];
    while (pos < bytes.length) {
      const blockSize = bytes[pos++];
      if (blockSize === 0) break;
      const end = Math.min(bytes.length, pos + blockSize);
      parts.push(bytes.subarray(pos, end));
      pos = end;
    }
    return { parts, nextOffset: pos };
  };

  while (offset < bytes.length) {
    const intro = bytes[offset++];
    if (intro === 0x3b) break; // Trailer
    if (intro === 0x2c) {
      // Image Descriptor
      if (offset + 9 > bytes.length) break;
      const imgPacked = bytes[offset + 8];
      offset += 9;
      if (imgPacked & 0x80) {
        offset += 3 * (1 << ((imgPacked & 0x07) + 1));
      }
      if (offset >= bytes.length) break;
      offset++; // LZW min code size
      const { nextOffset } = readSubBlocks(offset);
      offset = nextOffset;
    } else if (intro === 0x21) {
      if (offset >= bytes.length) break;
      const label = bytes[offset++];
      if (label === 0xfe) {
        // Comment extension
        const { parts, nextOffset } = readSubBlocks(offset);
        offset = nextOffset;
        const total = parts.reduce((acc, p) => acc + p.length, 0);
        const merged = new Uint8Array(total);
        let pOff = 0;
        for (const p of parts) {
          merged.set(p, pOff);
          pOff += p.length;
        }
        const comment = sanitizeText(readUtf8(merged));
        if (comment) out.comments.push(comment);
      } else if (label === 0xff) {
        // Application extension
        if (offset >= bytes.length) break;
        const appLen = bytes[offset++];
        const appId = readAscii(bytes, offset, appLen);
        offset += appLen;
        const { parts, nextOffset } = readSubBlocks(offset);
        offset = nextOffset;
        if (appId.startsWith('XMP Data')) {
          const total = parts.reduce((acc, p) => acc + p.length, 0);
          const merged = new Uint8Array(total);
          let pOff = 0;
          for (const p of parts) {
            merged.set(p, pOff);
            pOff += p.length;
          }
          Object.assign(out.xmp, parseXmpXml(readUtf8(merged)));
        }
      } else {
        const { nextOffset } = readSubBlocks(offset);
        offset = nextOffset;
      }
    } else {
      break;
    }
  }

  return out;
}

/**
 * Parses SVG XML metadata (<title>, <desc>, <metadata>, editor hints, XML comments).
 */
export function parseSvg(bytes) {
  const text = readUtf8(bytes);
  const out = {
    format: 'SVG',
    summary: {},
    xmp: {},
    comments: [],
    svgInfo: {},
  };

  const svgTagMatch = text.match(/<svg\b([^>]*)>/i);
  if (svgTagMatch) {
    const attrs = svgTagMatch[1];
    const getAttr = (name) => {
      const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'));
      return m ? m[1] : null;
    };
    if (getAttr('width')) out.summary.width = getAttr('width');
    if (getAttr('height')) out.summary.height = getAttr('height');
    if (getAttr('viewBox')) out.summary.viewBox = getAttr('viewBox');
    if (getAttr('inkscape:version')) out.svgInfo.inkscapeVersion = getAttr('inkscape:version');
    if (getAttr('sodipodi:docname')) out.svgInfo.originalFilename = getAttr('sodipodi:docname');
    if (getAttr('data-name')) out.svgInfo.layerOrArtboardName = getAttr('data-name');
  }

  const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) out.svgInfo.title = sanitizeText(titleMatch[1]);

  const descMatch = text.match(/<desc[^>]*>([\s\S]*?)<\/desc>/i);
  if (descMatch) out.svgInfo.description = sanitizeText(descMatch[1]);

  const metaMatches = text.matchAll(/<metadata[^>]*>([\s\S]*?)<\/metadata>/gi);
  for (const m of metaMatches) {
    Object.assign(out.xmp, parseXmpXml(m[1]));
  }

  const commentMatches = text.matchAll(/<!--([\s\S]*?)-->/g);
  for (const m of commentMatches) {
    const c = sanitizeText(m[1]);
    if (c) out.comments.push(c);
  }

  return out;
}

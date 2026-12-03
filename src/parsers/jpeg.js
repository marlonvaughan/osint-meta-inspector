import { readAscii, readUint16, readUtf8, sanitizeText } from './utils.js';
import { parseTiffExif } from './exif-tiff.js';
import { parseXmpXml } from './xml-xmp.js';
import { parsePhotoshopApp13 } from './iptc.js';

/**
 * Parses JPEG APP0, APP1 (EXIF & XMP), APP2 (ICC), APP13 (IPTC), SOF, and COM segments.
 */
export function parseJpeg(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return { error: 'Assinatura JPEG (FFD8) não encontrada' };
  }

  const out = {
    format: 'JPEG',
    summary: {},
    ifd0: {},
    exif: {},
    gps: null,
    interop: {},
    iptc: {},
    xmp: {},
    comments: [],
    thumbnail: null,
    segments: [],
  };

  let offset = 2;
  while (offset + 2 <= bytes.length) {
    // Skip padding 0xFF bytes
    while (offset < bytes.length && bytes[offset] !== 0xff) {
      offset++;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset++];
    // EOI or SOS (image scan begins)
    if (marker === 0xd9 || marker === 0xda) break;
    // Standalone markers without length (RST0..RST7, TEM)
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue;
    }

    if (offset + 2 > bytes.length) break;
    const segLen = readUint16(bytes, offset, false);
    if (segLen < 2 || offset + segLen > bytes.length) break;

    const payload = bytes.subarray(offset + 2, offset + segLen);
    out.segments.push(`0xFF${marker.toString(16).toUpperCase()} (${segLen}B)`);

    // SOF0..SOF3 (dimensions)
    if (marker >= 0xc0 && marker <= 0xc3 && payload.length >= 6) {
      out.summary.precisionBits = payload[0];
      out.summary.height = readUint16(payload, 1, false);
      out.summary.width = readUint16(payload, 3, false);
      out.summary.components = payload[5];
    }

    // APP0 JFIF
    if (marker === 0xe0 && payload.length >= 12) {
      const id = readAscii(payload, 0, 5);
      if (id === 'JFIF') {
        out.summary.jfifVersion = `${payload[5]}.${String(payload[6]).padStart(2, '0')}`;
        const units = payload[7];
        const xDen = readUint16(payload, 8, false);
        const yDen = readUint16(payload, 10, false);
        if (xDen && yDen) {
          const unitLabel = units === 1 ? 'DPI' : units === 2 ? 'DPCM' : 'aspect';
          out.summary.jfifDensity = `${xDen}x${yDen} (${unitLabel})`;
        }
      }
    }

    // APP1 EXIF or XMP
    if (marker === 0xe1) {
      if (payload.length >= 6 && readAscii(payload, 0, 4) === 'Exif' && payload[4] === 0 && payload[5] === 0) {
        const tiff = parseTiffExif(payload, 6);
        if (!tiff.error) {
          out.summary.exifByteOrder = tiff.byteOrder;
          Object.assign(out.ifd0, tiff.ifd0);
          Object.assign(out.exif, tiff.exif);
          Object.assign(out.interop, tiff.interop);
          if (tiff.gps) out.gps = tiff.gps;
          if (tiff.thumbnail) out.thumbnail = tiff.thumbnail;
          if (tiff.xmp) Object.assign(out.xmp, tiff.xmp);
          if (tiff.iptc) Object.assign(out.iptc, tiff.iptc);
        }
      } else {
        const xmpHeader = 'http://ns.adobe.com/xap/1.0/\0';
        const headerCandidate = readAscii(payload, 0, xmpHeader.length + 2);
        if (headerCandidate.startsWith('http://ns.adobe.com/xap/1.0/')) {
          const nulIdx = payload.indexOf(0);
          if (nulIdx !== -1) {
            const xmpStr = readUtf8(payload, nulIdx + 1, payload.length - (nulIdx + 1));
            Object.assign(out.xmp, parseXmpXml(xmpStr));
          }
        }
      }
    }

    // APP2 ICC Profile
    if (marker === 0xe2) {
      const id = readAscii(payload, 0, 12);
      if (id.startsWith('ICC_PROFILE')) {
        out.summary.iccProfile = `Presente (${payload.length} bytes)`;
      }
    }

    // APP13 Photoshop IPTC
    if (marker === 0xed) {
      const iptc = parsePhotoshopApp13(payload);
      Object.assign(out.iptc, iptc);
    }

    // COM JPEG Comment
    if (marker === 0xfe && payload.length > 0) {
      const comment = sanitizeText(readUtf8(payload, 0, payload.length));
      if (comment) out.comments.push(comment);
    }

    offset += segLen;
  }

  return out;
}

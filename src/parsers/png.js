import { inflateBytes, readAscii, readLatin1, readUint32, readUtf8, sanitizeText } from './utils.js';
import { parseTiffExif } from './exif-tiff.js';
import { parseXmpXml } from './xml-xmp.js';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const COLOR_TYPES = {
  0: 'Grayscale',
  2: 'RGB',
  3: 'Indexed-color (Palette)',
  4: 'Grayscale + Alpha',
  6: 'RGBA',
};

/**
 * Parses PNG chunks: IHDR, tEXt, zTXt, iTXt (including XMP & AI prompt params), eXIf, tIME, pHYs.
 */
export async function parsePng(bytes) {
  if (bytes.length < 24 || !PNG_SIG.every((b, i) => bytes[i] === b)) {
    return { error: 'Assinatura PNG inválida' };
  }

  const out = {
    format: 'PNG',
    summary: {},
    textChunks: {},
    ifd0: {},
    exif: {},
    gps: null,
    xmp: {},
    chunks: [],
  };

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = readUint32(bytes, offset, false);
    const type = readAscii(bytes, offset + 4, 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;

    const payload = bytes.subarray(dataStart, dataEnd);
    out.chunks.push(type);

    if (type === 'IHDR' && payload.length >= 13) {
      out.summary.width = readUint32(payload, 0, false);
      out.summary.height = readUint32(payload, 4, false);
      out.summary.bitDepth = payload[8];
      out.summary.colorType = COLOR_TYPES[payload[9]] || `Type ${payload[9]}`;
      out.summary.interlaced = payload[12] === 1 ? 'Adam7' : 'None';
    } else if (type === 'pHYs' && payload.length >= 9) {
      const xPpu = readUint32(payload, 0, false);
      const yPpu = readUint32(payload, 4, false);
      const unit = payload[8];
      if (unit === 1 && xPpu && yPpu) {
        out.summary.dpi = `${Math.round(xPpu * 0.0254)}x${Math.round(yPpu * 0.0254)} DPI`;
      } else {
        out.summary.pixelAspect = `${xPpu}x${yPpu} (unit ${unit})`;
      }
    } else if (type === 'tIME' && payload.length >= 7) {
      const year = (payload[0] << 8) | payload[1];
      const month = String(payload[2]).padStart(2, '0');
      const day = String(payload[3]).padStart(2, '0');
      const hour = String(payload[4]).padStart(2, '0');
      const min = String(payload[5]).padStart(2, '0');
      const sec = String(payload[6]).padStart(2, '0');
      out.summary.pngModificationTime = `${year}-${month}-${day} ${hour}:${min}:${sec} UTC`;
    } else if (type === 'tEXt') {
      const nul = payload.indexOf(0);
      if (nul > 0) {
        const key = readLatin1(payload, 0, nul);
        const val = sanitizeText(readLatin1(payload, nul + 1, payload.length - nul - 1), 4000);
        if (key && val) out.textChunks[key] = val;
      }
    } else if (type === 'zTXt') {
      const nul = payload.indexOf(0);
      if (nul > 0 && nul + 2 < payload.length) {
        const key = readLatin1(payload, 0, nul);
        const compMethod = payload[nul + 1];
        if (compMethod === 0) {
          try {
            const decompressed = await inflateBytes(payload.subarray(nul + 2), 'deflate');
            const val = sanitizeText(readLatin1(decompressed), 4000);
            if (key && val) out.textChunks[key] = val;
          } catch {
            out.textChunks[key] = '[Erro ao descomprimir zTXt]';
          }
        }
      }
    } else if (type === 'iTXt') {
      const nul1 = payload.indexOf(0);
      if (nul1 > 0 && nul1 + 3 < payload.length) {
        const key = readLatin1(payload, 0, nul1);
        const compFlag = payload[nul1 + 1];
        const compMethod = payload[nul1 + 2];
        const nul2 = payload.indexOf(0, nul1 + 3); // end of language tag
        const nul3 = nul2 !== -1 ? payload.indexOf(0, nul2 + 1) : -1; // end of translated keyword
        if (nul3 !== -1) {
          const textBytes = payload.subarray(nul3 + 1);
          let text = '';
          if (compFlag === 1 && compMethod === 0) {
            try {
              const decompressed = await inflateBytes(textBytes, 'deflate');
              text = readUtf8(decompressed);
            } catch {
              text = '';
            }
          } else {
            text = readUtf8(textBytes);
          }

          if (key === 'XML:com.adobe.xmp' && text) {
            Object.assign(out.xmp, parseXmpXml(text));
          } else if (key && text) {
            out.textChunks[key] = sanitizeText(text, 4000);
          }
        }
      }
    } else if (type === 'eXIf') {
      const tiff = parseTiffExif(payload, 0);
      if (!tiff.error) {
        Object.assign(out.ifd0, tiff.ifd0);
        Object.assign(out.exif, tiff.exif);
        if (tiff.gps) out.gps = tiff.gps;
      }
    } else if (type === 'iCCP') {
      const nul = payload.indexOf(0);
      if (nul > 0) {
        out.summary.iccProfile = readLatin1(payload, 0, nul);
      }
    }

    offset = dataEnd + 4; // skip CRC
    if (type === 'IEND') break;
  }

  return out;
}

import {
  extractPrintableStrings,
  readAscii,
  readUint16,
  readUint32,
  readUtf16,
  readUtf8,
  sanitizeText,
} from './utils.js';
import { parseXmpXml } from './xml-xmp.js';
import { parseIptcRecords } from './iptc.js';

const TYPE_SIZES = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

const IFD0_TAGS = {
  0x00fe: 'NewSubfileType',
  0x0100: 'ImageWidth',
  0x0101: 'ImageLength',
  0x0102: 'BitsPerSample',
  0x0103: 'Compression',
  0x0106: 'PhotometricInterpretation',
  0x010d: 'DocumentName',
  0x010e: 'ImageDescription',
  0x010f: 'Make',
  0x0110: 'Model',
  0x0112: 'Orientation',
  0x011a: 'XResolution',
  0x011b: 'YResolution',
  0x0128: 'ResolutionUnit',
  0x012d: 'TransferFunction',
  0x0131: 'Software',
  0x0132: 'DateTime',
  0x013b: 'Artist',
  0x013c: 'HostComputer',
  0x013e: 'WhitePoint',
  0x013f: 'PrimaryChromaticities',
  0x0201: 'JPEGInterchangeFormat',
  0x0202: 'JPEGInterchangeFormatLength',
  0x0213: 'YCbCrPositioning',
  0x02bc: 'XMLPacket',
  0x4746: 'Rating',
  0x4749: 'RatingPercent',
  0x8298: 'Copyright',
  0x83bb: 'IPTCNAA',
  0x8769: 'ExifIFDPointer',
  0x8825: 'GPSInfoIFDPointer',
  0x9c9b: 'XPTitle',
  0x9c9c: 'XPComment',
  0x9c9d: 'XPAuthor',
  0x9c9e: 'XPKeywords',
  0x9c9f: 'XPSubject',
  0xa430: 'CameraOwnerName',
  0xa431: 'BodySerialNumber',
  0xa433: 'LensMake',
  0xa434: 'LensModel',
  0xa435: 'LensSerialNumber',
};

const EXIF_TAGS = {
  0x829a: 'ExposureTime',
  0x829d: 'FNumber',
  0x8822: 'ExposureProgram',
  0x8824: 'SpectralSensitivity',
  0x8827: 'ISOSpeedRatings',
  0x8830: 'SensitivityType',
  0x8832: 'RecommendedExposureIndex',
  0x9000: 'ExifVersion',
  0x9003: 'DateTimeOriginal',
  0x9004: 'DateTimeDigitized',
  0x9010: 'OffsetTime',
  0x9011: 'OffsetTimeOriginal',
  0x9012: 'OffsetTimeDigitized',
  0x9101: 'ComponentsConfiguration',
  0x9102: 'CompressedBitsPerPixel',
  0x9201: 'ShutterSpeedValue',
  0x9202: 'ApertureValue',
  0x9203: 'BrightnessValue',
  0x9204: 'ExposureBiasValue',
  0x9205: 'MaxApertureValue',
  0x9206: 'SubjectDistance',
  0x9207: 'MeteringMode',
  0x9208: 'LightSource',
  0x9209: 'Flash',
  0x920a: 'FocalLength',
  0x927c: 'MakerNote',
  0x9286: 'UserComment',
  0x9290: 'SubSecTime',
  0x9291: 'SubSecTimeOriginal',
  0x9292: 'SubSecTimeDigitized',
  0xa000: 'FlashpixVersion',
  0xa001: 'ColorSpace',
  0xa002: 'PixelXDimension',
  0xa003: 'PixelYDimension',
  0xa005: 'InteroperabilityIFDPointer',
  0xa20e: 'FocalPlaneXResolution',
  0xa20f: 'FocalPlaneYResolution',
  0xa210: 'FocalPlaneResolutionUnit',
  0xa217: 'SensingMethod',
  0xa300: 'FileSource',
  0xa301: 'SceneType',
  0xa401: 'CustomRendered',
  0xa402: 'ExposureMode',
  0xa403: 'WhiteBalance',
  0xa404: 'DigitalZoomRatio',
  0xa405: 'FocalLengthIn35mmFilm',
  0xa406: 'SceneCaptureType',
  0xa407: 'GainControl',
  0xa408: 'Contrast',
  0xa409: 'Saturation',
  0xa40a: 'Sharpness',
  0xa420: 'ImageUniqueID',
  0xa430: 'CameraOwnerName',
  0xa431: 'BodySerialNumber',
  0xa432: 'LensSpecification',
  0xa433: 'LensMake',
  0xa434: 'LensModel',
  0xa435: 'LensSerialNumber',
  0xa460: 'CompositeImage',
};

const GPS_TAGS = {
  0x0000: 'GPSVersionID',
  0x0001: 'GPSLatitudeRef',
  0x0002: 'GPSLatitude',
  0x0003: 'GPSLongitudeRef',
  0x0004: 'GPSLongitude',
  0x0005: 'GPSAltitudeRef',
  0x0006: 'GPSAltitude',
  0x0007: 'GPSTimeStamp',
  0x0008: 'GPSSatellites',
  0x0009: 'GPSStatus',
  0x000a: 'GPSMeasureMode',
  0x000b: 'GPSDOP',
  0x000c: 'GPSSpeedRef',
  0x000d: 'GPSSpeed',
  0x000e: 'GPSTrackRef',
  0x000f: 'GPSTrack',
  0x0010: 'GPSImgDirectionRef',
  0x0011: 'GPSImgDirection',
  0x0012: 'GPSMapDatum',
  0x0013: 'GPSDestLatitudeRef',
  0x0014: 'GPSDestLatitude',
  0x0015: 'GPSDestLongitudeRef',
  0x0016: 'GPSDestLongitude',
  0x0017: 'GPSDestBearingRef',
  0x0018: 'GPSDestBearing',
  0x0019: 'GPSDestDistanceRef',
  0x001a: 'GPSDestDistance',
  0x001b: 'GPSProcessingMethod',
  0x001c: 'GPSAreaInformation',
  0x001d: 'GPSDateStamp',
  0x001e: 'GPSDifferential',
  0x001f: 'GPSHPositioningError',
};

const INTEROP_TAGS = {
  0x0001: 'InteroperabilityIndex',
  0x0002: 'InteroperabilityVersion',
};

const ENUM_MAPS = {
  Orientation: {
    1: 'Horizontal (normal)',
    2: 'Mirror horizontal',
    3: 'Rotate 180',
    4: 'Mirror vertical',
    5: 'Mirror horizontal and rotate 270 CW',
    6: 'Rotate 90 CW',
    7: 'Mirror horizontal and rotate 90 CW',
    8: 'Rotate 270 CW',
  },
  ResolutionUnit: { 1: 'None', 2: 'inches', 3: 'cm' },
  ExposureProgram: {
    0: 'Not defined',
    1: 'Manual',
    2: 'Normal program',
    3: 'Aperture priority',
    4: 'Shutter priority',
    5: 'Creative program',
    6: 'Action program',
    7: 'Portrait mode',
    8: 'Landscape mode',
  },
  MeteringMode: {
    0: 'Unknown',
    1: 'Average',
    2: 'Center-weighted average',
    3: 'Spot',
    4: 'Multi-spot',
    5: 'Pattern',
    6: 'Partial',
    255: 'Other',
  },
  WhiteBalance: { 0: 'Auto', 1: 'Manual' },
  ColorSpace: { 1: 'sRGB', 2: 'Adobe RGB', 65535: 'Uncalibrated' },
  SceneCaptureType: { 0: 'Standard', 1: 'Landscape', 2: 'Portrait', 3: 'Night scene' },
  ExposureMode: { 0: 'Auto', 1: 'Manual', 2: 'Auto bracket' },
  GPSAltitudeRef: { 0: 'Above sea level', 1: 'Below sea level' },
};

function readInt32(bytes, offset, littleEndian) {
  const u = readUint32(bytes, offset, littleEndian);
  return u > 0x7fffffff ? u - 0x100000000 : u;
}

function readInt16(bytes, offset, littleEndian) {
  const u = readUint16(bytes, offset, littleEndian);
  return u > 0x7fff ? u - 0x10000 : u;
}

function readTagValue(bytes, tiffStart, entryOffset, littleEndian) {
  const type = readUint16(bytes, entryOffset + 2, littleEndian);
  const count = readUint32(bytes, entryOffset + 4, littleEndian);
  const unitSize = TYPE_SIZES[type];
  if (!unitSize || count === 0 || count > 2_000_000) return { raw: null, type, count };

  const totalSize = unitSize * count;
  const valueOffset =
    totalSize <= 4
      ? entryOffset + 8
      : tiffStart + readUint32(bytes, entryOffset + 8, littleEndian);

  if (valueOffset < tiffStart || valueOffset + totalSize > bytes.length) {
    return { raw: null, type, count };
  }

  const slice = bytes.subarray(valueOffset, valueOffset + totalSize);

  if (type === 2) {
    return { raw: sanitizeText(readAscii(slice, 0, totalSize)), type, count, bytes: slice };
  }
  if (type === 1 || type === 7) {
    if (count === 1) return { raw: slice[0], type, count, bytes: slice };
    return { raw: slice, type, count, bytes: slice };
  }
  if (type === 6) {
    if (count === 1) {
      const v = slice[0] > 127 ? slice[0] - 256 : slice[0];
      return { raw: v, type, count, bytes: slice };
    }
    return { raw: [...slice].map((b) => (b > 127 ? b - 256 : b)), type, count, bytes: slice };
  }
  if (type === 3) {
    const vals = [];
    for (let i = 0; i < count; i++) {
      vals.push(readUint16(slice, i * 2, littleEndian));
    }
    return { raw: count === 1 ? vals[0] : vals, type, count };
  }
  if (type === 8) {
    const vals = [];
    for (let i = 0; i < count; i++) {
      vals.push(readInt16(slice, i * 2, littleEndian));
    }
    return { raw: count === 1 ? vals[0] : vals, type, count };
  }
  if (type === 4) {
    const vals = [];
    for (let i = 0; i < count; i++) {
      vals.push(readUint32(slice, i * 4, littleEndian));
    }
    return { raw: count === 1 ? vals[0] : vals, type, count };
  }
  if (type === 9) {
    const vals = [];
    for (let i = 0; i < count; i++) {
      vals.push(readInt32(slice, i * 4, littleEndian));
    }
    return { raw: count === 1 ? vals[0] : vals, type, count };
  }
  if (type === 5 || type === 10) {
    const vals = [];
    const signed = type === 10;
    for (let i = 0; i < count; i++) {
      const num = signed
        ? readInt32(slice, i * 8, littleEndian)
        : readUint32(slice, i * 8, littleEndian);
      const den = signed
        ? readInt32(slice, i * 8 + 4, littleEndian)
        : readUint32(slice, i * 8 + 4, littleEndian);
      vals.push(den === 0 ? 0 : num / den);
    }
    return { raw: count === 1 ? vals[0] : vals, type, count };
  }
  if (type === 11 || type === 12) {
    const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
    const vals = [];
    for (let i = 0; i < count; i++) {
      vals.push(
        type === 11
          ? view.getFloat32(i * 4, littleEndian)
          : view.getFloat64(i * 8, littleEndian)
      );
    }
    return { raw: count === 1 ? vals[0] : vals, type, count };
  }
  return { raw: null, type, count };
}

function formatTagValue(tagName, parsed, littleEndian) {
  const val = parsed.raw;
  if (val === null || val === undefined) return null;

  // Windows XP* UTF-16LE tags
  if (tagName.startsWith('XP') && parsed.bytes) {
    return sanitizeText(readUtf16(parsed.bytes, 0, parsed.bytes.length, true));
  }

  if ((tagName === 'ExifVersion' || tagName === 'FlashpixVersion' || tagName === 'InteroperabilityVersion') && parsed.bytes) {
    return readAscii(parsed.bytes, 0, parsed.bytes.length);
  }

  if (tagName === 'GPSVersionID' && parsed.bytes) {
    return [...parsed.bytes].join('.');
  }

  if ((tagName === 'UserComment' || tagName === 'GPSProcessingMethod' || tagName === 'GPSAreaInformation') && parsed.bytes) {
    const b = parsed.bytes;
    if (b.length >= 8) {
      const prefix = readAscii(b, 0, 8);
      if (prefix.startsWith('ASCII')) {
        return sanitizeText(readUtf8(b, 8, b.length - 8));
      }
      if (prefix.startsWith('UNICODE')) {
        return sanitizeText(readUtf16(b, 8, b.length - 8, littleEndian));
      }
    }
    return sanitizeText(readUtf8(b, 0, b.length));
  }

  if (tagName === 'MakerNote' && parsed.bytes) {
    const strings = extractPrintableStrings(parsed.bytes, 4, 8);
    return strings.length > 0
      ? `[${parsed.bytes.length} bytes] ${strings.join(' | ')}`
      : `[${parsed.bytes.length} bytes binários]`;
  }

  if (tagName === 'ExposureTime' && typeof val === 'number' && val > 0) {
    if (val < 1) {
      return `1/${Math.round(1 / val)} s (${val.toFixed(5)} s)`;
    }
    return `${val} s`;
  }

  if (tagName === 'FNumber' && typeof val === 'number') {
    return `f/${Number(val.toFixed(2))}`;
  }

  if (tagName === 'FocalLength' && typeof val === 'number') {
    return `${Number(val.toFixed(2))} mm`;
  }

  if (tagName === 'Flash' && typeof val === 'number') {
    return val & 1 ? `Fired (0x${val.toString(16)})` : `Did not fire (0x${val.toString(16)})`;
  }

  if (ENUM_MAPS[tagName] && ENUM_MAPS[tagName][val] !== undefined) {
    return ENUM_MAPS[tagName][val];
  }

  if (val instanceof Uint8Array) {
    if (val.length <= 16) return [...val].join(', ');
    return `[${val.length} bytes]`;
  }

  if (Array.isArray(val)) {
    return val.map((v) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(6)) : v));
  }

  if (typeof val === 'number' && !Number.isInteger(val)) {
    return Number(val.toFixed(6));
  }

  return val;
}

function dmsToDecimal(dms, ref) {
  if (!Array.isArray(dms) || dms.length < 3) return null;
  const [deg, min, sec] = dms.map(Number);
  if (![deg, min, sec].every((n) => Number.isFinite(n))) return null;
  let dec = Math.abs(deg) + Math.abs(min) / 60 + Math.abs(sec) / 3600;
  const refUpper = String(ref || '').trim().toUpperCase();
  if (refUpper === 'S' || refUpper === 'W') dec = -dec;
  return Number(dec.toFixed(7));
}

function readIfd(bytes, tiffStart, ifdRelOffset, tagMap, littleEndian, visited) {
  const ifdAbs = tiffStart + ifdRelOffset;
  if (ifdRelOffset <= 0 || ifdAbs + 2 > bytes.length || visited.has(ifdAbs)) {
    return { entries: {}, pointers: {}, nextIfdRel: 0 };
  }
  visited.add(ifdAbs);

  const count = readUint16(bytes, ifdAbs, littleEndian);
  if (count > 500 || ifdAbs + 2 + count * 12 > bytes.length) {
    return { entries: {}, pointers: {}, nextIfdRel: 0 };
  }

  const entries = {};
  const pointers = {};
  const rawExtras = {};

  for (let i = 0; i < count; i++) {
    const entryOffset = ifdAbs + 2 + i * 12;
    const tagId = readUint16(bytes, entryOffset, littleEndian);
    const tagName = tagMap[tagId] || `Tag_0x${tagId.toString(16).padStart(4, '0')}`;
    const parsed = readTagValue(bytes, tiffStart, entryOffset, littleEndian);

    if (tagId === 0x8769 || tagId === 0x8825 || tagId === 0xa005) {
      if (typeof parsed.raw === 'number') {
        pointers[tagName] = parsed.raw;
      }
      continue;
    }

    if (tagId === 0x02bc && parsed.bytes) {
      rawExtras.xmpBytes = parsed.bytes;
      continue;
    }
    if (tagId === 0x83bb && parsed.bytes) {
      rawExtras.iptcBytes = parsed.bytes;
      continue;
    }

    const formatted = formatTagValue(tagName, parsed, littleEndian);
    if (formatted !== null && formatted !== '') {
      entries[tagName] = formatted;
    }
  }

  const nextPos = ifdAbs + 2 + count * 12;
  const nextIfdRel = nextPos + 4 <= bytes.length ? readUint32(bytes, nextPos, littleEndian) : 0;

  return { entries, pointers, nextIfdRel, rawExtras };
}

/**
 * Parses a TIFF buffer (standalone TIFF or JPEG APP1/PNG eXIf payload starting at II/MM).
 */
export function parseTiffExif(bytes, tiffStart = 0) {
  if (!bytes || tiffStart + 8 > bytes.length) {
    return { error: 'Cabeçalho TIFF/EXIF inválido ou truncado' };
  }

  const b0 = bytes[tiffStart];
  const b1 = bytes[tiffStart + 1];
  let littleEndian;
  if (b0 === 0x49 && b1 === 0x49) {
    littleEndian = true;
  } else if (b0 === 0x4d && b1 === 0x4d) {
    littleEndian = false;
  } else {
    return { error: 'Marcador de endianness TIFF (II/MM) não encontrado' };
  }

  const magic = readUint16(bytes, tiffStart + 2, littleEndian);
  if (magic !== 42) {
    return { error: `Assinatura TIFF inesperada (0x${magic.toString(16)})` };
  }

  const firstIfdRel = readUint32(bytes, tiffStart + 4, littleEndian);
  const visited = new Set();

  const ifd0 = readIfd(bytes, tiffStart, firstIfdRel, IFD0_TAGS, littleEndian, visited);
  const result = {
    byteOrder: littleEndian ? 'Little-Endian (II)' : 'Big-Endian (MM)',
    ifd0: ifd0.entries,
    exif: {},
    gps: null,
    interop: {},
    thumbnail: null,
    xmp: null,
    iptc: null,
  };

  if (ifd0.rawExtras?.xmpBytes) {
    result.xmp = parseXmpXml(readUtf8(ifd0.rawExtras.xmpBytes));
  }
  if (ifd0.rawExtras?.iptcBytes) {
    result.iptc = parseIptcRecords(ifd0.rawExtras.iptcBytes);
  }

  if (ifd0.pointers.ExifIFDPointer) {
    const exifIfd = readIfd(
      bytes,
      tiffStart,
      ifd0.pointers.ExifIFDPointer,
      EXIF_TAGS,
      littleEndian,
      visited
    );
    result.exif = exifIfd.entries;

    if (exifIfd.pointers.InteroperabilityIFDPointer) {
      const interopIfd = readIfd(
        bytes,
        tiffStart,
        exifIfd.pointers.InteroperabilityIFDPointer,
        INTEROP_TAGS,
        littleEndian,
        visited
      );
      result.interop = interopIfd.entries;
    }
  }

  if (ifd0.pointers.GPSInfoIFDPointer) {
    const gpsIfd = readIfd(
      bytes,
      tiffStart,
      ifd0.pointers.GPSInfoIFDPointer,
      GPS_TAGS,
      littleEndian,
      visited
    );
    const gpsEntries = gpsIfd.entries;
    const lat = dmsToDecimal(gpsEntries.GPSLatitude, gpsEntries.GPSLatitudeRef);
    const lon = dmsToDecimal(gpsEntries.GPSLongitude, gpsEntries.GPSLongitudeRef);

    let altitude = null;
    if (typeof gpsEntries.GPSAltitude === 'number') {
      const refStr = String(gpsEntries.GPSAltitudeRef || '');
      const sign = refStr.includes('Below') || gpsEntries.GPSAltitudeRef === 1 ? -1 : 1;
      altitude = Number((gpsEntries.GPSAltitude * sign).toFixed(2));
    }

    let timestamp = null;
    if (Array.isArray(gpsEntries.GPSTimeStamp) && gpsEntries.GPSTimeStamp.length >= 3) {
      const [h, m, s] = gpsEntries.GPSTimeStamp.map((n) =>
        String(Math.floor(Number(n) || 0)).padStart(2, '0')
      );
      timestamp = gpsEntries.GPSDateStamp
        ? `${gpsEntries.GPSDateStamp} ${h}:${m}:${s} UTC`
        : `${h}:${m}:${s} UTC`;
    } else if (gpsEntries.GPSDateStamp) {
      timestamp = gpsEntries.GPSDateStamp;
    }

    result.gps = {
      raw: gpsEntries,
      latitude: lat !== null && Math.abs(lat) <= 90 ? lat : null,
      longitude: lon !== null && Math.abs(lon) <= 180 ? lon : null,
      altitudeMeters: altitude,
      timestamp,
    };
  }

  if (ifd0.nextIfdRel) {
    const ifd1 = readIfd(bytes, tiffStart, ifd0.nextIfdRel, IFD0_TAGS, littleEndian, visited);
    if (Object.keys(ifd1.entries).length > 0) {
      result.thumbnail = {
        present: true,
        offset: ifd1.entries.JPEGInterchangeFormat || null,
        length: ifd1.entries.JPEGInterchangeFormatLength || null,
        width: ifd1.entries.ImageWidth || null,
        height: ifd1.entries.ImageLength || null,
      };
    }
  }

  return result;
}

import { readAscii, readUint16, readUint32, readUtf8, sanitizeText } from './utils.js';

const IPTC_DATASET_NAMES = {
  5: 'ObjectName',
  7: 'EditStatus',
  10: 'Urgency',
  15: 'Category',
  20: 'SupplementalCategories',
  22: 'FixtureIdentifier',
  25: 'Keywords',
  26: 'ContentLocationCode',
  27: 'ContentLocationName',
  30: 'ReleaseDate',
  35: 'ReleaseTime',
  40: 'SpecialInstructions',
  55: 'DateCreated',
  60: 'TimeCreated',
  62: 'DigitalCreationDate',
  63: 'DigitalCreationTime',
  65: 'OriginatingProgram',
  70: 'ProgramVersion',
  80: 'By-line (Author)',
  85: 'By-lineTitle',
  90: 'City',
  92: 'Sub-location',
  95: 'Province-State',
  100: 'Country-PrimaryLocationCode',
  101: 'Country-PrimaryLocationName',
  103: 'OriginalTransmissionReference',
  105: 'Headline',
  110: 'Credit',
  115: 'Source',
  116: 'CopyrightNotice',
  118: 'Contact',
  120: 'Caption-Abstract',
  122: 'Writer-Editor',
};

/**
 * Parses raw IPTC-IIM tag stream (0x1C 0x02 <dataset> <len16> <data>).
 */
export function parseIptcRecords(bytes) {
  const fields = {};
  if (!bytes || bytes.length < 5) return fields;

  let i = 0;
  while (i + 5 <= bytes.length) {
    if (bytes[i] !== 0x1c) {
      i++;
      continue;
    }
    const record = bytes[i + 1];
    const dataset = bytes[i + 2];
    let size = readUint16(bytes, i + 3, false);
    let dataStart = i + 5;

    // Extended dataset length
    if (size & 0x8000) {
      const extLenBytes = size & 0x7fff;
      if (extLenBytes === 4 && dataStart + 4 <= bytes.length) {
        size = readUint32(bytes, dataStart, false);
        dataStart += 4;
      } else {
        break;
      }
    }

    if (dataStart + size > bytes.length) break;
    if (record === 2 && size > 0) {
      const name = IPTC_DATASET_NAMES[dataset] || `IPTC_2_${dataset}`;
      const val = sanitizeText(readUtf8(bytes, dataStart, size));
      if (val) {
        if (Object.prototype.hasOwnProperty.call(fields, name)) {
          if (Array.isArray(fields[name])) {
            if (!fields[name].includes(val)) fields[name].push(val);
          } else if (fields[name] !== val) {
            fields[name] = [fields[name], val];
          }
        } else {
          fields[name] = val;
        }
      }
    }
    i = dataStart + size;
  }
  return fields;
}

/**
 * Parses JPEG APP13 "Photoshop 3.0\0" 8BIM blocks to locate IPTC-NAA resource (0x0404).
 */
export function parsePhotoshopApp13(bytes) {
  const header = readAscii(bytes, 0, 14);
  if (!header.startsWith('Photoshop 3.0')) return {};
  let pos = 14;
  const merged = {};

  while (pos + 12 <= bytes.length) {
    const sig = readAscii(bytes, pos, 4);
    if (sig !== '8BIM') break;
    const resourceId = readUint16(bytes, pos + 4, false);
    const nameLen = bytes[pos + 6];
    let cursor = pos + 7 + nameLen;
    if ((1 + nameLen) % 2 !== 0) cursor++; // padded to even length
    if (cursor + 4 > bytes.length) break;
    const dataSize = readUint32(bytes, cursor, false);
    cursor += 4;
    if (cursor + dataSize > bytes.length) break;

    if (resourceId === 0x0404) {
      Object.assign(merged, parseIptcRecords(bytes.subarray(cursor, cursor + dataSize)));
    }
    pos = cursor + dataSize + (dataSize % 2);
  }
  return merged;
}

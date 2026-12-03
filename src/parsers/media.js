import { readAscii, readLatin1, readUint32, readUtf16, readUtf8, sanitizeText } from './utils.js';

const ID3_FRAME_LABELS = {
  TIT2: 'Title',
  TPE1: 'Artist',
  TPE2: 'AlbumArtist',
  TALB: 'Album',
  TRCK: 'Track',
  TYER: 'Year',
  TDRC: 'RecordingTime',
  TDRL: 'ReleaseTime',
  TDEN: 'EncodingTime',
  TCON: 'Genre',
  TCOM: 'Composer',
  TSSE: 'EncoderSettings',
  TENC: 'EncodedBy',
  TPUB: 'Publisher',
  TCOP: 'Copyright',
  WOAR: 'ArtistURL',
  WOAS: 'AudioSourceURL',
  WPUB: 'PublisherURL',
};

const MP4_ATOM_LABELS = {
  '©nam': 'Title',
  '©ART': 'Artist',
  aART: 'AlbumArtist',
  '©alb': 'Album',
  '©day': 'CreationDate',
  '©too': 'EncoderTool',
  '©wrt': 'Composer',
  '©cmt': 'Comment',
  '©gen': 'Genre',
  cprt: 'Copyright',
  '©mak': 'DeviceMake',
  '©mod': 'DeviceModel',
  '©swr': 'SoftwareVersion',
  '©xyz': 'GPSCoordinatesISO6709',
  'com.apple.quicktime.make': 'QuickTimeMake',
  'com.apple.quicktime.model': 'QuickTimeModel',
  'com.apple.quicktime.software': 'QuickTimeSoftware',
  'com.apple.quicktime.creationdate': 'QuickTimeCreationDate',
  'com.apple.quicktime.location.ISO6709': 'QuickTimeGPS',
};

function decodeId3Text(payload) {
  if (!payload || payload.length < 1) return '';
  const encoding = payload[0];
  const body = payload.subarray(1);
  if (encoding === 0) return sanitizeText(readLatin1(body));
  if (encoding === 1) return sanitizeText(readUtf16(body, 0, body.length, true));
  if (encoding === 2) return sanitizeText(readUtf16(body, 0, body.length, false));
  if (encoding === 3) return sanitizeText(readUtf8(body));
  return sanitizeText(readUtf8(payload));
}

export function parseMp3Id3(bytes) {
  if (bytes.length < 10 || readAscii(bytes, 0, 3) !== 'ID3') {
    return { error: 'Cabeçalho ID3v2 não encontrado' };
  }

  const major = bytes[3];
  const minor = bytes[4];
  const tagSize =
    ((bytes[6] & 0x7f) << 21) |
    ((bytes[7] & 0x7f) << 14) |
    ((bytes[8] & 0x7f) << 7) |
    (bytes[9] & 0x7f);

  const out = {
    format: 'MP3',
    summary: {
      id3Version: `ID3v2.${major}.${minor}`,
      tagSizeBytes: tagSize,
    },
    tags: {},
  };

  let pos = 10;
  const end = Math.min(bytes.length, 10 + tagSize);

  while (pos + 10 <= end) {
    if (bytes[pos] === 0) break;
    const frameId = readAscii(bytes, pos, 4);
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

    const frameSize =
      major >= 4
        ? ((bytes[pos + 4] & 0x7f) << 21) |
          ((bytes[pos + 5] & 0x7f) << 14) |
          ((bytes[pos + 6] & 0x7f) << 7) |
          (bytes[pos + 7] & 0x7f)
        : readUint32(bytes, pos + 4, false);

    pos += 10;
    if (frameSize <= 0 || pos + frameSize > end) break;

    const payload = bytes.subarray(pos, pos + frameSize);
    if (frameId === 'TXXX' && payload.length > 2) {
      const text = decodeId3Text(payload);
      out.tags[`TXXX_${Object.keys(out.tags).length}`] = text;
    } else if (frameId === 'COMM' && payload.length > 4) {
      const text = decodeId3Text(payload.subarray(4));
      if (text) out.tags.Comment = text;
    } else if (frameId.startsWith('T') || frameId.startsWith('W')) {
      const label = ID3_FRAME_LABELS[frameId] || frameId;
      const val = frameId.startsWith('W')
        ? sanitizeText(readLatin1(payload))
        : decodeId3Text(payload);
      if (val) out.tags[label] = val;
    }
    pos += frameSize;
  }

  return out;
}

function parseIso6709(coordStr) {
  // Format e.g. +37.3346-122.0090+015.000/ or -23.5505-046.6333/
  const m = String(coordStr).match(/^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  const alt = m[3] ? Number(m[3]) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    latitude: Number(lat.toFixed(7)),
    longitude: Number(lon.toFixed(7)),
    altitudeMeters: alt !== null && Number.isFinite(alt) ? Number(alt.toFixed(2)) : null,
  };
}

function macEpochToIso(secondsSince1904) {
  if (!secondsSince1904 || secondsSince1904 < 2082844800) return null;
  const unixMs = (secondsSince1904 - 2082844800) * 1000;
  try {
    return new Date(unixMs).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
  } catch {
    return null;
  }
}

export function parseMp4Mov(bytes) {
  const out = {
    format: 'MP4/MOV',
    summary: {},
    tags: {},
    gps: null,
  };

  const containerBoxes = new Set(['moov', 'udta', 'meta', 'ilst', 'trak', 'mdia']);
  const keysList = [];

  function walk(start, end, depth = 0) {
    if (depth > 8) return;
    let pos = start;
    while (pos + 8 <= end) {
      let size = readUint32(bytes, pos, false);
      const type = readLatin1(bytes, pos + 4, 4);
      let headerSize = 8;
      if (size === 1 && pos + 16 <= end) {
        size = Number(
          (BigInt(readUint32(bytes, pos + 8, false)) << 32n) |
            BigInt(readUint32(bytes, pos + 12, false))
        );
        headerSize = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < headerSize || pos + size > end) break;

      const boxStart = pos + headerSize;
      const boxEnd = pos + size;

      if (type === 'ftyp' && boxEnd - boxStart >= 4) {
        out.summary.majorBrand = readAscii(bytes, boxStart, 4);
      } else if (type === 'mvhd' && boxEnd - boxStart >= 20) {
        const version = bytes[boxStart];
        if (version === 0) {
          const cTime = macEpochToIso(readUint32(bytes, boxStart + 4, false));
          const mTime = macEpochToIso(readUint32(bytes, boxStart + 8, false));
          if (cTime) out.summary.creationTime = cTime;
          if (mTime) out.summary.modificationTime = mTime;
        }
      } else if (type === 'keys' && boxEnd - boxStart >= 8) {
        const count = readUint32(bytes, boxStart + 4, false);
        let kPos = boxStart + 8;
        for (let k = 0; k < count && kPos + 8 <= boxEnd; k++) {
          const kSize = readUint32(bytes, kPos, false);
          if (kSize < 8 || kPos + kSize > boxEnd) break;
          keysList.push(readUtf8(bytes, kPos + 8, kSize - 8));
          kPos += kSize;
        }
      } else if (type === 'meta') {
        // ISO BMFF meta box starts with 4-byte version/flags; first child type is at +8
        const childAt8 = readLatin1(bytes, boxStart + 8, 4);
        const offset =
          childAt8 === 'hdlr' || childAt8 === 'keys' || childAt8 === 'ilst' ? 4 : 0;
        if (boxStart + offset < boxEnd) {
          walk(boxStart + offset, boxEnd, depth + 1);
        }
      } else if (containerBoxes.has(type)) {
        walk(boxStart, boxEnd, depth + 1);
      } else if (depth >= 2) {
        // Check for 'data' sub-box inside ilst item
        const dataIdx = readLatin1(bytes, boxStart + 4, 4);
        if (dataIdx === 'data' && boxEnd - boxStart >= 16) {
          const dataSize = readUint32(bytes, boxStart, false);
          const dataType = readUint32(bytes, boxStart + 8, false);
          if (dataSize >= 16 && boxStart + dataSize <= boxEnd) {
            const payload = bytes.subarray(boxStart + 16, boxStart + dataSize);
            if (dataType === 1 || dataType === 0) {
              const val = sanitizeText(readUtf8(payload));
              if (val) {
                let label = MP4_ATOM_LABELS[type];
                if (!label && bytes[pos + 4] === 0 && bytes[pos + 5] === 0) {
                  const keyIdx = readUint32(bytes, pos + 4, false) - 1;
                  if (keysList[keyIdx]) {
                    label = MP4_ATOM_LABELS[keysList[keyIdx]] || keysList[keyIdx];
                  }
                }
                label = label || type;
                out.tags[label] = val;
                if (label === 'GPSCoordinatesISO6709' || label === 'QuickTimeGPS') {
                  const parsedGps = parseIso6709(val);
                  if (parsedGps) out.gps = { ...parsedGps, raw: { ISO6709: val } };
                }
              }
            }
          }
        }
      }

      pos = boxEnd;
    }
  }

  walk(0, bytes.length, 0);
  return out;
}

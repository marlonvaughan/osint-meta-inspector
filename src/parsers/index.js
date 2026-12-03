import { computeHashes, formatBytes, readAscii, readUtf8 } from './utils.js';
import { parseJpeg } from './jpeg.js';
import { parsePng } from './png.js';
import { parseTiffExif } from './exif-tiff.js';
import { parseGif, parseSvg, parseWebp } from './webp-gif-svg.js';
import { parsePdf } from './pdf.js';
import { parseOfficeOrZip } from './office.js';
import { parseMp3Id3, parseMp4Mov } from './media.js';
import { parseDashMpd, parseHlsM3u8, parseMpegTs } from './stream.js';

export function getExtensionFromName(name = '') {
  const clean = String(name).split('?')[0].split('#')[0];
  const lastSlash = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  const base = lastSlash >= 0 ? clean.slice(lastSlash + 1) : clean;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function detectFileType(bytes, filename = '', mimeType = '') {
  if (!bytes || bytes.length < 4) return 'unknown';

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }

  // TIFF: II*\0 or MM\0*
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return 'tiff';
  }

  // GIF
  const sig6 = readAscii(bytes, 0, 6);
  if (sig6 === 'GIF87a' || sig6 === 'GIF89a') return 'gif';

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    readAscii(bytes, 0, 4) === 'RIFF' &&
    readAscii(bytes, 8, 4) === 'WEBP'
  ) {
    return 'webp';
  }

  // PDF: %PDF- (allow leading whitespace/junk up to 1024 bytes)
  const head1k = readAscii(bytes, 0, Math.min(bytes.length, 1024));
  if (head1k.includes('%PDF-')) return 'pdf';

  // ZIP / OOXML / ODF: PK\x03\x04 or PK\x05\x06
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)) {
    return 'zip';
  }

  // MP3 ID3
  if (readAscii(bytes, 0, 3) === 'ID3') return 'mp3';

  // MP4 / MOV / M4A / fMP4 (.m4s)
  if (bytes.length >= 12) {
    const box4 = readAscii(bytes, 4, 4);
    if (box4 === 'ftyp' || box4 === 'styp' || box4 === 'sidx' || box4 === 'moof') {
      return 'mp4';
    }
  }

  // MPEG-TS / M2TS (0x47 sync byte every 188 or 192 bytes)
  if (
    (bytes.length >= 188 * 3 && bytes[0] === 0x47 && bytes[188] === 0x47 && bytes[376] === 0x47) ||
    (bytes.length >= 192 * 3 && bytes[4] === 0x47 && bytes[196] === 0x47 && bytes[388] === 0x47)
  ) {
    return 'ts';
  }

  // Text-based manifests (HLS .m3u8, DASH .mpd, SVG)
  const headUtf8 = readUtf8(bytes, 0, Math.min(bytes.length, 2048)).replace(/^\uFEFF/, '');
  const headTrim = headUtf8.trimStart();
  if (headTrim.startsWith('#EXTM3U')) return 'm3u8';
  if (/<MPD\b/i.test(headUtf8)) return 'mpd';

  const headLower = headUtf8.toLowerCase();
  if (
    headLower.includes('<svg') ||
    mimeType.toLowerCase().includes('svg') ||
    getExtensionFromName(filename) === 'svg'
  ) {
    if (headLower.includes('<svg')) return 'svg';
  }

  return 'unknown';
}

function collectValues(obj, keys) {
  const found = [];
  if (!obj) return found;
  for (const [k, v] of Object.entries(obj)) {
    const lk = k.toLowerCase();
    if (keys.some((target) => lk === target || lk.endsWith(`:${target}`))) {
      const valStr = Array.isArray(v) ? v.join(', ') : String(v);
      if (valStr && !found.includes(valStr)) found.push(valStr);
    }
  }
  return found;
}

function buildOsintSignals(parsed, fileMeta) {
  const identities = new Set();
  const devices = new Set();
  const software = new Set();
  const timestamps = [];
  const alerts = [];

  const buckets = [
    parsed.ifd0,
    parsed.exif,
    parsed.iptc,
    parsed.xmp,
    parsed.info,
    parsed.coreProps,
    parsed.appProps,
    parsed.textChunks,
    parsed.tags,
    parsed.svgInfo,
  ];

  for (const b of buckets) {
    for (const v of collectValues(b, [
      'artist',
      'author',
      'creator',
      'by-line (author)',
      'lastmodifiedby',
      'initial-creator',
      'cameraownername',
      'copyright',
      'copyrightnotice',
      'credit',
      'writer-editor',
      'company',
      'manager',
      'publisher',
      'encodedby',
    ])) {
      identities.add(v);
    }

    for (const v of collectValues(b, [
      'make',
      'model',
      'lensmake',
      'lensmodel',
      'bodyserialnumber',
      'lensserialnumber',
      'hostcomputer',
      'devicemake',
      'devicemodel',
      'quicktimemake',
      'quicktimemodel',
    ])) {
      devices.add(v);
    }

    for (const v of collectValues(b, [
      'software',
      'creatortool',
      'producer',
      'creator',
      'application',
      'generator',
      'processingsoftware',
      'originatingprogram',
      'encodertool',
      'encodersettings',
      'inkscapeversion',
      'quicktimesoftware',
    ])) {
      // Avoid polluting software with human author names from PDF /Creator vs dc:creator
      if (v && v.length < 180) software.add(v);
    }
  }

  if (Array.isArray(parsed.commentAuthors)) {
    for (const a of parsed.commentAuthors) identities.add(`${a} (comentário)`);
  }

  // Timestamps
  const timeFields = [
    ['Original (EXIF)', parsed.exif?.DateTimeOriginal],
    ['Digitalizado (EXIF)', parsed.exif?.DateTimeDigitized],
    ['Modificação (IFD0)', parsed.ifd0?.DateTime],
    ['GPS Timestamp', parsed.gps?.timestamp],
    ['Criação (PDF)', parsed.info?.CreationDate],
    ['Modificação (PDF)', parsed.info?.ModDate],
    ['Criação (Office)', parsed.coreProps?.['dcterms:created'] || parsed.coreProps?.['meta:creation-date']],
    ['Modificação (Office)', parsed.coreProps?.['dcterms:modified'] || parsed.coreProps?.['dc:date']],
    ['Criação (XMP)', parsed.xmp?.['xmp:CreateDate']],
    ['Modificação (XMP)', parsed.xmp?.['xmp:ModifyDate']],
    ['Criação (Mídia)', parsed.summary?.creationTime || parsed.tags?.CreationDate],
    ['Program Date-Time (HLS Início)', parsed.tags?.programDateTimeStart],
    ['Program Date-Time (HLS Fim)', parsed.tags?.programDateTimeEnd],
    ['Publicação (DASH)', parsed.summary?.publishTime],
    ['PNG tIME', parsed.summary?.pngModificationTime],
  ];
  for (const [label, val] of timeFields) {
    if (val) timestamps.push({ label, value: String(val) });
  }

  // Geolocation
  let geolocation = null;
  if (parsed.gps && parsed.gps.latitude !== null && parsed.gps.longitude !== null) {
    const { latitude, longitude, altitudeMeters, timestamp } = parsed.gps;
    geolocation = {
      latitude,
      longitude,
      altitudeMeters,
      timestamp,
      googleMapsUrl: `https://www.google.com/maps?q=${latitude},${longitude}`,
      openStreetMapUrl: `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`,
    };
    alerts.push({
      level: 'high',
      title: 'Coordenadas GPS expostas',
      detail: `${latitude}, ${longitude}${altitudeMeters !== null ? ` (${altitudeMeters} m)` : ''}`,
    });
  }

  // Forensic / OSINT alerts
  if (parsed.thumbnail?.present) {
    alerts.push({
      level: 'medium',
      title: 'Thumbnail EXIF embutida',
      detail: 'A imagem contém uma miniatura interna (IFD1), que pode preservar conteúdo pré-recorte/pré-edição.',
    });
  }

  if (parsed.exif?.BodySerialNumber || parsed.ifd0?.BodySerialNumber || parsed.exif?.LensSerialNumber) {
    alerts.push({
      level: 'high',
      title: 'Número de série de hardware encontrado',
      detail: [
        parsed.exif?.BodySerialNumber || parsed.ifd0?.BodySerialNumber,
        parsed.exif?.LensSerialNumber || parsed.ifd0?.LensSerialNumber,
      ]
        .filter(Boolean)
        .join(' / '),
    });
  }

  if (parsed.summary?.hasJavaScript || parsed.summary?.hasLaunchAction || parsed.summary?.hasOpenAction) {
    alerts.push({
      level: 'high',
      title: 'PDF contém ações ativas / JavaScript',
      detail: [
        parsed.summary.hasJavaScript ? 'JavaScript' : null,
        parsed.summary.hasOpenAction ? 'OpenAction' : null,
        parsed.summary.hasLaunchAction ? 'Launch' : null,
      ]
        .filter(Boolean)
        .join(', '),
    });
  }

  if (parsed.summary?.hasEmbeddedFiles) {
    alerts.push({
      level: 'medium',
      title: 'PDF possui arquivos embutidos (/EmbeddedFiles)',
      detail: 'Recomenda-se inspecionar anexos internos do PDF em ambiente isolado.',
    });
  }

  if (parsed.textChunks?.parameters || parsed.textChunks?.prompt || parsed.textChunks?.workflow) {
    alerts.push({
      level: 'info',
      title: 'Metadados de IA Generativa detectados',
      detail: 'Chunks PNG contêm parâmetros/prompts (ex.: Stable Diffusion / ComfyUI).',
    });
  }

  if (fileMeta.extensionMismatch) {
    alerts.push({
      level: 'high',
      title: 'Divergência entre extensão e assinatura binária',
      detail: fileMeta.extensionMismatch,
    });
  }

  if (Array.isArray(parsed.embeddedMedia) && parsed.embeddedMedia.length > 0) {
    alerts.push({
      level: 'info',
      title: `${parsed.embeddedMedia.length} arquivo(s) de mídia embutido(s) no documento`,
      detail: 'Imagens internas em DOCX/XLSX/PPTX frequentemente preservam EXIF original.',
    });
  }

  if (parsed.tags?.programDateTimeStart) {
    alerts.push({
      level: 'medium',
      title: 'Timestamp de transmissão/gravação (#EXT-X-PROGRAM-DATE-TIME)',
      detail: `${parsed.tags.programDateTimeStart}${parsed.tags.programDateTimeEnd ? ` até ${parsed.tags.programDateTimeEnd}` : ''}`,
    });
  }

  if (parsed.summary?.encrypted || parsed.summary?.drmProtected) {
    alerts.push({
      level: 'info',
      title: 'Stream protegido por criptografia/DRM',
      detail: parsed.summary.encryptionMethod || parsed.tags?.contentProtection || 'DRM detectado',
    });
  }

  return {
    geolocation,
    identities: [...identities],
    devices: [...devices],
    software: [...software],
    timestamps,
    alerts,
  };
}

/**
 * Main metadata extraction pipeline.
 * Accepts an ArrayBuffer or Uint8Array and source context metadata.
 */
export async function extractAllMetadata(buffer, context = {}) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const filename = context.filename || '';
  const mimeType = context.mimeType || '';
  const ext = getExtensionFromName(filename);
  const magicType = detectFileType(bytes, filename, mimeType);

  let extensionMismatch = null;
  if (ext && magicType !== 'unknown') {
    const compat = {
      jpeg: ['jpg', 'jpeg', 'jpe', 'jfif'],
      png: ['png'],
      tiff: ['tif', 'tiff'],
      gif: ['gif'],
      webp: ['webp'],
      svg: ['svg'],
      pdf: ['pdf'],
      zip: ['zip', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'jar', 'apk'],
      mp3: ['mp3'],
      mp4: ['mp4', 'm4a', 'mov', '3gp', 'm4s', 'm4v'],
      ts: ['ts', 'm2ts', 'mts'],
      m3u8: ['m3u8', 'm3u'],
      mpd: ['mpd'],
    };
    if (compat[magicType] && !compat[magicType].includes(ext)) {
      extensionMismatch = `Extensão ".${ext}" não corresponde ao magic byte real "${magicType.toUpperCase()}"`;
    }
  }

  let parsed;
  switch (magicType) {
    case 'jpeg':
      parsed = parseJpeg(bytes);
      break;
    case 'png':
      parsed = await parsePng(bytes);
      break;
    case 'tiff': {
      const tiff = parseTiffExif(bytes, 0);
      parsed = tiff.error
        ? tiff
        : {
            format: 'TIFF',
            summary: { byteOrder: tiff.byteOrder },
            ifd0: tiff.ifd0,
            exif: tiff.exif,
            gps: tiff.gps,
            interop: tiff.interop,
            xmp: tiff.xmp || {},
            iptc: tiff.iptc || {},
            thumbnail: tiff.thumbnail,
          };
      break;
    }
    case 'webp':
      parsed = parseWebp(bytes);
      break;
    case 'gif':
      parsed = parseGif(bytes);
      break;
    case 'svg':
      parsed = parseSvg(bytes);
      break;
    case 'pdf':
      parsed = await parsePdf(bytes);
      break;
    case 'zip':
      parsed = await parseOfficeOrZip(bytes, ext);
      break;
    case 'mp3':
      parsed = parseMp3Id3(bytes);
      break;
    case 'mp4':
      parsed = parseMp4Mov(bytes);
      break;
    case 'ts':
      parsed = parseMpegTs(bytes);
      break;
    case 'm3u8':
      parsed = parseHlsM3u8(bytes, context.url || '');
      break;
    case 'mpd':
      parsed = parseDashMpd(bytes, context.url || '');
      break;
    default:
      parsed = {
        format: ext ? ext.toUpperCase() : 'DESCONHECIDO',
        summary: {
          note: 'Formato sem parser dedicado ou arquivo HTML/texto sem assinatura binária suportada.',
        },
      };
      break;
  }

  const hashes = await computeHashes(bytes);
  const fileMeta = {
    filename: filename || 'arquivo',
    url: context.url || null,
    sourceContext: context.sourceContext || 'manual',
    mimeType: mimeType || null,
    detectedFormat: parsed.format || magicType.toUpperCase(),
    sizeBytes: bytes.length,
    sizeFormatted: formatBytes(bytes.length),
    sha256: hashes.sha256,
    sha1: hashes.sha1,
    extensionMismatch,
    scannedAt: new Date().toISOString(),
  };

  const osint = buildOsintSignals(parsed, fileMeta);

  return {
    status: 'ready',
    file: fileMeta,
    osint,
    metadata: parsed,
  };
}

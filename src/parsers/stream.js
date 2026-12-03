import { readAscii, readUtf8, sanitizeText } from './utils.js';

function resolveStreamUrl(uri, baseUrl) {
  if (!uri) return '';
  const clean = uri.trim().replace(/^["']|["']$/g, '');
  if (!baseUrl) return clean;
  try {
    return new URL(clean, baseUrl).href;
  } catch {
    return clean;
  }
}

function parseAttrList(attrStr) {
  const attrs = {};
  const regex = /([A-Z0-9-]+)\s*=\s*(?:"([^"]*)"|([^,\s]*))/gi;
  let m;
  while ((m = regex.exec(attrStr)) !== null) {
    attrs[m[1].toUpperCase()] = m[2] !== undefined ? m[2] : m[3];
  }
  return attrs;
}

function formatDurationSec(totalSec) {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '0s';
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = Math.round(totalSec % 60);
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${totalSec.toFixed(2)}s`;
}

function extractUrlIntel(urlStr) {
  const hints = {};
  if (!urlStr) return hints;
  try {
    const u = new URL(urlStr);
    hints.cdnHost = u.hostname;
    // X / Twitter video URL patterns
    const twAmp = u.pathname.match(/\/amplify_video\/(\d+)\//);
    if (twAmp) {
      hints.platformHint = 'X / Twitter (amplify_video)';
      hints.twitterMediaId = twAmp[1];
    }
    const twExt = u.pathname.match(/\/ext_tw_video\/(\d+)\//);
    if (twExt) {
      hints.platformHint = 'X / Twitter (ext_tw_video)';
      hints.twitterMediaId = twExt[1];
    }
    const twLive = u.pathname.match(/\/(?:live_video|broadcast)\/([^/]+)/);
    if (twLive) {
      hints.broadcastId = twLive[1];
    }
    for (const [k, v] of u.searchParams.entries()) {
      if (v && k.length <= 32) {
        hints[`query:${k}`] = sanitizeText(v, 200);
      }
    }
  } catch {
    // ignore invalid base URL
  }
  return hints;
}

/**
 * Parses HLS (#EXTM3U / .m3u8) master and media playlists.
 */
export function parseHlsM3u8(bytes, baseUrl = '') {
  const text = readUtf8(bytes).replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  if (lines.length === 0 || !lines[0].startsWith('#EXTM3U')) {
    return { error: 'Assinatura #EXTM3U não encontrada' };
  }

  const out = {
    format: 'M3U8',
    summary: {
      playlistKind: 'Playlist HLS',
    },
    tags: {
      ...extractUrlIntel(baseUrl),
    },
    comments: [],
    variants: [],
    mediaTracks: [],
    initSegments: [],
    segments: [],
    streamUrls: [],
  };

  let totalDuration = 0;
  let pendingStreamInf = null;
  let pendingInf = null;
  let hasEndList = false;
  const programDateTimes = [];
  const customComments = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('#EXT-X-VERSION:')) {
      out.summary.hlsVersion = line.split(':')[1]?.trim();
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      out.summary.targetDurationSec = Number(line.split(':')[1]?.trim());
    } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      out.summary.mediaSequence = Number(line.split(':')[1]?.trim());
    } else if (line.startsWith('#EXT-X-PLAYLIST-TYPE:')) {
      out.summary.playlistType = line.split(':')[1]?.trim();
    } else if (line === '#EXT-X-INDEPENDENT-SEGMENTS') {
      out.summary.independentSegments = true;
    } else if (line === '#EXT-X-ENDLIST') {
      hasEndList = true;
    } else if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) {
      const dt = line.slice('#EXT-X-PROGRAM-DATE-TIME:'.length).trim();
      if (dt && !programDateTimes.includes(dt)) programDateTimes.push(dt);
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttrList(line.slice('#EXT-X-KEY:'.length));
      out.summary.encryptionMethod = attrs.METHOD || 'UNKNOWN';
      out.summary.encrypted = attrs.METHOD && attrs.METHOD.toUpperCase() !== 'NONE';
      if (attrs.URI) {
        out.tags.encryptionKeyUri = resolveStreamUrl(attrs.URI, baseUrl);
      }
      if (attrs.KEYFORMAT) out.tags.keyFormat = attrs.KEYFORMAT;
      if (attrs.IV) out.tags.encryptionIV = attrs.IV;
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttrList(line.slice('#EXT-X-MAP:'.length));
      if (attrs.URI) {
        const resolved = resolveStreamUrl(attrs.URI, baseUrl);
        if (!out.initSegments.includes(resolved)) {
          out.initSegments.push(resolved);
          out.streamUrls.push({
            kind: 'Init Segment (fMP4)',
            label: attrs.URI.split('/').pop() || 'init.mp4',
            url: resolved,
          });
        }
      }
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = parseAttrList(line.slice('#EXT-X-MEDIA:'.length));
      const resolved = attrs.URI ? resolveStreamUrl(attrs.URI, baseUrl) : null;
      const track = {
        type: attrs.TYPE || 'UNKNOWN',
        groupId: attrs['GROUP-ID'] || null,
        language: attrs.LANGUAGE || null,
        name: attrs.NAME || null,
        codecs: attrs.CHANNELS || null,
        url: resolved,
      };
      out.mediaTracks.push(track);
      if (resolved) {
        out.streamUrls.push({
          kind: `Faixa ${track.type}`,
          label: [track.name, track.language, track.groupId].filter(Boolean).join(' • ') || resolved,
          url: resolved,
        });
      }
    } else if (line.startsWith('#EXT-X-SESSION-DATA:')) {
      const attrs = parseAttrList(line.slice('#EXT-X-SESSION-DATA:'.length));
      if (attrs['DATA-ID']) {
        out.tags[`session:${attrs['DATA-ID']}`] = attrs.VALUE || attrs.URI || '';
      }
    } else if (line.startsWith('#EXT-X-DATERANGE:')) {
      const attrs = parseAttrList(line.slice('#EXT-X-DATERANGE:'.length));
      out.tags[`dateRange:${attrs.ID || i}`] = JSON.stringify(attrs);
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      pendingStreamInf = parseAttrList(line.slice('#EXT-X-STREAM-INF:'.length));
    } else if (line.startsWith('#EXTINF:')) {
      const body = line.slice('#EXTINF:'.length);
      const comma = body.indexOf(',');
      const dur = Number(comma >= 0 ? body.slice(0, comma) : body);
      const title = comma >= 0 ? body.slice(comma + 1).trim() : '';
      pendingInf = { duration: Number.isFinite(dur) ? dur : 0, title };
    } else if (line.startsWith('#') && !line.startsWith('#EXT')) {
      const c = sanitizeText(line.slice(1));
      if (c) customComments.push(c);
    } else if (!line.startsWith('#')) {
      const resolved = resolveStreamUrl(line, baseUrl);
      if (pendingStreamInf) {
        const bw = Number(pendingStreamInf.BANDWIDTH || 0);
        const avgBw = Number(pendingStreamInf['AVERAGE-BANDWIDTH'] || 0);
        const res = pendingStreamInf.RESOLUTION || null;
        const fps = pendingStreamInf['FRAME-RATE'] || null;
        const codecs = pendingStreamInf.CODECS || null;
        const labelParts = [
          res,
          fps ? `${fps}fps` : null,
          bw ? `${Math.round(bw / 1000)} kbps` : null,
          codecs,
        ].filter(Boolean);
        const variant = {
          label: labelParts.join(' • ') || resolved.split('/').pop(),
          bandwidthBps: bw || null,
          averageBandwidthBps: avgBw || null,
          resolution: res,
          frameRate: fps,
          codecs,
          audioGroup: pendingStreamInf.AUDIO || null,
          url: resolved,
        };
        out.variants.push(variant);
        out.streamUrls.push({
          kind: 'Variante HLS',
          label: variant.label,
          url: resolved,
        });
        pendingStreamInf = null;
      } else if (pendingInf) {
        totalDuration += pendingInf.duration;
        out.segments.push({
          duration: pendingInf.duration,
          title: pendingInf.title || null,
          url: resolved,
        });
        if (out.segments.length <= 20) {
          out.streamUrls.push({
            kind: `Segmento #${out.segments.length}`,
            label: `${pendingInf.duration.toFixed(2)}s • ${line.split('/').pop().split('?')[0]}`,
            url: resolved,
          });
        }
        pendingInf = null;
      }
    }
  }

  if (out.variants.length > 0) {
    out.summary.playlistKind = 'Master Playlist (Multi-Qualidade)';
    out.summary.variantCount = out.variants.length;
    out.summary.resolutions = [...new Set(out.variants.map((v) => v.resolution).filter(Boolean))].join(', ');
    out.summary.codecs = [...new Set(out.variants.map((v) => v.codecs).filter(Boolean))].join(' | ');
  } else if (out.segments.length > 0) {
    out.summary.playlistKind = hasEndList ? 'Media Playlist (VOD)' : 'Media Playlist (Live/Event)';
    out.summary.segmentCount = out.segments.length;
    out.summary.totalDurationSec = Number(totalDuration.toFixed(2));
    out.summary.totalDurationFormatted = formatDurationSec(totalDuration);
  }

  if (out.mediaTracks.length > 0) {
    out.summary.mediaTrackCount = out.mediaTracks.length;
  }

  if (programDateTimes.length > 0) {
    out.tags.programDateTimeStart = programDateTimes[0];
    if (programDateTimes.length > 1) {
      out.tags.programDateTimeEnd = programDateTimes[programDateTimes.length - 1];
    }
  }

  if (customComments.length > 0) {
    out.comments = customComments;
  }

  return out;
}

/**
 * Parses MPEG-DASH (.mpd) XML manifest metadata.
 */
export function parseDashMpd(bytes, baseUrl = '') {
  const text = readUtf8(bytes);
  if (!/<MPD\b/i.test(text)) {
    return { error: 'Tag raiz <MPD> não encontrada' };
  }

  const out = {
    format: 'MPD (MPEG-DASH)',
    summary: {},
    tags: { ...extractUrlIntel(baseUrl) },
    streamUrls: [],
  };

  const mpdAttrs = text.match(/<MPD\b([^>]*)>/i)?.[1] || '';
  const getAttr = (str, name) => {
    const m = str.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'));
    return m ? m[1] : null;
  };

  for (const attr of [
    'type',
    'profiles',
    'mediaPresentationDuration',
    'minBufferTime',
    'availabilityStartTime',
    'publishTime',
  ]) {
    const val = getAttr(mpdAttrs, attr);
    if (val) out.summary[attr] = val;
  }

  const baseUrls = [...text.matchAll(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/gi)].map((m) =>
    resolveStreamUrl(m[1], baseUrl)
  );
  if (baseUrls.length > 0) {
    baseUrls.slice(0, 20).forEach((u, idx) => {
      out.streamUrls.push({
        kind: 'DASH BaseURL',
        label: u.split('/').pop() || `BaseURL #${idx + 1}`,
        url: u,
      });
    });
  }

  const representations = [];
  for (const repMatch of text.matchAll(/<Representation\b([^>]*)>/gi)) {
    const a = repMatch[1];
    const w = getAttr(a, 'width');
    const h = getAttr(a, 'height');
    const bw = getAttr(a, 'bandwidth');
    const codecs = getAttr(a, 'codecs');
    const mime = getAttr(a, 'mimeType');
    representations.push(
      [w && h ? `${w}x${h}` : null, bw ? `${Math.round(Number(bw) / 1000)}kbps` : null, mime, codecs]
        .filter(Boolean)
        .join(' • ')
    );
  }
  if (representations.length > 0) {
    out.summary.representationCount = representations.length;
    out.tags.representations = representations.slice(0, 15).join(' | ');
  }

  const drmMatches = [...text.matchAll(/<ContentProtection\b([^>]*)>/gi)]
    .map((m) => getAttr(m[1], 'schemeIdUri') || getAttr(m[1], 'value'))
    .filter(Boolean);
  if (drmMatches.length > 0) {
    out.summary.drmProtected = true;
    out.tags.contentProtection = [...new Set(drmMatches)].join(', ');
  }

  return out;
}

/**
 * Parses MPEG-TS (.ts / .m2ts) packet headers, PIDs, PCR timestamps, and embedded ID3 packets.
 */
export function parseMpegTs(bytes) {
  let packetSize = 0;
  let startOffset = 0;

  if (
    bytes.length >= 188 * 3 &&
    bytes[0] === 0x47 &&
    bytes[188] === 0x47 &&
    bytes[376] === 0x47
  ) {
    packetSize = 188;
    startOffset = 0;
  } else if (
    bytes.length >= 192 * 3 &&
    bytes[4] === 0x47 &&
    bytes[196] === 0x47 &&
    bytes[388] === 0x47
  ) {
    packetSize = 192; // M2TS Blu-ray / AVCHD (4-byte arrival timestamp + 188-byte TS)
    startOffset = 4;
  } else {
    return { error: 'Sincronismo MPEG-TS (0x47) não detectado' };
  }

  const pids = new Set();
  let pcrFirst = null;
  let pcrLast = null;
  let id3Count = 0;
  let packetCount = 0;
  const maxInspect = Math.min(bytes.length, 4 * 1024 * 1024);

  for (let pos = startOffset; pos + 188 <= maxInspect; pos += packetSize) {
    if (bytes[pos] !== 0x47) break;
    packetCount++;
    const pid = ((bytes[pos + 1] & 0x1f) << 8) | bytes[pos + 2];
    pids.add(pid);

    const afc = (bytes[pos + 3] >> 4) & 0x03;
    let payloadOffset = pos + 4;
    if (afc === 2 || afc === 3) {
      const afLen = bytes[pos + 4];
      if (afLen >= 7 && (bytes[pos + 5] & 0x10) !== 0) {
        const base =
          bytes[pos + 6] * 33554432 +
          bytes[pos + 7] * 131072 +
          bytes[pos + 8] * 512 +
          bytes[pos + 9] * 2 +
          (bytes[pos + 10] >> 7);
        const pcrSec = base / 90000;
        if (pcrFirst === null) pcrFirst = pcrSec;
        pcrLast = pcrSec;
      }
      payloadOffset = pos + 5 + afLen;
    }

    if (afc === 1 || afc === 3) {
      if (payloadOffset + 12 <= pos + 188) {
        const sig = readAscii(bytes, payloadOffset, 3);
        const pesId3 = readAscii(bytes, payloadOffset + 9, 3);
        if (sig === 'ID3' || pesId3 === 'ID3') {
          id3Count++;
        }
      }
    }
  }

  const out = {
    format: packetSize === 192 ? 'M2TS' : 'MPEG-TS',
    summary: {
      packetSizeBytes: packetSize,
      inspectedPackets: packetCount,
      uniquePidCount: pids.size,
      pids: [...pids].map((p) => `0x${p.toString(16).padStart(4, '0')}`).join(', '),
      embeddedId3Packets: id3Count,
    },
    tags: {},
  };

  if (pcrFirst !== null && pcrLast !== null) {
    out.summary.pcrStartSec = Number(pcrFirst.toFixed(3));
    out.summary.pcrEndSec = Number(pcrLast.toFixed(3));
    if (pcrLast >= pcrFirst) {
      out.summary.pcrDurationSec = Number((pcrLast - pcrFirst).toFixed(3));
    }
  }

  return out;
}

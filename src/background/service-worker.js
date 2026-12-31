import { extractAllMetadata } from '../parsers/index.js';

const MENU_MEDIA = 'osint-extract-media';
const MENU_LINK = 'osint-extract-link';
const MENU_PAGE = 'osint-inspect-page';
const MAX_FILE_BYTES = 80 * 1024 * 1024; // 80 MB safety cap
const MAX_HISTORY = 20;

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_MEDIA,
      title: 'OSINT: Extrair metadados desta imagem/mídia',
      contexts: ['image', 'video', 'audio'],
    });
    chrome.contextMenus.create({
      id: MENU_LINK,
      title: 'OSINT: Extrair metadados do arquivo linkado',
      contexts: ['link'],
    });
    chrome.contextMenus.create({
      id: MENU_PAGE,
      title: 'OSINT: Inspecionar arquivo ou mídia da página',
      contexts: ['page', 'frame'],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenus();
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenus();
});

function openInspectorPanelSync(tab) {
  if (chrome.sidePanel?.open && tab?.id) {
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {
      if (tab?.windowId) {
        chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {
          chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/panel.html') });
        });
      } else {
        chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/panel.html') });
      }
    });
    return;
  }
  chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/panel.html') });
}

function guessFilename(url, contentDisposition = '') {
  if (contentDisposition) {
    const fnStar = contentDisposition.match(/filename\*\s*=\s*(?:UTF-8'')?([^;\r\n]+)/i);
    if (fnStar) {
      try {
        return decodeURIComponent(fnStar[1].replace(/["']/g, '').trim());
      } catch {
        return fnStar[1].replace(/["']/g, '').trim();
      }
    }
    const fn = contentDisposition.match(/filename\s*=\s*["']?([^"';\r\n]+)["']?/i);
    if (fn) return fn[1].trim();
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'data:') {
      const mime = url.slice(5, url.indexOf(';')).split('/')[1] || 'bin';
      return `data-uri.${mime}`;
    }
    const seg = parsed.pathname.split('/').filter(Boolean).pop();
    return seg ? decodeURIComponent(seg) : parsed.hostname || 'arquivo';
  } catch {
    return 'arquivo';
  }
}

async function fetchViaPageContext(tabId, url) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (targetUrl, maxBytes) => {
      const res = await fetch(targetUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      if (buf.byteLength > maxBytes) {
        throw new Error(`Arquivo excede o limite de ${(maxBytes / (1024 * 1024)).toFixed(0)} MB`);
      }
      const bytes = new Uint8Array(buf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      return {
        base64: btoa(binary),
        mimeType: res.headers.get('content-type') || '',
        contentDisposition: res.headers.get('content-disposition') || '',
      };
    },
    args: [url, MAX_FILE_BYTES],
  });

  const payload = results?.[0]?.result;
  if (!payload?.base64) throw new Error('Falha ao obter bytes no contexto da página');
  const raw = atob(payload.base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return {
    bytes,
    mimeType: payload.mimeType,
    contentDisposition: payload.contentDisposition,
  };
}

async function fetchTargetBytes(url, tabId = null) {
  if (!url) throw new Error('URL vazia');

  // blob: URLs can only be fetched inside the owning page origin
  if (url.startsWith('blob:')) {
    if (!tabId) throw new Error('URLs blob: exigem uma aba ativa para leitura.');
    try {
      return await fetchViaPageContext(tabId, url);
    } catch {
      throw new Error(
        'Esta URL blob: pertence a um buffer de streaming (MediaSource) e não pode ser baixada como arquivo único. Use a URL .m3u8/.mpd/.mp4 da rede ou inspecione a página.'
      );
    }
  }

  try {
    const response = await fetch(url, { credentials: 'omit' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} (${response.statusText || 'erro'})`);
    }
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > MAX_FILE_BYTES) {
      throw new Error(`Arquivo muito grande (${(contentLength / (1024 * 1024)).toFixed(1)} MB). Limite: 80 MB.`);
    }
    const buf = await response.arrayBuffer();
    if (buf.byteLength > MAX_FILE_BYTES) {
      throw new Error(`Arquivo excede o limite de 80 MB.`);
    }
    return {
      bytes: new Uint8Array(buf),
      mimeType: response.headers.get('content-type') || '',
      contentDisposition: response.headers.get('content-disposition') || '',
    };
  } catch (err) {
    // Fallback to active tab context (handles cookie-authenticated assets or same-origin restrictions)
    if (tabId && (url.startsWith('http://') || url.startsWith('https://'))) {
      return fetchViaPageContext(tabId, url);
    }
    throw err;
  }
}

async function collectPageMediaAndDocs(tabId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const metaTags = {};
      document.querySelectorAll('meta').forEach((el) => {
        const key = el.getAttribute('name') || el.getAttribute('property') || el.getAttribute('http-equiv');
        const content = el.getAttribute('content');
        if (key && content) metaTags[key] = content.slice(0, 500);
      });

      const docExtRegex = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|jpe?g|png|tiff?|webp|gif|svg|mp3|mp4|mov|m4a|m4s|m3u8|mpd|ts|zip)(\?|#|$)/i;
      const seen = new Set();
      const assets = [];

      const pushAsset = (url, kind, label) => {
        if (!url || seen.has(url)) return;
        if (!/^(https?:|data:|blob:)/i.test(url)) return;
        seen.add(url);
        assets.push({
          url,
          kind,
          label: (label || '').trim().slice(0, 120),
        });
      };

      document.querySelectorAll('img').forEach((img) => {
        const src = img.currentSrc || img.src;
        if (src) pushAsset(src, 'Imagem', img.alt || img.title || src.split('/').pop());
      });

      document.querySelectorAll('video, audio, source').forEach((el) => {
        const src = el.currentSrc || el.src;
        if (src) pushAsset(src, 'Mídia', src.split('/').pop());
      });

      document.querySelectorAll('a[href], embed[src], object[data], iframe[src]').forEach((el) => {
        const href = el.href || el.src || el.data;
        if (href && docExtRegex.test(href)) {
          pushAsset(href, 'Documento/Arquivo', el.textContent || href.split('/').pop());
        }
      });

      return {
        title: document.title,
        url: location.href,
        metaTags,
        assets: assets.slice(0, 120),
      };
    },
  });

  return results?.[0]?.result || null;
}

async function probeHlsStream(result, tabId) {
  const m = result.metadata;
  if (!m) return;

  try {
    let mediaPlaylistMeta = null;
    let probedVariantUrl = null;

    if (Array.isArray(m.variants) && m.variants.length > 0) {
      // Pick highest-bandwidth variant to inspect duration, segments, and init.mp4
      const sorted = [...m.variants].sort(
        (a, b) => (b.bandwidthBps || 0) - (a.bandwidthBps || 0)
      );
      const best = sorted[0];
      if (best?.url) {
        probedVariantUrl = best.url;
        const { bytes, mimeType } = await fetchTargetBytes(best.url, tabId);
        const sub = await extractAllMetadata(bytes, {
          url: best.url,
          filename: guessFilename(best.url),
          mimeType,
          sourceContext: 'hls-probe',
        });
        mediaPlaylistMeta = sub.metadata;
      }
    } else {
      mediaPlaylistMeta = m;
    }

    if (!mediaPlaylistMeta) return;

    const hlsProbe = {
      probedVariantUrl,
      summary: {
        playlistKind: mediaPlaylistMeta.summary?.playlistKind,
        segmentCount: mediaPlaylistMeta.summary?.segmentCount,
        totalDurationFormatted: mediaPlaylistMeta.summary?.totalDurationFormatted,
        targetDurationSec: mediaPlaylistMeta.summary?.targetDurationSec,
        programDateTimeStart: mediaPlaylistMeta.tags?.programDateTimeStart,
        programDateTimeEnd: mediaPlaylistMeta.tags?.programDateTimeEnd,
      },
      initSegment: null,
    };

    // Merge discovered segment URLs into streamUrls if master didn't have them
    if (probedVariantUrl && Array.isArray(mediaPlaylistMeta.streamUrls)) {
      for (const item of mediaPlaylistMeta.streamUrls.slice(0, 12)) {
        if (!m.streamUrls.some((existing) => existing.url === item.url)) {
          m.streamUrls.push(item);
        }
      }
    }

    const initUrl = mediaPlaylistMeta.initSegments?.[0];
    if (initUrl) {
      try {
        const { bytes: initBytes, mimeType: initMime } = await fetchTargetBytes(initUrl, tabId);
        const initParsed = await extractAllMetadata(initBytes, {
          url: initUrl,
          filename: guessFilename(initUrl),
          mimeType: initMime,
          sourceContext: 'hls-init-probe',
        });
        hlsProbe.initSegment = {
          url: initUrl,
          format: initParsed.file?.detectedFormat,
          sizeFormatted: initParsed.file?.sizeFormatted,
          sha256: initParsed.file?.sha256,
          summary: initParsed.metadata?.summary || {},
          tags: initParsed.metadata?.tags || {},
        };

        if (initParsed.metadata?.summary?.creationTime) {
          result.osint.timestamps.push({
            label: 'Criação (Init fMP4)',
            value: initParsed.metadata.summary.creationTime,
          });
        }
        if (initParsed.metadata?.summary?.modificationTime) {
          result.osint.timestamps.push({
            label: 'Modificação (Init fMP4)',
            value: initParsed.metadata.summary.modificationTime,
          });
        }
        if (initParsed.osint?.geolocation && !result.osint.geolocation) {
          result.osint.geolocation = initParsed.osint.geolocation;
        }
      } catch {
        // ignore init probe failure
      }
    }

    m.hlsProbe = hlsProbe;
  } catch {
    // Non-fatal: master/media playlist metadata is still preserved
  }
}

async function saveState(currentScan, pushToHistory = false) {
  const existing = await chrome.storage.session.get(['history']);
  let history = Array.isArray(existing.history) ? existing.history : [];

  if (pushToHistory && currentScan?.status === 'ready') {
    history = [currentScan, ...history.filter((h) => h.file?.url !== currentScan.file?.url || h.file?.sha256 !== currentScan.file?.sha256)].slice(
      0,
      MAX_HISTORY
    );
  }

  await chrome.storage.session.set({ currentScan, history });
  chrome.runtime.sendMessage({ type: 'SCAN_UPDATED', currentScan, history }).catch(() => {});
}

async function runUrlScan(targetUrl, sourceContext, tabId = null) {
  await saveState({
    status: 'loading',
    targetUrl,
    sourceContext,
    startedAt: new Date().toISOString(),
  });

  try {
    const { bytes, mimeType, contentDisposition } = await fetchTargetBytes(targetUrl, tabId);
    const filename = guessFilename(targetUrl, contentDisposition);

    // If user clicked "Inspecionar página atual" and it's an HTML document, run page media/doc discovery!
    const isHtml =
      mimeType.toLowerCase().includes('text/html') ||
      mimeType.toLowerCase().includes('application/xhtml+xml');

    if (sourceContext === 'page' && isHtml && tabId) {
      const discovery = await collectPageMediaAndDocs(tabId);
      if (discovery) {
        await saveState({
          status: 'page_discovery',
          targetUrl,
          discovery,
          scannedAt: new Date().toISOString(),
        });
        return;
      }
    }

    const result = await extractAllMetadata(bytes, {
      url: targetUrl,
      filename,
      mimeType,
      sourceContext,
    });

    // Automatic deep probe for HLS (.m3u8) playlists: inspect top variant and/or init.mp4 segment
    if (result.file.detectedFormat === 'M3U8') {
      await probeHlsStream(result, tabId);
    }

    await saveState(result, true);
  } catch (err) {
    // Special fallback for page context when fetch fails on protected HTML tab
    if (sourceContext === 'page' && tabId) {
      try {
        const discovery = await collectPageMediaAndDocs(tabId);
        if (discovery) {
          await saveState({
            status: 'page_discovery',
            targetUrl,
            discovery,
            scannedAt: new Date().toISOString(),
          });
          return;
        }
      } catch {
        // fall through to error state
      }
    }

    await saveState({
      status: 'error',
      targetUrl,
      sourceContext,
      error: err?.message || String(err),
      scannedAt: new Date().toISOString(),
    });
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Must invoke sidePanel.open synchronously inside the user-gesture callback!
  openInspectorPanelSync(tab);

  if (info.menuItemId === MENU_MEDIA && info.srcUrl) {
    runUrlScan(info.srcUrl, 'media', tab?.id ?? null);
    return;
  }

  if (info.menuItemId === MENU_LINK && info.linkUrl) {
    runUrlScan(info.linkUrl, 'link', tab?.id ?? null);
    return;
  }

  if (info.menuItemId === MENU_PAGE) {
    const url = info.frameUrl || info.pageUrl || tab?.url;
    if (url) {
      runUrlScan(url, 'page', tab?.id ?? null);
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'GET_STATE') {
    chrome.storage.session.get(['currentScan', 'history']).then((data) => {
      sendResponse({
        currentScan: data.currentScan || null,
        history: Array.isArray(data.history) ? data.history : [],
      });
    });
    return true;
  }

  if (msg?.type === 'SCAN_URL' && msg.url) {
    const tabId = msg.tabId ?? sender?.tab?.id ?? null;
    runUrlScan(msg.url, msg.sourceContext || 'manual', tabId).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg?.type === 'RECORD_LOCAL_SCAN' && msg.scan) {
    saveState(msg.scan, true).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg?.type === 'SELECT_HISTORY_ITEM' && msg.scan) {
    saveState(msg.scan, false).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg?.type === 'START_PICKER') {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id || !/^https?:/.test(tab.url || '')) {
          throw new Error('Abra uma página web (http/https) para selecionar uma imagem.');
        }
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['src/content/picker.js'],
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg?.type === 'PICKER_SELECTED' && msg.url) {
    runUrlScan(msg.url, 'picker', sender?.tab?.id ?? null);
    return false;
  }

  if (msg?.type === 'PICKER_CANCELLED') {
    return false;
  }

  if (msg?.type === 'CLEAR_HISTORY') {
    chrome.storage.session.set({ history: [] }).then(() => {
      chrome.runtime.sendMessage({ type: 'SCAN_UPDATED', history: [] }).catch(() => {});
      sendResponse({ ok: true });
    });
    return true;
  }

  return false;
});

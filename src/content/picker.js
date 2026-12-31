// OSINT Meta Inspector — seletor visual de mídia (picker)
// Injetado sob demanda pelo service worker. Destaca a imagem/vídeo sob o
// ponteiro; clique envia a URL para extração, Esc ou botão direito cancela.
(() => {
  if (window.__osintPickerActive) return;
  window.__osintPickerActive = true;

  const overlay = document.createElement('div');
  overlay.style.cssText = [
    'position:fixed', 'z-index:2147483646', 'pointer-events:none',
    'border:2px solid #22d3ee', 'background:rgba(34,211,238,.12)',
    'border-radius:4px', 'display:none', 'box-sizing:border-box',
  ].join(';');

  const tip = document.createElement('div');
  tip.style.cssText = [
    'position:fixed', 'z-index:2147483647', 'pointer-events:none',
    'background:#0f1115', 'color:#e2e8f0', 'border:1px solid #22d3ee',
    'border-radius:6px', 'padding:4px 8px', 'font:12px/1.4 system-ui,sans-serif',
    'display:none', 'max-width:70vw', 'white-space:nowrap',
    'overflow:hidden', 'text-overflow:ellipsis',
  ].join(';');
  tip.textContent = 'Clique para extrair metadados · Esc cancela';

  document.documentElement.append(overlay, tip);
  const prevCursor = document.documentElement.style.cursor;
  document.documentElement.style.cursor = 'crosshair';

  let current = null; // { el, url, kind }
  let streamUrlCache; // undefined = não buscado, null = não achou

  // Vídeo em streaming (blob:) não é arquivo, mas a URL real do MP4/HLS
  // costuma estar nos dados da página (Instagram: "video_versions") ou já
  // passou pela rede (PerformanceResourceTiming).
  function findStreamUrl() {
    if (streamUrlCache !== undefined) return streamUrlCache;
    streamUrlCache = null;
    try {
      const fromNetwork = performance
        .getEntriesByType('resource')
        .map((e) => e.name)
        .filter((u) => /\.(mp4|m3u8|mpd)(\?|#|$)/i.test(u));
      if (fromNetwork.length) {
        streamUrlCache = fromNetwork[fromNetwork.length - 1];
        return streamUrlCache;
      }
    } catch { /* segue para os scripts */ }
    try {
      for (const s of document.querySelectorAll('script')) {
        const text = s.textContent || '';
        if (!text.includes('video_versions') && !text.includes('.mp4')) continue;
        const matches = text.match(/https?:\\?\/\\?\/[^"'\s]+?\.mp4[^"'\s]*/g);
        if (matches?.length) {
          streamUrlCache = matches[0]
            .replace(/\\\//g, '/')
            .replace(/\\u0026/g, '&')
            .replace(/&amp;/g, '&');
          return streamUrlCache;
        }
      }
    } catch { /* sem URL de stream */ }
    return streamUrlCache;
  }

  function mediaUrl(el) {
    if (!el || el === overlay || el === tip) return null;
    const tag = el.tagName;
    if (tag === 'IMG') {
      let url = el.currentSrc || el.src;
      if (!url) return null;
      // X/Twitter serve miniatura (name=small/medium); pede o original,
      // que é onde qualquer metadado restante estaria.
      try {
        const u = new URL(url);
        if (u.hostname === 'pbs.twimg.com' && u.pathname.startsWith('/media/')) {
          u.searchParams.set('name', 'orig');
          url = u.href;
        }
      } catch { /* mantém a URL original */ }
      return { el, url, kind: 'Imagem' };
    }
    if (tag === 'VIDEO' || tag === 'AUDIO') {
      let url = el.currentSrc || el.src;
      // Instagram/Facebook/YouTube tocam via MediaSource (blob:), que não é
      // arquivo baixável. Nesse caso usa o poster/capa, que é imagem real.
      if (!url || url.startsWith('blob:')) {
        const stream = findStreamUrl();
        if (stream) return { el, url: stream, kind: 'Vídeo (URL real do stream)' };
        url = el.poster || el.closest('article, div')?.querySelector('img')?.src || '';
        return url && !url.startsWith('blob:')
          ? { el, url, kind: 'Capa do vídeo (streaming protegido)' }
          : null;
      }
      return { el, url, kind: tag === 'VIDEO' ? 'Vídeo' : 'Áudio' };
    }
    if (tag === 'SOURCE' && el.parentElement) return mediaUrl(el.parentElement);
    // Imagem de fundo CSS (comum em cards/banners)
    const bg = getComputedStyle(el).backgroundImage;
    const m = bg && bg.match(/url\(["']?(.*?)["']?\)/);
    if (m && m[1] && !m[1].startsWith('data:image/svg')) {
      return { el, url: new URL(m[1], location.href).href, kind: 'Imagem de fundo' };
    }
    // Elemento sobreposto à imagem (ex.: X/Twitter coloca divs sobre a foto):
    // procura mídia dentro do ancestral próximo ou sob o ponto do clique.
    const inner = el.querySelector?.('img, video');
    if (inner) return mediaUrl(inner);
    return null;
  }

  function findAt(x, y) {
    for (const el of document.elementsFromPoint(x, y)) {
      const found = mediaUrl(el);
      if (found) return found;
    }
    return null;
  }

  function show(found, x, y) {
    current = found;
    if (!found) {
      overlay.style.display = 'none';
      tip.style.display = 'block';
      tip.textContent = 'Passe sobre uma imagem ou vídeo · Esc cancela';
    } else {
      const r = found.el.getBoundingClientRect();
      overlay.style.display = 'block';
      overlay.style.left = r.left + 'px';
      overlay.style.top = r.top + 'px';
      overlay.style.width = r.width + 'px';
      overlay.style.height = r.height + 'px';
      const nat = found.el.naturalWidth
        ? ` · ${found.el.naturalWidth}×${found.el.naturalHeight}`
        : '';
      tip.textContent = `${found.kind}${nat} — clique para extrair`;
      tip.style.display = 'block';
    }
    tip.style.left = Math.min(x + 14, innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = Math.min(y + 18, innerHeight - 36) + 'px';
  }

  function cleanup() {
    window.__osintPickerActive = false;
    document.documentElement.style.cursor = prevCursor;
    overlay.remove();
    tip.remove();
    removeEventListener('mousemove', onMove, true);
    removeEventListener('click', onClick, true);
    removeEventListener('contextmenu', onCancel, true);
    removeEventListener('keydown', onKey, true);
    removeEventListener('scroll', onScroll, true);
  }

  function onMove(e) {
    show(findAt(e.clientX, e.clientY), e.clientX, e.clientY);
  }

  function onClick(e) {
    const found = current || findAt(e.clientX, e.clientY);
    e.preventDefault();
    e.stopPropagation();
    cleanup();
    if (found?.url) {
      chrome.runtime.sendMessage({ type: 'PICKER_SELECTED', url: found.url });
    }
  }

  function onCancel(e) {
    e.preventDefault();
    e.stopPropagation();
    cleanup();
    chrome.runtime.sendMessage({ type: 'PICKER_CANCELLED' });
  }

  function onKey(e) {
    if (e.key === 'Escape') onCancel(e);
  }

  function onScroll() {
    if (current) show(current, 0, 0);
  }

  addEventListener('mousemove', onMove, true);
  addEventListener('click', onClick, true);
  addEventListener('contextmenu', onCancel, true);
  addEventListener('keydown', onKey, true);
  addEventListener('scroll', onScroll, true);
  show(null, innerWidth / 2, 24);
})();

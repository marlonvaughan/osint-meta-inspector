import { extractAllMetadata } from '../parsers/index.js';

const viewLoading = document.getElementById('view-loading');
const loadingUrl = document.getElementById('loading-url');
const viewError = document.getElementById('view-error');
const errorMessage = document.getElementById('error-message');
const viewDiscovery = document.getElementById('view-discovery');
const viewResults = document.getElementById('view-results');
const viewHistory = document.getElementById('view-history');
const historyList = document.getElementById('history-list');
const urlForm = document.getElementById('url-form');
const urlInput = document.getElementById('url-input');
const fileInput = document.getElementById('file-input');
const dropZone = document.getElementById('drop-zone');

let activeResult = null;
let currentFilter = '';

const SECTION_LABELS = {
  summary: 'Resumo Técnico',
  ifd0: 'IFD0 (Imagem Principal)',
  exif: 'EXIF (Câmera e Exposição)',
  gpsRaw: 'GPS (Dados Brutos)',
  interop: 'Interoperabilidade EXIF',
  iptc: 'IPTC-IIM (Imprensa / Autor)',
  xmp: 'XMP / RDF (Adobe / Dublin Core)',
  info: 'PDF Dicionário /Info',
  coreProps: 'Propriedades Principais (Core)',
  appProps: 'Propriedades da Aplicação (App)',
  customProps: 'Propriedades Personalizadas',
  textChunks: 'Chunks de Texto PNG',
  tags: 'Tags / Parâmetros (ID3 / QuickTime / Stream)',
  hlsProbeSummary: 'Sondagem da Variante HLS',
  hlsInitSummary: 'Metadados do Segmento Inicial (init.mp4)',
  hlsInitTags: 'Átomos do Segmento Inicial (init.mp4)',
  svgInfo: 'Metadados SVG',
  comments: 'Comentários Embutidos',
  commentAuthors: 'Autores de Comentários',
  uris: 'URIs / Links Internos do PDF',
  embeddedMedia: 'Mídias Embutidas no Documento',
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = 'Copiado!';
      setTimeout(() => {
        btn.textContent = orig;
      }, 1200);
    }
  } catch {
    // ignore clipboard errors
  }
}

function hideAllViews() {
  viewLoading.classList.add('hidden');
  viewError.classList.add('hidden');
  viewDiscovery.classList.add('hidden');
  viewResults.classList.add('hidden');
}

function downloadBlob(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function flattenForExport(result) {
  const rows = [];
  const pushObj = (section, obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      const val = Array.isArray(v) ? v.join(' | ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
      rows.push({ section, key: k, value: val });
    }
  };
  pushObj('file', result.file);
  if (result.osint?.geolocation) pushObj('geolocation', result.osint.geolocation);
  const m = result.metadata || {};
  for (const key of [
    'summary',
    'ifd0',
    'exif',
    'iptc',
    'xmp',
    'info',
    'coreProps',
    'appProps',
    'customProps',
    'textChunks',
    'tags',
    'svgInfo',
  ]) {
    pushObj(key, m[key]);
  }
  if (m.gps?.raw) pushObj('gpsRaw', m.gps.raw);
  return rows;
}

function exportCsv(result) {
  const rows = flattenForExport(result);
  const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const csv = ['Secao,Campo,Valor', ...rows.map((r) => `${esc(r.section)},${esc(r.key)},${esc(r.value)}`)].join('\n');
  downloadBlob(`${result.file?.filename || 'metadata'}.osint.csv`, csv, 'text/csv;charset=utf-8');
}

function exportMarkdown(result) {
  const lines = [
    `# Relatório OSINT — ${result.file?.filename || 'arquivo'}`,
    '',
    `- **Formato**: ${result.file?.detectedFormat}`,
    `- **Tamanho**: ${result.file?.sizeFormatted} (${result.file?.sizeBytes} bytes)`,
    `- **URL**: ${result.file?.url || 'Arquivo local'}`,
    `- **SHA-256**: \`${result.file?.sha256 || '-'}\``,
    `- **SHA-1**: \`${result.file?.sha1 || '-'}\``,
    `- **Analisado em**: ${result.file?.scannedAt}`,
    '',
  ];
  if (result.osint?.geolocation) {
    const g = result.osint.geolocation;
    lines.push('## Geolocalização (GPS)', `- **Coordenadas**: \`${g.latitude}, ${g.longitude}\``);
    if (g.altitudeMeters !== null) lines.push(`- **Altitude**: ${g.altitudeMeters} m`);
    lines.push(`- **Google Maps**: ${g.googleMapsUrl}`, '');
  }
  const rows = flattenForExport(result);
  let currentSec = '';
  for (const r of rows) {
    if (r.section === 'file') continue;
    if (r.section !== currentSec) {
      currentSec = r.section;
      lines.push(`## ${SECTION_LABELS[currentSec] || currentSec}`, '', '| Campo | Valor |', '|---|---|');
    }
    lines.push(`| ${r.key.replace(/\|/g, '\\|')} | ${r.value.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`);
  }
  downloadBlob(`${result.file?.filename || 'metadata'}.osint.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
}

function renderKeyValueSection(sectionKey, dataObj, filterText, defaultOpen = true) {
  if (!dataObj) return null;
  let entries;
  if (Array.isArray(dataObj)) {
    if (dataObj.length === 0) return null;
    entries = dataObj.map((item, idx) => [`#${idx + 1}`, item]);
  } else if (typeof dataObj === 'object') {
    entries = Object.entries(dataObj);
  } else {
    return null;
  }

  if (entries.length === 0) return null;
  const q = filterText.trim().toLowerCase();
  const filtered = q
    ? entries.filter(([k, v]) => {
        const vs = Array.isArray(v) ? v.join(' ') : String(v);
        return k.toLowerCase().includes(q) || vs.toLowerCase().includes(q);
      })
    : entries;

  if (filtered.length === 0) return null;

  const details = el('details', { className: 'meta-section', open: defaultOpen ? '' : null });
  const summaryEl = el('summary', {}, [
    el('span', { textContent: SECTION_LABELS[sectionKey] || sectionKey }),
    el('span', { className: 'badge', textContent: `${filtered.length}` }),
  ]);
  details.appendChild(summaryEl);

  const table = el('table', { className: 'meta-table' });
  const tbody = el('tbody');
  for (const [k, v] of filtered) {
    const valStr = Array.isArray(v)
      ? v.join(', ')
      : typeof v === 'object' && v !== null
        ? JSON.stringify(v)
        : String(v);
    const tr = el('tr', {}, [
      el('th', { textContent: k }),
      el('td', { textContent: valStr }),
    ]);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  details.appendChild(table);
  return details;
}

function renderResults(result) {
  activeResult = result;
  hideAllViews();
  viewResults.classList.remove('hidden');
  viewResults.innerHTML = '';

  const f = result.file || {};
  const osint = result.osint || {};
  const m = result.metadata || {};

  // 1. File Header Card
  const fileCard = el('div', { className: 'card file-header' }, [
    el('div', { className: 'file-title-row' }, [
      el('div', { className: 'file-name', textContent: f.filename || 'arquivo' }),
      el('span', { className: 'badge', textContent: f.detectedFormat || '?' }),
    ]),
    el('div', {
      className: 'muted',
      style: 'font-size:11px; word-break:break-all;',
      textContent: `${f.sizeFormatted || ''} • ${f.url || 'Arquivo local'}`,
    }),
    f.url && /^https?:/.test(f.url)
      ? el('div', { style: 'margin-top:8px; display:flex; gap:6px;' }, [
          el('button', {
            className: 'btn btn-primary btn-sm',
            textContent: 'Baixar arquivo',
            onClick: () => {
              if (chrome.downloads?.download) {
                chrome.downloads.download({ url: f.url, filename: f.filename || undefined });
              } else {
                window.open(f.url, '_blank');
              }
            },
          }),
          el('button', {
            className: 'btn btn-sm',
            textContent: 'Copiar URL',
            onClick: (e) => copyText(f.url, e.currentTarget),
          }),
        ])
      : null,
    f.sha256
      ? el('div', { className: 'hash-row' }, [
          el('span', { textContent: 'SHA256' }),
          el('span', { className: 'hash-val', textContent: f.sha256, title: f.sha256 }),
          el('button', {
            className: 'btn btn-sm',
            textContent: 'Copiar',
            onClick: (e) => copyText(f.sha256, e.currentTarget),
          }),
        ])
      : null,
    f.sha1
      ? el('div', { className: 'hash-row' }, [
          el('span', { textContent: 'SHA1' }),
          el('span', { className: 'hash-val', textContent: f.sha1, title: f.sha1 }),
          el('button', {
            className: 'btn btn-sm',
            textContent: 'Copiar',
            onClick: (e) => copyText(f.sha1, e.currentTarget),
          }),
        ])
      : null,
  ]);
  viewResults.appendChild(fileCard);

  // 2. GPS Box (if present)
  if (osint.geolocation) {
    const g = osint.geolocation;
    const coordStr = `${g.latitude}, ${g.longitude}`;
    const gpsBox = el('div', { className: 'gps-box' }, [
      el('div', { className: 'card-title', style: 'margin-bottom:2px; color:#6ee7b7;', textContent: 'Geolocalização Detectada (GPS)' }),
      el('div', { className: 'gps-coords', textContent: coordStr }),
      g.altitudeMeters !== null || g.timestamp
        ? el('div', {
            className: 'muted',
            style: 'font-size:11px; margin-bottom:8px;',
            textContent: [
              g.altitudeMeters !== null ? `Altitude: ${g.altitudeMeters} m` : null,
              g.timestamp ? `Horário GPS: ${g.timestamp}` : null,
            ]
              .filter(Boolean)
              .join(' • '),
          })
        : null,
      el('div', { className: 'gps-actions' }, [
        el('a', {
          className: 'btn btn-primary btn-sm',
          href: g.googleMapsUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          textContent: 'Google Maps',
        }),
        el('a', {
          className: 'btn btn-sm',
          href: g.openStreetMapUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          textContent: 'OpenStreetMap',
        }),
        el('button', {
          className: 'btn btn-sm',
          textContent: 'Copiar Coordenadas',
          onClick: (e) => copyText(coordStr, e.currentTarget),
        }),
      ]),
    ]);
    viewResults.appendChild(gpsBox);
  }

  // 3. OSINT Alerts
  if (Array.isArray(osint.alerts) && osint.alerts.length > 0) {
    const alertCard = el('div', { className: 'card' }, [
      el('div', { className: 'card-title', textContent: `Sinais OSINT & Forenses (${osint.alerts.length})` }),
      el(
        'div',
        { className: 'alert-list' },
        osint.alerts.map((a) =>
          el('div', { className: `alert-item level-${a.level || 'info'}` }, [
            el('div', { className: 'alert-title', textContent: a.title }),
            el('div', { className: 'alert-detail', textContent: a.detail }),
          ])
        )
      ),
    ]);
    viewResults.appendChild(alertCard);
  }

  // 4. Intel Highlights
  const hasIntel =
    osint.identities?.length ||
    osint.devices?.length ||
    osint.software?.length ||
    osint.timestamps?.length;
  if (hasIntel) {
    const grid = el('div', { className: 'intel-grid' });
    const addBlock = (label, items) => {
      if (!items?.length) return;
      grid.appendChild(
        el('div', { className: 'intel-block' }, [
          el('div', { className: 'intel-label', textContent: label }),
          el(
            'div',
            { className: 'chip-list' },
            items.map((item) => el('span', { className: 'chip', textContent: item }))
          ),
        ])
      );
    };
    addBlock('Identidades / Autores / Org', osint.identities);
    addBlock('Dispositivo / Câmera / Serial', osint.devices);
    addBlock('Software / Produtor / Ferramenta', osint.software);
    if (osint.timestamps?.length) {
      addBlock(
        'Linha do Tempo',
        osint.timestamps.map((t) => `${t.label}: ${t.value}`)
      );
    }
    viewResults.appendChild(
      el('div', { className: 'card' }, [
        el('div', { className: 'card-title', textContent: 'Inteligência Extraída' }),
        grid,
      ])
    );
  }

  // 4b. Stream Variants / Segments (HLS / DASH)
  if (Array.isArray(m.streamUrls) && m.streamUrls.length > 0) {
    const streamCard = el('div', { className: 'card' }, [
      el('div', { className: 'card-title', textContent: `Variantes, Faixas & Segmentos (${m.streamUrls.length})` }),
      el(
        'div',
        { className: 'asset-list' },
        m.streamUrls.map((item) =>
          el('div', { className: 'asset-row' }, [
            el('div', { className: 'asset-info' }, [
              el('div', { className: 'asset-label', textContent: `[${item.kind}] ${item.label || item.url}` }),
              el('div', { className: 'asset-url', textContent: item.url }),
            ]),
            el('button', {
              className: 'btn btn-primary btn-sm',
              textContent: 'Extrair',
              onClick: () => {
                chrome.runtime.sendMessage({
                  type: 'SCAN_URL',
                  url: item.url,
                  sourceContext: 'stream',
                });
              },
            }),
          ])
        )
      ),
    ]);
    viewResults.appendChild(streamCard);
  }

  // 5. Export & Filter Toolbar
  const filterInput = el('input', {
    type: 'search',
    placeholder: 'Filtrar campos ou valores (ex: serial, GPS, software, author)...',
    value: currentFilter,
    onInput: (e) => {
      currentFilter = e.target.value;
      renderMetadataSections(sectionsContainer, m, currentFilter);
    },
  });

  const toolbar = el('div', { className: 'card' }, [
    el('div', { className: 'toolbar-row', style: 'margin-bottom:8px;' }, [
      el('button', {
        className: 'btn btn-sm',
        textContent: 'Exportar JSON',
        onClick: () =>
          downloadBlob(
            `${f.filename || 'metadata'}.osint.json`,
            JSON.stringify(result, null, 2),
            'application/json'
          ),
      }),
      el('button', {
        className: 'btn btn-sm',
        textContent: 'Exportar CSV',
        onClick: () => exportCsv(result),
      }),
      el('button', {
        className: 'btn btn-sm',
        textContent: 'Exportar Markdown',
        onClick: () => exportMarkdown(result),
      }),
      el('button', {
        className: 'btn btn-sm',
        textContent: 'Copiar JSON',
        onClick: (e) => copyText(JSON.stringify(result, null, 2), e.currentTarget),
      }),
    ]),
    filterInput,
  ]);
  viewResults.appendChild(toolbar);

  const sectionsContainer = el('div', { style: 'display:flex; flex-direction:column; gap:8px;' });
  viewResults.appendChild(sectionsContainer);
  renderMetadataSections(sectionsContainer, m, currentFilter);
}

function renderMetadataSections(container, m, filterText) {
  container.innerHTML = '';
  const ordered = [
    ['summary', m.summary, true],
    ['ifd0', m.ifd0, true],
    ['exif', m.exif, true],
    ['gpsRaw', m.gps?.raw, false],
    ['iptc', m.iptc, true],
    ['xmp', m.xmp, true],
    ['info', m.info, true],
    ['coreProps', m.coreProps, true],
    ['appProps', m.appProps, true],
    ['customProps', m.customProps, true],
    ['textChunks', m.textChunks, true],
    ['tags', m.tags, true],
    ['hlsProbeSummary', m.hlsProbe?.summary, true],
    ['hlsInitSummary', m.hlsProbe?.initSegment?.summary, true],
    ['hlsInitTags', m.hlsProbe?.initSegment?.tags, true],
    ['svgInfo', m.svgInfo, true],
    ['comments', m.comments, true],
    ['commentAuthors', m.commentAuthors, true],
    ['uris', m.uris, false],
    ['embeddedMedia', m.embeddedMedia, false],
    ['interop', m.interop, false],
  ];

  let count = 0;
  for (const [key, obj, open] of ordered) {
    const sec = renderKeyValueSection(key, obj, filterText, open);
    if (sec) {
      container.appendChild(sec);
      count++;
    }
  }

  if (count === 0) {
    container.appendChild(
      el('div', {
        className: 'card muted',
        textContent: filterText
          ? 'Nenhum campo corresponde ao filtro.'
          : 'Nenhum metadado adicional encontrado neste arquivo (pode ter sido removido por sanitização da plataforma).',
      })
    );
  }
}

function renderDiscovery(state) {
  hideAllViews();
  viewDiscovery.classList.remove('hidden');
  viewDiscovery.innerHTML = '';

  const d = state.discovery || {};
  viewDiscovery.appendChild(
    el('div', { className: 'card' }, [
      el('div', { className: 'card-title', textContent: 'Descoberta de Mídias & Documentos da Página' }),
      el('div', { style: 'font-weight:600;', textContent: d.title || d.url || '' }),
      el('div', { className: 'muted', style: 'font-size:11px; word-break:break-all;', textContent: d.url || '' }),
    ])
  );

  const metaSection = renderKeyValueSection('Meta Tags HTML (<meta>)', d.metaTags, '', false);
  if (metaSection) viewDiscovery.appendChild(metaSection);

  const assets = Array.isArray(d.assets) ? d.assets : [];
  const assetCard = el('div', { className: 'card' }, [
    el('div', { className: 'card-title', textContent: `Arquivos Encontrados (${assets.length})` }),
  ]);

  if (assets.length === 0) {
    assetCard.appendChild(el('div', { className: 'muted', textContent: 'Nenhuma imagem ou documento linkado encontrado.' }));
  } else {
    const list = el('div', { className: 'asset-list' });
    for (const asset of assets) {
      list.appendChild(
        el('div', { className: 'asset-row' }, [
          el('div', { className: 'asset-info' }, [
            el('div', { className: 'asset-label', textContent: `[${asset.kind}] ${asset.label || asset.url}` }),
            el('div', { className: 'asset-url', textContent: asset.url }),
          ]),
          el('button', {
            className: 'btn btn-primary btn-sm',
            textContent: 'Extrair',
            onClick: () => {
              chrome.runtime.sendMessage({
                type: 'SCAN_URL',
                url: asset.url,
                sourceContext: 'discovery',
              });
            },
          }),
        ])
      );
    }
    assetCard.appendChild(list);
  }
  viewDiscovery.appendChild(assetCard);
}

function renderHistory(history) {
  if (!Array.isArray(history) || history.length === 0) {
    viewHistory.classList.add('hidden');
    return;
  }
  viewHistory.classList.remove('hidden');
  historyList.innerHTML = '';

  for (const item of history) {
    const row = el(
      'div',
      {
        className: 'history-row',
        onClick: () => {
          chrome.runtime.sendMessage({ type: 'SELECT_HISTORY_ITEM', scan: item });
          renderState(item, history);
        },
      },
      [
        el('div', { style: 'min-width:0; flex:1;' }, [
          el('div', {
            style: 'font-weight:600; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;',
            textContent: item.file?.filename || 'arquivo',
          }),
          el('div', {
            className: 'muted',
            style: 'font-size:10px;',
            textContent: `${item.file?.detectedFormat || '?'} • ${item.file?.sizeFormatted || ''}${item.osint?.geolocation ? ' • GPS' : ''}`,
          }),
        ]),
        el('span', { className: 'badge', textContent: item.file?.detectedFormat || '?' }),
      ]
    );
    historyList.appendChild(row);
  }
}

function renderState(currentScan, history) {
  if (history !== undefined) renderHistory(history);
  if (!currentScan) {
    hideAllViews();
    return;
  }
  if (currentScan.status === 'loading') {
    hideAllViews();
    loadingUrl.textContent = currentScan.targetUrl || '';
    viewLoading.classList.remove('hidden');
    return;
  }
  if (currentScan.status === 'error') {
    hideAllViews();
    errorMessage.textContent = currentScan.error || 'Falha desconhecida';
    viewError.classList.remove('hidden');
    return;
  }
  if (currentScan.status === 'page_discovery') {
    renderDiscovery(currentScan);
    return;
  }
  if (currentScan.status === 'ready') {
    renderResults(currentScan);
  }
}

async function handleLocalFile(file) {
  if (!file) return;
  hideAllViews();
  loadingUrl.textContent = file.name;
  viewLoading.classList.remove('hidden');

  try {
    const buffer = await file.arrayBuffer();
    const result = await extractAllMetadata(buffer, {
      filename: file.name,
      mimeType: file.type,
      sourceContext: 'local',
    });
    chrome.runtime.sendMessage({ type: 'RECORD_LOCAL_SCAN', scan: result });
    renderResults(result);
  } catch (err) {
    hideAllViews();
    errorMessage.textContent = err?.message || String(err);
    viewError.classList.remove('hidden');
  }
}

// Event listeners
urlForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const target = urlInput.value.trim();
  if (!target) return;
  chrome.runtime.sendMessage({ type: 'SCAN_URL', url: target, sourceContext: 'manual' });
});

document.getElementById('btn-pick-image').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'START_PICKER' }).catch(() => null);
  if (res && !res.ok) {
    errorMessage.textContent = res.error || 'Não foi possível ativar o seletor nesta página.';
    hideAllViews();
    viewError.classList.remove('hidden');
  }
});

document.getElementById('btn-pick-file').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  if (fileInput.files?.[0]) handleLocalFile(fileInput.files[0]);
  fileInput.value = '';
});

document.getElementById('btn-open-tab').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/panel.html') });
});

document.getElementById('btn-clear-history').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CLEAR_HISTORY' });
});

['dragenter', 'dragover'].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
});
['dragleave', 'drop'].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
  });
});
dropZone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleLocalFile(file);
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'SCAN_UPDATED') {
    renderState(msg.currentScan, msg.history);
  }
});

// Initial load
chrome.runtime.sendMessage({ type: 'GET_STATE' }, (resp) => {
  if (resp) renderState(resp.currentScan, resp.history);
});

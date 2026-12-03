import { extractAllMetadata } from '../parsers/index.js';

const lastScanCard = document.getElementById('last-scan-card');
const lastScanSummary = document.getElementById('last-scan-summary');
const fileInput = document.getElementById('popup-file-input');

async function openSidePanelInCurrentWindow() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (chrome.sidePanel?.open && tab?.id) {
    await chrome.sidePanel.open({ tabId: tab.id });
    window.close();
    return;
  }
  chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/panel.html') });
  window.close();
}

document.getElementById('btn-sidepanel').addEventListener('click', () => {
  openSidePanelInCurrentWindow().catch(() => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/panel.html') });
  });
});

document.getElementById('popup-url-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = document.getElementById('popup-url-input').value.trim();
  if (!url) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (chrome.sidePanel?.open && tab?.id) {
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  }
  chrome.runtime.sendMessage({ type: 'SCAN_URL', url, sourceContext: 'manual' });
  window.close();
});

document.getElementById('btn-scan-tab').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return;
  if (chrome.sidePanel?.open && tab?.id) {
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  }
  chrome.runtime.sendMessage({
    type: 'SCAN_URL',
    url: tab.url,
    sourceContext: 'page',
    tabId: tab.id,
  });
  window.close();
});

document.getElementById('btn-local-file').addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  const buf = await file.arrayBuffer();
  const result = await extractAllMetadata(buf, {
    filename: file.name,
    mimeType: file.type,
    sourceContext: 'local',
  });
  await chrome.runtime.sendMessage({ type: 'RECORD_LOCAL_SCAN', scan: result });
  await openSidePanelInCurrentWindow().catch(() => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/panel.html') });
  });
});

chrome.runtime.sendMessage({ type: 'GET_STATE' }, (resp) => {
  const scan = resp?.currentScan;
  if (scan?.status === 'ready' && scan.file) {
    lastScanCard.classList.remove('hidden');
    lastScanSummary.textContent = '';

    const nameEl = document.createElement('div');
    nameEl.style.fontWeight = '700';
    nameEl.textContent = `${scan.file.filename} (${scan.file.detectedFormat})`;

    const metaEl = document.createElement('div');
    metaEl.className = 'muted';
    metaEl.style.marginTop = '3px';
    const gpsInfo = scan.osint?.geolocation
      ? ` • GPS: ${scan.osint.geolocation.latitude}, ${scan.osint.geolocation.longitude}`
      : '';
    metaEl.textContent = `${scan.file.sizeFormatted}${gpsInfo}`;

    lastScanSummary.appendChild(nameEl);
    lastScanSummary.appendChild(metaEl);
  }
});

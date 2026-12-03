if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

let appState = {
  files: [],
  folders: JSON.parse(localStorage.getItem('dox_folders') || '["Favorites", "Work", "Study"]'),
  currentFolder: 'ALL',
  activeFile: null,
  selectedFileForPlaylist: null,
  convertSourceFiles: [],
  lastConvertedBlob: null,
  lastConvertedName: null,
  lastConvertedId: null,
  currentExcelWorkbook: null,
  currentExcelZip: null,
  totalItemsCount: 1
};

const EDITABLE_EXTS = ['txt', 'js', 'html', 'htm', 'css', 'json', 'md', 'csv', 'py', 'xml', 'log', 'ini', 'sql', 'ts', 'php', 'java', 'c', 'cpp', 'sh', 'bat', 'yaml'];

const ALL_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf',
  'txt', 'md', 'csv', 'tsv', 'log', 'ini', 'env', 'cfg', 'conf', 'tex',
  'html', 'htm', 'htmls', 'htaccess', 'css', 'scss', 'js', 'jsx', 'ts', 'tsx', 'json', 'xml', 'yaml', 'yml',
  'py', 'java', 'c', 'cpp', 'h', 'cs', 'php', 'rb', 'go', 'rs', 'swift', 'kt', 'sql', 'db', 'sh', 'bat',
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico',
  'mp3', 'wav', 'ogg', 'mp4', 'webm', 'mkv', 'zip', 'rar', '7z', 'apk', 'l5x'
];

// ==========================================
// INDEXED-DB STORAGE
// ==========================================
const DB_NAME = 'DoxLargeStorageDB';
const STORE_NAME = 'files';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbSaveFile(fileObj) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(fileObj);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function dbGetAllFiles() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result.sort((a, b) => b.createdAt - a.createdAt));
    req.onerror = () => reject(req.error);
  });
}

async function dbDeleteFile(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ==========================================
// 5-SECOND AUTO-HIDING TOP BAR (TAP TO REVEAL)
// ==========================================
let topBarAutoHideTimer = null;

function showViewerTopBar(autoHide = true) {
  const bar = document.getElementById('viewerTopBar');
  if (!bar) return;
  bar.classList.add('visible');
  clearTimeout(topBarAutoHideTimer);

  // Keep bar permanently visible only while editing text
  const isEditing = !document.getElementById('editorArea').classList.contains('hidden');
  if (autoHide && !isEditing) {
    topBarAutoHideTimer = setTimeout(() => {
      bar.classList.remove('visible');
    }, 5000);
  }
}

function hideViewerTopBar() {
  const bar = document.getElementById('viewerTopBar');
  if (bar) bar.classList.remove('visible');
  clearTimeout(topBarAutoHideTimer);
}

function setupViewerTapToggle() {
  const wrapper = document.getElementById('viewerScrollWrapper');
  let touchStartX = 0, touchStartY = 0, touchStartTime = 0, wasMultiTouch = false;

  wrapper.addEventListener('touchstart', (e) => {
    if (e.touches.length > 1) {
      wasMultiTouch = true;
      return;
    }
    wasMultiTouch = false;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    touchStartTime = Date.now();
  }, { passive: true });

  wrapper.addEventListener('touchend', (e) => {
    if (wasMultiTouch || e.changedTouches.length === 0) return;
    const dx = Math.abs(e.changedTouches[0].clientX - touchStartX);
    const dy = Math.abs(e.changedTouches[0].clientY - touchStartY);
    const dt = Date.now() - touchStartTime;

    // Single quick tap (not a scroll or pinch) reveals top bar for 5 seconds!
    if (dx < 10 && dy < 10 && dt < 300) {
      const bar = document.getElementById('viewerTopBar');
      if (bar.classList.contains('visible')) {
        hideViewerTopBar();
      } else {
        showViewerTopBar(true);
      }
    }
  }, { passive: true });
}

// ==========================================
// FOCAL-POINT PINCH ZOOM (IN & OUT AT EXACT FINGER POSITION)
// ==========================================
let zoomScale = 1;
let baseW = 0;
let baseH = 0;
let pinchStartDist = 0;
let pinchStartScale = 1;

function captureBaseDimensions() {
  const target = document.getElementById('viewerZoomTarget');
  const spacer = document.getElementById('viewerZoomSpacer');
  const wrapper = document.getElementById('viewerScrollWrapper');
  zoomScale = 1;
  target.style.transform = 'scale(1)';
  target.style.width = Math.max(wrapper.clientWidth, target.scrollWidth) + 'px';
  baseW = target.scrollWidth;
  baseH = target.scrollHeight;
  spacer.style.width = baseW + 'px';
  spacer.style.height = baseH + 'px';
}

function setupPinchToZoom() {
  const wrapper = document.getElementById('viewerScrollWrapper');
  const target = document.getElementById('viewerZoomTarget');
  const spacer = document.getElementById('viewerZoomSpacer');

  wrapper.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      if (!baseW) captureBaseDimensions();
      pinchStartDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      pinchStartScale = zoomScale;
    }
  }, { passive: true });

  wrapper.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinchStartDist > 10) {
      e.preventDefault();
      const currDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const newScale = Math.min(Math.max(pinchStartScale * (currDist / pinchStartDist), 0.5), 4.0);
      const ratio = newScale / zoomScale;

      const rect = wrapper.getBoundingClientRect();
      const focalX = ((e.touches[0].clientX + e.touches[1].clientX) / 2) - rect.left;
      const focalY = ((e.touches[0].clientY + e.touches[1].clientY) / 2) - rect.top;

      const contentX = wrapper.scrollLeft + focalX;
      const contentY = wrapper.scrollTop + focalY;

      zoomScale = newScale;
      target.style.transform = `scale(${zoomScale})`;
      spacer.style.width = Math.max(wrapper.clientWidth, baseW * zoomScale) + 'px';
      spacer.style.height = Math.max(wrapper.clientHeight, baseH * zoomScale) + 'px';

      wrapper.scrollLeft = contentX * ratio - focalX;
      wrapper.scrollTop = contentY * ratio - focalY;
    }
  }, { passive: false });

  wrapper.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) pinchStartDist = 0;
  }, { passive: true });
}

function resetZoom() {
  zoomScale = 1;
  baseW = 0;
  baseH = 0;
  const target = document.getElementById('viewerZoomTarget');
  const spacer = document.getElementById('viewerZoomSpacer');
  if (target) {
    target.style.transform = 'scale(1)';
    target.style.width = '100%';
  }
  if (spacer) {
    spacer.style.width = '100%';
    spacer.style.height = 'auto';
  }
}

// ==========================================
// FLOATING DRAGGABLE SCROLL HANDLE + PAGE COUNTER
// ==========================================
function setupFastScrollThumb() {
  const wrapper = document.getElementById('viewerScrollWrapper');
  const thumb = document.getElementById('fastScrollThumb');
  const pill = document.getElementById('pageCounterPill');
  let isDragging = false;
  let hidePillTimer = null;

  function updateThumbAndPage() {
    const maxScroll = wrapper.scrollHeight - wrapper.clientHeight;
    if (maxScroll <= 10) {
      thumb.classList.add('hidden');
      pill.classList.add('hidden');
      return;
    }
    thumb.classList.remove('hidden');
    const ratio = Math.min(1, Math.max(0, wrapper.scrollTop / maxScroll));
    const availH = window.innerHeight - 76;
    const yPos = 16 + ratio * availH;

    thumb.style.top = yPos + 'px';
    pill.style.top = yPos + 'px';

    if (appState.totalItemsCount > 1) {
      const currentIdx = Math.min(appState.totalItemsCount, Math.max(1, Math.round(ratio * (appState.totalItemsCount - 1)) + 1));
      pill.textContent = `${currentIdx} / ${appState.totalItemsCount}`;
      pill.classList.remove('hidden');
      clearTimeout(hidePillTimer);
      if (!isDragging) {
        hidePillTimer = setTimeout(() => pill.classList.add('hidden'), 1500);
      }
    }
  }

  wrapper.addEventListener('scroll', updateThumbAndPage, { passive: true });

  thumb.addEventListener('touchstart', (e) => {
    isDragging = true;
    e.stopPropagation();
    updateThumbAndPage();
  }, { passive: false });

  thumb.addEventListener('touchmove', (e) => {
    if (!isDragging) return;
    e.preventDefault();
    e.stopPropagation();
    const touchY = e.touches[0].clientY;
    const availH = window.innerHeight - 76;
    const ratio = Math.min(1, Math.max(0, (touchY - 16) / availH));
    const maxScroll = wrapper.scrollHeight - wrapper.clientHeight;
    wrapper.scrollTop = ratio * maxScroll;
  }, { passive: false });

  thumb.addEventListener('touchend', () => {
    isDragging = false;
    hidePillTimer = setTimeout(() => pill.classList.add('hidden'), 1200);
  });
}

// ==========================================
// INITIALIZATION & NAVIGATION
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
  appState.files = await dbGetAllFiles();
  renderFolders();
  renderFiles();
  renderPlaylistManager();
  setupFileHandlers();
  setupExtensionAutocomplete();
  setupViewerTapToggle();
  setupPinchToZoom();
  setupFastScrollThumb();

  if (localStorage.getItem('git_token')) {
    syncFromGit(false);
    checkForDoxUpdates();
  }
});

function switchView(viewName) {
  ['viewFiles', 'viewConvert', 'viewPlaylists'].forEach(id => document.getElementById(id).classList.add('hidden'));
  ['navFiles', 'navConvert', 'navPlaylists'].forEach(id => document.getElementById(id).classList.remove('active'));

  if (viewName === 'files') {
    document.getElementById('viewFiles').classList.remove('hidden');
    document.getElementById('navFiles').classList.add('active');
    renderFolders();
    renderFiles();
  } else if (viewName === 'convert') {
    document.getElementById('viewConvert').classList.remove('hidden');
    document.getElementById('navConvert').classList.add('active');
    populateExistingFileDropdown();
  } else if (viewName === 'playlists') {
    document.getElementById('viewPlaylists').classList.remove('hidden');
    document.getElementById('navPlaylists').classList.add('active');
    renderPlaylistManager();
  }
}

document.getElementById('topMenuBtn').onclick = (e) => {
  e.stopPropagation();
  document.getElementById('topMenuDropdown').classList.toggle('show');
};
window.onclick = () => {
  document.querySelectorAll('.dropdown-content').forEach(d => d.classList.remove('show'));
};

document.getElementById('fileInput').onchange = async (e) => {
  for (const file of e.target.files) {
    await processIncomingFile(file, e.target.files.length === 1);
  }
  e.target.value = '';
};

function setupFileHandlers() {
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (launchParams) => {
      if (!launchParams.files.length) return;
      for (const fileHandle of launchParams.files) {
        const file = await fileHandle.getFile();
        await processIncomingFile(file, true);
      }
    });
  }
}

async function processIncomingFile(file, autoOpen = false) {
  const arrayBuffer = await file.arrayBuffer();
  const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : 'txt';
  const sizeStr = file.size > 1024 * 1024
    ? (file.size / (1024 * 1024)).toFixed(2) + ' MB'
    : (file.size / 1024).toFixed(1) + ' KB';

  const fileObj = {
    id: Date.now() + '_' + Math.random().toString(36).substr(2, 5),
    name: file.name,
    ext: ext,
    size: sizeStr,
    mime: file.type || 'application/octet-stream',
    buffer: arrayBuffer,
    folders: [],
    syncedToGit: false,
    createdAt: Date.now()
  };

  await dbSaveFile(fileObj);
  appState.files = await dbGetAllFiles();
  renderFiles();
  if (autoOpen) openFileViewer(fileObj.id);
  return fileObj;
}

// ==========================================
// UNIVERSAL FILE VIEWER
// ==========================================
function openBlankEditor() {
  appState.activeFile = null;
  document.getElementById('viewerTitle').textContent = '*untitled.txt';
  document.getElementById('viewerScrollWrapper').classList.add('hidden');
  document.getElementById('editToggleBtn').classList.add('hidden');
  document.getElementById('editorArea').value = '';
  document.getElementById('editorArea').classList.remove('hidden');
  document.getElementById('saveLocalBtn').classList.remove('hidden');
  document.getElementById('viewerModal').classList.remove('hidden');
  showViewerTopBar(false);
}

async function openFileViewer(fileId) {
  const file = appState.files.find(f => f.id === fileId);
  if (!file) return;
  appState.activeFile = file;
  appState.totalItemsCount = 1;
  resetZoom();

  const modal = document.getElementById('viewerModal');
  const title = document.getElementById('viewerTitle');
  const wrapper = document.getElementById('viewerScrollWrapper');
  const viewer = document.getElementById('viewerContent');
  const editor = document.getElementById('editorArea');
  const editBtn = document.getElementById('editToggleBtn');
  const saveBtn = document.getElementById('saveLocalBtn');

  title.textContent = file.name;
  viewer.style.padding = '10px';
  viewer.style.background = '#1e293b';
  viewer.innerHTML = '<p style="padding:20px; color:#fff;">Opening file...</p>';
  wrapper.classList.remove('hidden');
  wrapper.scrollTop = 0;
  wrapper.scrollLeft = 0;
  editor.classList.add('hidden');
  saveBtn.classList.add('hidden');
  modal.classList.remove('hidden');

  // Show top bar briefly for 5s on open, then auto-hide for full-screen reading!
  showViewerTopBar(true);

  if (EDITABLE_EXTS.includes(file.ext)) editBtn.classList.remove('hidden');
  else editBtn.classList.add('hidden');

  const clonedBuffer = file.buffer.slice(0);
  const blobUrl = URL.createObjectURL(new Blob([clonedBuffer], { type: file.mime }));

  try {
    if (file.ext === 'pdf') {
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(clonedBuffer) }).promise;
      appState.totalItemsCount = pdf.numPages;
      viewer.innerHTML = '';
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        canvas.style.width = '100%'; canvas.style.marginBottom = '10px'; canvas.style.display = 'block';
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        viewer.appendChild(canvas);
      }
    } else if (file.ext === 'pptx' || file.ext === 'odp') {
      const zip = await JSZip.loadAsync(clonedBuffer);
      let slideW = 12192000, slideH = 6858000;
      if (zip.files['ppt/presentation.xml']) {
        const presXml = await zip.files['ppt/presentation.xml'].async('string');
        const presDoc = new DOMParser().parseFromString(presXml, 'application/xml');
        const sldSz = presDoc.getElementsByTagName('p:sldSz')[0];
        if (sldSz) {
          slideW = parseInt(sldSz.getAttribute('cx') || slideW, 10);
          slideH = parseInt(sldSz.getAttribute('cy') || slideH, 10);
        }
      }

      const mediaByFilename = {};
      for (const path of Object.keys(zip.files)) {
        if (path.startsWith('ppt/media/') && /\.(png|jpg|jpeg|webp|gif|svg)$/i.test(path)) {
          const fname = path.split('/').pop();
          const blob = await zip.files[path].async('blob');
          mediaByFilename[fname] = URL.createObjectURL(blob);
        }
      }

      const slideFiles = Object.keys(zip.files)
        .filter(name => name.match(/^ppt\/slides\/slide\d+\.xml$/))
        .sort((a, b) => parseInt(a.match(/slide(\d+)/)[1], 10) - parseInt(b.match(/slide(\d+)/)[1], 10));

      appState.totalItemsCount = slideFiles.length;
      const availWidth = wrapper.clientWidth - 20;
      const slideScale = availWidth / 960;
      const scaledHeight = Math.round(540 * slideScale);

      if (!slideFiles.length) {
        viewer.innerHTML = '<p style="color:#fff;">ఈ Presentation లో స్లైడ్స్ కనిపించలేదు.</p>';
      } else {
        let slidesHtml = '';
        for (let i = 0; i < slideFiles.length; i++) {
          const slidePath = slideFiles[i];
          const slideNum = slidePath.match(/slide(\d+)\.xml/)[1];
          const xmlText = await zip.files[slidePath].async('string');
          const xmlDoc = new DOMParser().parseFromString(xmlText, 'application/xml');

          const rIdToUrl = {};
          const relsPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
          if (zip.files[relsPath]) {
            const relsXml = await zip.files[relsPath].async('string');
            const relsDoc = new DOMParser().parseFromString(relsXml, 'application/xml');
            for (const rel of relsDoc.getElementsByTagName('Relationship')) {
              const id = rel.getAttribute('Id');
              const target = rel.getAttribute('Target') || '';
              const fname = target.split('/').pop();
              if (mediaByFilename[fname]) rIdToUrl[id] = mediaByFilename[fname];
            }
          }

          let slideBg = '#0f172a';
          const bgEl = xmlDoc.getElementsByTagName('p:bg')[0];
          if (bgEl) {
            const clr = bgEl.getElementsByTagName('a:srgbClr')[0];
            if (clr && clr.getAttribute('val')) slideBg = '#' + clr.getAttribute('val');
          }

          let elementsHtml = '';

          for (const pic of xmlDoc.getElementsByTagName('p:pic')) {
            const blip = pic.getElementsByTagName('a:blip')[0];
            const rId = blip ? blip.getAttribute('r:embed') : null;
            const imgUrl = rId ? rIdToUrl[rId] : null;
            const off = pic.getElementsByTagName('a:off')[0];
            const ext = pic.getElementsByTagName('a:ext')[0];
            if (imgUrl && off && ext) {
              const left = (parseInt(off.getAttribute('x'), 10) / slideW) * 960;
              const top = (parseInt(off.getAttribute('y'), 10) / slideH) * 540;
              const width = (parseInt(ext.getAttribute('cx'), 10) / slideW) * 960;
              const height = (parseInt(ext.getAttribute('cy'), 10) / slideH) * 540;
              elementsHtml += `<img src="${imgUrl}" class="ppt-abs-img" style="left:${left}px; top:${top}px; width:${width}px; height:${height}px;" />`;
            }
          }

          const textBoxes = [];
          for (const sp of xmlDoc.getElementsByTagName('p:sp')) {
            const off = sp.getElementsByTagName('a:off')[0];
            const ext = sp.getElementsByTagName('a:ext')[0];
            const paragraphs = sp.getElementsByTagName('a:p');
            let paraHtml = '';
            let hasText = false;

            let shapeStyle = '';
            const spPr = sp.getElementsByTagName('p:spPr')[0];
            if (spPr) {
              const solidFill = spPr.getElementsByTagName('a:solidFill')[0];
              if (solidFill) {
                const sClr = solidFill.getElementsByTagName('a:srgbClr')[0];
                if (sClr && sClr.getAttribute('val')) shapeStyle += `background:#${sClr.getAttribute('val')}; border-radius:8px;`;
              }
              const ln = spPr.getElementsByTagName('a:ln')[0];
              if (ln) {
                const lnClr = ln.getElementsByTagName('a:srgbClr')[0];
                if (lnClr && lnClr.getAttribute('val')) shapeStyle += `border:1px solid #${lnClr.getAttribute('val')}; border-radius:8px;`;
              }
            }

            for (const p of paragraphs) {
              const runs = p.getElementsByTagName('a:r');
              let lineHtml = '';
              for (const r of runs) {
                const tEl = r.getElementsByTagName('a:t')[0];
                if (!tEl || !tEl.textContent) continue;
                hasText = true;
                const rPr = r.getElementsByTagName('a:rPr')[0];
                let color = '#f8fafc';
                let fontSizePx = 14;
                let bold = '';
                if (rPr) {
                  const sz = rPr.getAttribute('sz');
                  if (sz) fontSizePx = Math.max(10.5, Math.min(32, (parseInt(sz, 10) / 100) * 0.80));
                  if (rPr.getAttribute('b') === '1') bold = 'font-weight:700;';
                  const srgb = rPr.getElementsByTagName('a:srgbClr')[0];
                  if (srgb && srgb.getAttribute('val')) color = '#' + srgb.getAttribute('val');
                }
                lineHtml += `<span style="color:${color}; font-size:${fontSizePx}px; line-height:1.15; ${bold}">${escapeHtml(tEl.textContent)}</span>`;
              }
              if (lineHtml) paraHtml += `<div style="margin-bottom:2px;">${lineHtml}</div>`;
            }

            if ((hasText || shapeStyle) && off && ext) {
              textBoxes.push({
                left: (parseInt(off.getAttribute('x'), 10) / slideW) * 960,
                top: (parseInt(off.getAttribute('y'), 10) / slideH) * 540,
                width: (parseInt(ext.getAttribute('cx'), 10) / slideW) * 960,
                height: (parseInt(ext.getAttribute('cy'), 10) / slideH) * 540,
                shapeStyle,
                paraHtml,
                hasText
              });
            }
          }

          textBoxes.sort((a, b) => a.top - b.top);
          for (let idx = 0; idx < textBoxes.length; idx++) {
            const box = textBoxes[idx];
            if (box.hasText) {
              for (let prev = 0; prev < idx; prev++) {
                const above = textBoxes[prev];
                if (!above.hasText) continue;
                const horizOverlap = box.left < (above.left + above.width - 15) && (box.left + box.width - 15) > above.left;
                if (horizOverlap && box.top >= above.top && box.top < above.top + 36) {
                  box.top = above.top + 38;
                }
              }
            }
            elementsHtml += `<div class="ppt-abs-textbox" style="left:${box.left}px; top:${box.top}px; width:${box.width}px; min-height:${box.height}px; ${box.shapeStyle}">${box.paraHtml}</div>`;
          }

          slidesHtml += `
            <div class="ppt-slide-outer" style="height:${scaledHeight}px;">
              <div class="ppt-virtual-canvas" style="background:${slideBg}; transform:scale(${slideScale});">
                ${elementsHtml}
              </div>
            </div>`;
        }
        viewer.innerHTML = slidesHtml;
      }
    } else if (file.ext === 'ppt') {
      const raw = new TextDecoder('utf-16le', { fatal: false }).decode(clonedBuffer);
      const matches = raw.match(/[\w\u0C00-\u0C7F ,.\-:;?!()]{4,}/g) || [];
      viewer.innerHTML = `<div class="docx-paper-sheet" style="white-space:pre-wrap;">${escapeHtml(matches.join('\n'))}</div>`;
    } else if (file.ext === 'docx') {
      const result = await mammoth.convertToHtml({ arrayBuffer: clonedBuffer });
      viewer.innerHTML = `<div class="docx-paper-sheet">${result.value || '<p>Empty Word Document</p>'}</div>`;
    } else if (file.ext === 'doc') {
      const rawText = new TextDecoder('utf-8', { fatal: false }).decode(clonedBuffer);
      const cleanText = rawText.replace(/[^\x20-\x7E\n\r\t\u0C00-\u0C7F]/g, ' ');
      viewer.innerHTML = `<div class="docx-paper-sheet" style="white-space:pre-wrap;">${escapeHtml(cleanText)}</div>`;
    } else if (['xlsx', 'xls', 'csv', 'ods'].includes(file.ext)) {
      const workbook = XLSX.read(new Uint8Array(clonedBuffer), { type: 'array', cellStyles: true });
      appState.currentExcelWorkbook = workbook;
      appState.currentExcelZip = file.ext === 'xlsx' ? await JSZip.loadAsync(clonedBuffer) : null;
      await renderExcelSheet(0);
    } else if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico'].includes(file.ext)) {
      viewer.innerHTML = `<img src="${blobUrl}" style="width:100%; display:block; margin:auto;"/>`;
    } else if (['mp4', 'webm', 'mkv', 'mov'].includes(file.ext)) {
      viewer.innerHTML = `<video src="${blobUrl}" controls style="width:100%; max-height:92vh;"></video>`;
    } else if (['mp3', 'wav', 'ogg', 'm4a'].includes(file.ext)) {
      viewer.innerHTML = `<div style="padding:30px; text-align:center; color:#fff;"><h3>🎵 ${file.name}</h3><br><audio src="${blobUrl}" controls style="width:100%;"></audio></div>`;
    } else if (file.ext === 'md') {
      viewer.innerHTML = `<div class="docx-paper-sheet">${marked.parse(new TextDecoder().decode(clonedBuffer))}</div>`;
    } else if (file.ext === 'html' || file.ext === 'htm') {
      viewer.innerHTML = `<iframe src="${blobUrl}" style="width:100%; height:92vh; border:none;"></iframe>`;
    } else {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(clonedBuffer);
      viewer.innerHTML = `<pre style="white-space:pre-wrap; font-family:monospace; font-size:13px; background:#fff; padding:12px;">${escapeHtml(text.slice(0, 150000))}</pre>`;
    }

    setTimeout(() => {
      captureBaseDimensions();
      wrapper.dispatchEvent(new Event('scroll'));
    }, 150);
  } catch (err) {
    viewer.innerHTML = `<p style="color:red; padding:16px;">Preview Error: ${err.message}</p>`;
  }
}

// ==========================================
// EXACT-CELL EXCEL RENDERER
// ==========================================
async function renderExcelSheet(sheetIndex) {
  const wb = appState.currentExcelWorkbook;
  if (!wb) return;
  const viewer = document.getElementById('viewerContent');
  const sheetName = wb.SheetNames[sheetIndex];
  const sheet = wb.Sheets[sheetName];

  const ref = sheet['!ref'] || 'A1:A1';
  const range = XLSX.utils.decode_range(ref);
  const merges = sheet['!merges'] || [];

  const mergeStartMap = {};
  const skipCellSet = new Set();
  for (const m of merges) {
    mergeStartMap[`${m.s.r},${m.s.c}`] = {
      rowspan: m.e.r - m.s.r + 1,
      colspan: m.e.c - m.s.c + 1
    };
    for (let r = m.s.r; r <= m.e.r; r++) {
      for (let c = m.s.c; c <= m.e.c; c++) {
        if (r !== m.s.r || c !== m.s.c) skipCellSet.add(`${r},${c}`);
      }
    }
  }

  let tabsHtml = `<div class="excel-tabs">` +
    wb.SheetNames.map((name, idx) => `<button class="excel-tab-btn ${idx === sheetIndex ? 'active' : ''}" onclick="renderExcelSheet(${idx})">${escapeHtml(name)}</button>`).join('') +
    `</div>`;

  let tableHtml = `<div id="excelSheetCanvas" class="excel-sheet-canvas"><table id="excelGridTable" class="excel-grid-table"><thead><tr><th>#</th>`;
  for (let c = range.s.c; c <= range.e.c; c++) {
    tableHtml += `<th data-col="${c}">${XLSX.utils.encode_col(c)}</th>`;
  }
  tableHtml += `</tr></thead><tbody>`;

  for (let r = range.s.r; r <= range.e.r; r++) {
    tableHtml += `<tr data-row="${r}"><td class="row-num">${r + 1}</td>`;
    for (let c = range.s.c; c <= range.e.c; c++) {
      if (skipCellSet.has(`${r},${c}`)) continue;
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[addr];
      const val = cell && cell.w !== undefined ? cell.w : (cell && cell.v !== undefined ? String(cell.v) : '');

      let styleStr = '';
      if (cell && cell.s) {
        if (cell.s.fgColor && cell.s.fgColor.rgb) {
          const hex = cell.s.fgColor.rgb.slice(-6);
          if (hex !== '000000') styleStr += `background-color:#${hex};`;
        }
        if (cell.s.font) {
          if (cell.s.font.bold) styleStr += `font-weight:700;`;
          if (cell.s.font.color && cell.s.font.color.rgb) {
            styleStr += `color:#${cell.s.font.color.rgb.slice(-6)};`;
          }
        }
        if (cell.s.alignment && cell.s.alignment.horizontal) {
          styleStr += `text-align:${cell.s.alignment.horizontal};`;
        }
      }

      const mergeInfo = mergeStartMap[`${r},${c}`];
      const mergeAttrs = mergeInfo
        ? ` rowspan="${mergeInfo.rowspan}" colspan="${mergeInfo.colspan}" style="text-align:center; ${styleStr}"`
        : (styleStr ? ` style="${styleStr}"` : '');
      tableHtml += `<td data-r="${r}" data-c="${c}"${mergeAttrs}>${escapeHtml(val)}</td>`;
    }
    tableHtml += `</tr>`;
  }
  tableHtml += `</tbody></table></div>`;

  viewer.style.padding = '0';
  viewer.style.background = '#fff';
  viewer.innerHTML = tabsHtml + tableHtml;

  if (appState.currentExcelZip) {
    try {
      const zip = appState.currentExcelZip;
      const drawingPath = `xl/drawings/drawing${sheetIndex + 1}.xml`;
      const relsPath = `xl/drawings/_rels/drawing${sheetIndex + 1}.xml.rels`;
      if (zip.files[drawingPath] && zip.files[relsPath]) {
        const relsDoc = new DOMParser().parseFromString(await zip.files[relsPath].async('string'), 'application/xml');
        const rIdMap = {};
        for (const rel of relsDoc.getElementsByTagName('Relationship')) {
          const fname = (rel.getAttribute('Target') || '').split('/').pop();
          const mediaFile = zip.files[`xl/media/${fname}`];
          if (mediaFile) {
            rIdMap[rel.getAttribute('Id')] = URL.createObjectURL(await mediaFile.async('blob'));
          }
        }

        const canvasEl = document.getElementById('excelSheetCanvas');
        const thEls = canvasEl.querySelectorAll('th[data-col]');
        const trEls = canvasEl.querySelectorAll('tr[data-row]');
        const colLeftMap = {}, rowTopMap = {};
        thEls.forEach(th => { colLeftMap[parseInt(th.getAttribute('data-col'), 10)] = th.offsetLeft; });
        trEls.forEach(tr => { rowTopMap[parseInt(tr.getAttribute('data-row'), 10)] = tr.offsetTop; });

        const drawDoc = new DOMParser().parseFromString(await zip.files[drawingPath].async('string'), 'application/xml');
        for (const anchor of drawDoc.getElementsByTagName('xdr:twoCellAnchor')) {
          const from = anchor.getElementsByTagName('xdr:from')[0];
          const to = anchor.getElementsByTagName('xdr:to')[0];
          const blip = anchor.getElementsByTagName('a:blip')[0];
          const rId = blip ? blip.getAttribute('r:embed') : null;
          if (from && to && rId && rIdMap[rId]) {
            const c1 = parseInt(from.getElementsByTagName('xdr:col')[0].textContent, 10);
            const r1 = parseInt(from.getElementsByTagName('xdr:row')[0].textContent, 10);
            const c2 = parseInt(to.getElementsByTagName('xdr:col')[0].textContent, 10);
            const r2 = parseInt(to.getElementsByTagName('xdr:row')[0].textContent, 10);

            const x1 = (colLeftMap[c1] || 36) + 2;
            const y1 = (rowTopMap[r1] || 26) + 2;
            const x2 = (colLeftMap[c2] !== undefined ? colLeftMap[c2] : (x1 + 70));
            const y2 = (rowTopMap[r2] !== undefined ? rowTopMap[r2] : (y1 + 70));

            const imgEl = document.createElement('img');
            imgEl.src = rIdMap[rId];
            imgEl.className = 'excel-floating-img';
            imgEl.style.left = x1 + 'px';
            imgEl.style.top = y1 + 'px';
            imgEl.style.width = Math.max(36, x2 - x1 - 4) + 'px';
            imgEl.style.height = Math.max(36, y2 - y1 - 4) + 'px';
            canvasEl.appendChild(imgEl);
          }
        }
      }
    } catch (e) {}
  }

  setTimeout(captureBaseDimensions, 100);
}

function toggleEditMode() {
  const wrapper = document.getElementById('viewerScrollWrapper');
  const editor = document.getElementById('editorArea');
  const saveBtn = document.getElementById('saveLocalBtn');

  if (editor.classList.contains('hidden')) {
    editor.value = new TextDecoder().decode(appState.activeFile.buffer);
    wrapper.classList.add('hidden');
    editor.classList.remove('hidden');
    saveBtn.classList.remove('hidden');
    showViewerTopBar(false);
  } else {
    wrapper.classList.remove('hidden');
    editor.classList.add('hidden');
    saveBtn.classList.add('hidden');
    showViewerTopBar(true);
  }
}

// ==========================================
// CUSTOM SAVE AS DIALOG
// ==========================================
function openCustomSaveDialog() {
  const currentName = appState.activeFile ? appState.activeFile.name : 'untitled.txt';
  const lastDot = currentName.lastIndexOf('.');
  document.getElementById('saveBaseNameInput').value = lastDot !== -1 ? currentName.substring(0, lastDot) : currentName;
  document.getElementById('saveExtInput').value = lastDot !== -1 ? currentName.substring(lastDot + 1) : 'txt';
  document.getElementById('customSaveModal').classList.remove('hidden');
  showExtensionSuggestions(document.getElementById('saveExtInput').value);
}

function closeCustomSaveModal() {
  document.getElementById('customSaveModal').classList.add('hidden');
  document.getElementById('extSuggestionsList').classList.add('hidden');
}

function setupExtensionAutocomplete() {
  const extInput = document.getElementById('saveExtInput');
  extInput.addEventListener('input', (e) => showExtensionSuggestions(e.target.value.trim().toLowerCase()));
  extInput.addEventListener('focus', (e) => showExtensionSuggestions(e.target.value.trim().toLowerCase()));
}

function showExtensionSuggestions(query) {
  const listEl = document.getElementById('extSuggestionsList');
  const matches = query ? ALL_EXTENSIONS.filter(ext => ext.startsWith(query) || ext.includes(query)) : ALL_EXTENSIONS;
  if (!matches.length) return listEl.classList.add('hidden');
  listEl.innerHTML = matches.map(ext => `<div class="ext-suggestion-item" onclick="selectSuggestedExt('${ext}')">${ext}</div>`).join('');
  listEl.classList.remove('hidden');
}

function selectSuggestedExt(ext) {
  document.getElementById('saveExtInput').value = ext;
  document.getElementById('extSuggestionsList').classList.add('hidden');
}

async function confirmCustomSave() {
  const baseName = document.getElementById('saveBaseNameInput').value.trim() || 'untitled';
  const customExt = document.getElementById('saveExtInput').value.trim().replace(/^\./, '') || 'txt';
  const finalFileName = `${baseName}.${customExt}`;
  const editedText = document.getElementById('editorArea').value;

  const blob = new Blob([editedText], { type: 'text/plain;charset=utf-8' });
  const fileObj = new File([blob], finalFileName, { type: 'text/plain' });
  await processIncomingFile(fileObj, false);

  document.getElementById('viewerTitle').textContent = finalFileName;
  closeCustomSaveModal();
  await saveBlobToFileManager(blob, finalFileName);
}

// ==========================================
// MULTI-FILE BATCH CONVERTER (ANY FILES / IMAGES -> SINGLE MERGED OUTPUT)
// ==========================================
document.getElementById('convertUploadInput').onchange = async (e) => {
  const selected = Array.from(e.target.files);
  if (!selected.length) return;

  appState.convertSourceFiles = [];
  for (const file of selected) {
    const buf = await file.arrayBuffer();
    const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : 'txt';
    appState.convertSourceFiles.push({ name: file.name, ext, mime: file.type || 'application/octet-stream', buffer: buf });
  }

  if (appState.convertSourceFiles.length === 1) {
    const f = appState.convertSourceFiles[0];
    document.getElementById('uploadedFileName').textContent = `📄 ${f.name}`;
    document.getElementById('uploadedFileInfo').textContent = `Format: ${f.ext.toUpperCase()}`;
    const fromSel = document.getElementById('fromFormatSelect');
    if ([...fromSel.options].some(o => o.value === f.ext)) fromSel.value = f.ext;
  } else {
    document.getElementById('uploadedFileName').textContent = `📚 ${appState.convertSourceFiles.length} Files Selected`;
    document.getElementById('uploadedFileInfo').textContent = appState.convertSourceFiles.map(f => f.name).join(', ');
    document.getElementById('fromFormatSelect').value = 'AUTO';
  }
  document.getElementById('convertResultBox').classList.add('hidden');
};

function populateExistingFileDropdown() {
  const sel = document.getElementById('existingDoxFileSelect');
  sel.innerHTML = `<option value="">-- Or select from Dox Files --</option>` +
    appState.files.map(f => `<option value="${f.id}">${f.name} (${f.ext.toUpperCase()})</option>`).join('');
}

function selectExistingFileForConvert() {
  const id = document.getElementById('existingDoxFileSelect').value;
  const file = appState.files.find(f => f.id === id);
  if (!file) return;
  appState.convertSourceFiles = [{ name: file.name, ext: file.ext, mime: file.mime, buffer: file.buffer.slice(0) }];
  document.getElementById('uploadedFileName').textContent = `📄 ${file.name}`;
  document.getElementById('uploadedFileInfo').textContent = `Selected from Dox • ${file.ext.toUpperCase()}`;
  const fromSel = document.getElementById('fromFormatSelect');
  if ([...fromSel.options].some(o => o.value === file.ext)) fromSel.value = file.ext;
  document.getElementById('convertResultBox').classList.add('hidden');
}

function sendFileToConverter(fileId) {
  switchView('convert');
  document.getElementById('existingDoxFileSelect').value = fileId;
  selectExistingFileForConvert();
}

async function extractTextFromSingleSource(src) {
  const workBuffer = src.buffer.slice(0);
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(src.ext)) {
    return `[Image: ${src.name}]`;
  } else if (src.ext === 'docx') {
    const res = await mammoth.extractRawText({ arrayBuffer: workBuffer });
    return res.value;
  } else if (src.ext === 'pptx') {
    const zip = await JSZip.loadAsync(workBuffer);
    const slideFiles = Object.keys(zip.files).filter(n => n.match(/^ppt\/slides\/slide\d+\.xml$/)).sort();
    let txt = '';
    for (const s of slideFiles) {
      const xml = await zip.files[s].async('string');
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      txt += [...doc.getElementsByTagName('a:t')].map(t => t.textContent).join(' ') + '\n\n';
    }
    return txt;
  } else if (['xlsx', 'xls', 'csv'].includes(src.ext)) {
    const wb = XLSX.read(new Uint8Array(workBuffer), { type: 'array' });
    return XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]]);
  } else if (src.ext === 'pdf') {
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(workBuffer) }).promise;
    let txt = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      txt += content.items.map(it => it.str).join(' ') + '\n\n';
    }
    return txt;
  } else {
    return new TextDecoder().decode(workBuffer);
  }
}

async function runOnlineStyleConversion() {
  const sources = appState.convertSourceFiles;
  if (!sources || !sources.length) return alert('ముందుగా కనీసం 1 ఫైల్ Upload చేయండి లేదా లిస్ట్ నుండి ఎంచుకోండి!');

  const targetExt = document.getElementById('toFormatSelect').value;
  const btn = document.getElementById('startConvertBtn');
  btn.textContent = `⏳ Converting (${sources.length} file${sources.length > 1 ? 's' : ''})...`;
  btn.disabled = true;

  const firstBase = sources[0].name.substring(0, sources[0].name.lastIndexOf('.')) || sources[0].name;
  const newFileName = sources.length > 1 ? `${firstBase}_merged_${sources.length}.${targetExt}` : `${firstBase}.${targetExt}`;

  try {
    let outputBlob = null;

    if (targetExt === 'pdf') {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF();
      let isFirstPage = true;

      for (const src of sources) {
        if (['png', 'jpg', 'jpeg', 'webp'].includes(src.ext)) {
          if (!isFirstPage) doc.addPage();
          isFirstPage = false;
          const imgUrl = URL.createObjectURL(new Blob([src.buffer.slice(0)], { type: src.mime }));
          const img = await loadImage(imgUrl);
          const pageW = doc.internal.pageSize.getWidth() - 20;
          const pageH = doc.internal.pageSize.getHeight() - 20;
          const ratio = Math.min(pageW / img.width, pageH / img.height);
          const drawW = img.width * ratio;
          const drawH = img.height * ratio;
          const x = (doc.internal.pageSize.getWidth() - drawW) / 2;
          const y = (doc.internal.pageSize.getHeight() - drawH) / 2;

          // Normalize webp/png onto canvas so jsPDF never fails on image format
          const c = document.createElement('canvas');
          c.width = img.width; c.height = img.height;
          c.getContext('2d').drawImage(img, 0, 0);
          const dataUrl = c.toDataURL('image/jpeg', 0.92);
          doc.addImage(dataUrl, 'JPEG', x, y, drawW, drawH);
        } else if (src.ext === 'pdf') {
          const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(src.buffer.slice(0)) }).promise;
          for (let p = 1; p <= pdf.numPages; p++) {
            if (!isFirstPage) doc.addPage();
            isFirstPage = false;
            const page = await pdf.getPage(p);
            const viewport = page.getViewport({ scale: 1.5 });
            const c = document.createElement('canvas');
            c.width = viewport.width; c.height = viewport.height;
            await page.render({ canvasContext: c.getContext('2d'), viewport }).promise;
            const pageW = doc.internal.pageSize.getWidth() - 10;
            const pageH = doc.internal.pageSize.getHeight() - 10;
            const ratio = Math.min(pageW / c.width, pageH / c.height);
            doc.addImage(c.toDataURL('image/jpeg', 0.9), 'JPEG', 5, 5, c.width * ratio, c.height * ratio);
          }
        } else {
          if (!isFirstPage) doc.addPage();
          isFirstPage = false;
          const text = await extractTextFromSingleSource(src);
          const lines = doc.splitTextToSize(text || 'Empty Document', 180);
          let y = 15;
          for (const line of lines) {
            if (y > 280) { doc.addPage(); y = 15; }
            doc.text(line, 10, y);
            y += 7;
          }
        }
      }
      outputBlob = doc.output('blob');
    } else {
      // Combine extracted text from all selected files for non-PDF targets
      let combinedText = '';
      for (const src of sources) {
        const t = await extractTextFromSingleSource(src);
        combinedText += (sources.length > 1 ? `--- ${src.name} ---\n` : '') + t + '\n\n';
      }

      if (['png', 'jpg', 'webp'].includes(targetExt)) {
        const mimeMap = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const first = sources[0];

        if (['png', 'jpg', 'jpeg', 'webp'].includes(first.ext)) {
          const imgUrl = URL.createObjectURL(new Blob([first.buffer.slice(0)], { type: first.mime }));
          const img = await loadImage(imgUrl);
          canvas.width = img.width; canvas.height = img.height;
          ctx.drawImage(img, 0, 0);
        } else if (first.ext === 'pdf') {
          const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(first.buffer.slice(0)) }).promise;
          const page = await pdf.getPage(1);
          const viewport = page.getViewport({ scale: 1.5 });
          canvas.width = viewport.width; canvas.height = viewport.height;
          await page.render({ canvasContext: ctx, viewport }).promise;
        } else {
          canvas.width = 800; canvas.height = 1000;
          ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 800, 1000);
          ctx.fillStyle = '#000000'; ctx.font = '16px monospace';
          combinedText.split('\n').slice(0, 45).forEach((line, idx) => {
            ctx.fillText(line.substring(0, 85), 20, 30 + idx * 20);
          });
        }
        outputBlob = await new Promise(res => canvas.toBlob(res, mimeMap[targetExt], 0.92));
      } else if (['xlsx', 'csv'].includes(targetExt)) {
        const rows = combinedText.trim().split('\n').map(r => r.split(','));
        const ws = XLSX.utils.aoa_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
        const outData = XLSX.write(wb, { bookType: targetExt, type: 'array' });
        outputBlob = new Blob([outData], { type: 'application/octet-stream' });
      } else if (targetExt === 'doc') {
        outputBlob = new Blob([`<html><body><pre>${escapeHtml(combinedText)}</pre></body></html>`], { type: 'application/msword' });
      } else if (targetExt === 'json') {
        outputBlob = new Blob([JSON.stringify({ files: sources.map(s => s.name), lines: combinedText.trim().split('\n') }, null, 2)], { type: 'application/json' });
      } else if (targetExt === 'xml') {
        outputBlob = new Blob([`<?xml version="1.0"?>\n<doc>${escapeHtml(combinedText)}</doc>`], { type: 'application/xml' });
      } else if (targetExt === 'html') {
        outputBlob = new Blob([`<!DOCTYPE html><html><body><pre>${escapeHtml(combinedText)}</pre></body></html>`], { type: 'text/html' });
      } else {
        outputBlob = new Blob([combinedText], { type: 'text/plain' });
      }
    }

    const savedObj = await processIncomingFile(new File([outputBlob], newFileName, { type: outputBlob.type }), false);
    appState.lastConvertedBlob = outputBlob;
    appState.lastConvertedName = newFileName;
    appState.lastConvertedId = savedObj.id;

    document.getElementById('convertSuccessMsg').textContent = `✅ Ready: ${newFileName}`;
    document.getElementById('convertResultBox').classList.remove('hidden');
    document.getElementById('downloadConvertedBtn').onclick = () => saveBlobToFileManager(appState.lastConvertedBlob, appState.lastConvertedName);
    document.getElementById('openConvertedBtn').onclick = () => openFileViewer(appState.lastConvertedId);
  } catch (err) {
    alert('Conversion Error: ' + err.message);
  } finally {
    btn.textContent = '⚡ Convert Now';
    btn.disabled = false;
  }
}

async function saveBlobToFileManager(blob, fileName) {
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: fileName });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch (e) {}
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
}

// ==========================================
// PLAYLISTS & PIN-LOCKED GIT SYNC
// ==========================================
function createNewFolder(fromModal = false) {
  const name = prompt('కొత్త Playlist Folder పేరు:');
  if (!name || appState.folders.includes(name)) return;
  appState.folders.push(name);
  localStorage.setItem('dox_folders', JSON.stringify(appState.folders));
  renderFolders();
  renderPlaylistManager();
  syncMetadataToGit();
  if (fromModal) openPlaylistModal(appState.selectedFileForPlaylist);
}

async function deletePlaylistFolder(folderName) {
  if (!confirm(`"${folderName}" Playlist ఫోల్డర్‌ను డిలీట్ చేయాలా?`)) return;
  appState.folders = appState.folders.filter(f => f !== folderName);
  localStorage.setItem('dox_folders', JSON.stringify(appState.folders));
  for (const file of appState.files) {
    if (file.folders.includes(folderName)) {
      file.folders = file.folders.filter(f => f !== folderName);
      await dbSaveFile(file);
    }
  }
  if (appState.currentFolder === folderName) appState.currentFolder = 'ALL';
  renderFolders();
  renderPlaylistManager();
  renderFiles();
  syncMetadataToGit();
}

function renderPlaylistManager() {
  const list = document.getElementById('playlistManagerList');
  if (!list) return;
  list.innerHTML = appState.folders.map(f => {
    const count = appState.files.filter(file => file.folders.includes(f)).length;
    return `
      <div class="file-card">
        <div class="file-info" onclick="selectFolder('${f}'); switchView('files');">
          <div class="ext-badge">📁</div>
          <div class="file-meta">
            <h4>${f}</h4>
            <span>${count} files</span>
          </div>
        </div>
        <button class="btn-danger" onclick="deletePlaylistFolder('${f}')">🗑️ Delete</button>
      </div>
    `;
  }).join('');
}

function openPlaylistModal(fileId) {
  appState.selectedFileForPlaylist = fileId;
  const file = appState.files.find(f => f.id === fileId);
  document.getElementById('playlistOptions').innerHTML = appState.folders.map(folder => {
    const checked = file.folders.includes(folder) ? 'checked' : '';
    return `<label style="display:block; padding:6px 0;">
      <input type="checkbox" ${checked} onchange="toggleFileInFolder('${fileId}', '${folder}')"/> ${folder}
    </label>`;
  }).join('');
  document.getElementById('playlistModal').classList.remove('hidden');
}

async function toggleFileInFolder(fileId, folderName) {
  const file = appState.files.find(f => f.id === fileId);
  if (file.folders.includes(folderName)) file.folders = file.folders.filter(f => f !== folderName);
  else file.folders.push(folderName);
  await dbSaveFile(file);
  renderFiles();
  syncMetadataToGit();
}

function openGitAuthGate() {
  const savedPin = localStorage.getItem('dox_sec_key');
  if (!savedPin) openGitModal(true);
  else {
    document.getElementById('unlockPinInput').value = '';
    document.getElementById('pinGateModal').classList.remove('hidden');
  }
}

function closePinGate() { document.getElementById('pinGateModal').classList.add('hidden'); }

function verifyPinAndOpenGit() {
  const entered = document.getElementById('unlockPinInput').value.trim();
  const savedPin = localStorage.getItem('dox_sec_key');
  if (entered === savedPin) {
    closePinGate();
    openGitModal(true);
  } else {
    alert('❌ తప్పు PIN! సరైన PIN ఎంటర్ చేయండి.');
  }
}

function openGitModal(unlocked = false) {
  if (!unlocked) return openGitAuthGate();
  document.getElementById('gitUser').value = localStorage.getItem('git_user') || '';
  document.getElementById('gitRepo').value = localStorage.getItem('git_repo') || '';
  document.getElementById('gitToken').value = localStorage.getItem('git_token') || '';
  document.getElementById('securityKey').value = localStorage.getItem('dox_sec_key') || '';
  document.getElementById('gitModal').classList.remove('hidden');
}

function closeGitModal() {
  document.getElementById('gitToken').value = '';
  document.getElementById('securityKey').value = '';
  document.getElementById('gitModal').classList.add('hidden');
}

function saveGitSettings() {
  localStorage.setItem('git_user', document.getElementById('gitUser').value.trim());
  localStorage.setItem('git_repo', document.getElementById('gitRepo').value.trim());
  localStorage.setItem('git_token', document.getElementById('gitToken').value.trim());
  localStorage.setItem('dox_sec_key', document.getElementById('securityKey').value.trim());
  closeGitModal();
  syncFromGit(true);
}

async function saveFileToGit(fileId) {
  const file = appState.files.find(f => f.id === fileId);
  const { user, repo, token } = getGitConfig();
  if (!token) return openGitAuthGate();

  setSyncDot('syncing');
  const base64Content = arrayBufferToBase64(file.buffer);
  const url = `https://api.github.com/repos/${user}/${repo}/contents/files/${file.name}`;
  let sha = null;
  const checkRes = await fetch(url, { headers: { Authorization: `token ${token}` } });
  if (checkRes.ok) sha = (await checkRes.json()).sha;

  const res = await fetch(url, {
    method: 'PUT',
    headers: { Authorization: `token ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: `Save ${file.name}`, content: base64Content, ...(sha && { sha }) })
  });

  if (res.ok) {
    file.syncedToGit = true;
    await dbSaveFile(file);
    await syncMetadataToGit();
    renderFiles();
    setSyncDot('ok');
    alert(`"${file.name}" Git లో సేవ్ అయింది!`);
  } else {
    setSyncDot('');
    alert('Git Save Error. Token/Repo చెక్ చేయండి.');
  }
}

async function deleteFileFromAppAndGit(fileId) {
  const file = appState.files.find(f => f.id === fileId);
  if (!confirm(`"${file.name}" ను డిలీట్ చేయాలా?`)) return;

  const { user, repo, token } = getGitConfig();
  if (token && file.syncedToGit) {
    const url = `https://api.github.com/repos/${user}/${repo}/contents/files/${file.name}`;
    const checkRes = await fetch(url, { headers: { Authorization: `token ${token}` } });
    if (checkRes.ok) {
      const data = await checkRes.json();
      await fetch(url, {
        method: 'DELETE',
        headers: { Authorization: `token ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `Delete ${file.name}`, sha: data.sha })
      });
    }
  }

  await dbDeleteFile(fileId);
  appState.files = await dbGetAllFiles();
  await syncMetadataToGit();
  renderFiles();
}

async function syncMetadataToGit() {
  const { user, repo, token } = getGitConfig();
  if (!token) return;
  const metadata = {
    folders: appState.folders,
    fileMap: appState.files.map(f => ({ name: f.name, folders: f.folders, ext: f.ext, size: f.size, mime: f.mime }))
  };
  const content = btoa(unescape(encodeURIComponent(JSON.stringify(metadata, null, 2))));
  const url = `https://api.github.com/repos/${user}/${repo}/contents/dox_metadata.json`;
  let sha = null;
  const check = await fetch(url, { headers: { Authorization: `token ${token}` } });
  if (check.ok) sha = (await check.json()).sha;
  await fetch(url, {
    method: 'PUT',
    headers: { Authorization: `token ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Sync Folders', content, ...(sha && { sha }) })
  });
}

async function syncFromGit(showAlert = false) {
  const { user, repo, token } = getGitConfig();
  if (!token) return;
  setSyncDot('syncing');

  try {
    const metaRes = await fetch(`https://api.github.com/repos/${user}/${repo}/contents/dox_metadata.json`, {
      headers: { Authorization: `token ${token}` }
    });
    if (metaRes.ok) {
      const metaJson = await metaRes.json();
      const decoded = JSON.parse(decodeURIComponent(escape(atob(metaJson.content))));
      appState.folders = decoded.folders || appState.folders;
      localStorage.setItem('dox_folders', JSON.stringify(appState.folders));
      
      for (const item of (decoded.fileMap || [])) {
        if (!appState.files.some(f => f.name === item.name)) {
          const fRes = await fetch(`https://api.github.com/repos/${user}/${repo}/contents/files/${item.name}`, {
            headers: { Authorization: `token ${token}` }
          });
          if (fRes.ok) {
            const fData = await fRes.json();
            const buf = base64ToArrayBuffer(fData.content.replace(/\n/g, ''));
            await dbSaveFile({
              id: Date.now() + '_' + Math.random().toString(36).substr(2, 5),
              name: item.name, ext: item.ext, size: item.size, mime: item.mime || 'application/octet-stream',
              buffer: buf, folders: item.folders || [], syncedToGit: true, createdAt: Date.now()
            });
          }
        }
      }
    }
    appState.files = await dbGetAllFiles();
    renderFolders();
    renderFiles();
    renderPlaylistManager();
    setSyncDot('ok');
    if (showAlert) alert('✅ Sync పూర్తయింది!');
  } catch (e) {
    setSyncDot('');
    if (showAlert) alert('Sync Error: ' + e.message);
  }
}

async function shareFile(fileId) {
  const file = appState.files.find(f => f.id === fileId);
  const shareableFile = new File([file.buffer.slice(0)], file.name, { type: file.mime });
  if (navigator.canShare && navigator.canShare({ files: [shareableFile] })) {
    await navigator.share({ title: file.name, files: [shareableFile] });
  } else {
    alert('ఈ బ్రౌజర్‌లో షేర్ సపోర్ట్ లేదు.');
  }
}

function renderFolders() {
  const bar = document.getElementById('foldersBar');
  bar.innerHTML = `<button class="folder-chip ${appState.currentFolder === 'ALL' ? 'active' : ''}" onclick="selectFolder('ALL')">All Files</button>` +
    appState.folders.map(f => `<button class="folder-chip ${appState.currentFolder === f ? 'active' : ''}" onclick="selectFolder('${f}')">📁 ${f}</button>`).join('');
}

function selectFolder(folder) {
  appState.currentFolder = folder;
  renderFolders();
  renderFiles();
}

function renderFiles() {
  const container = document.getElementById('fileListContainer');
  const filtered = appState.currentFolder === 'ALL'
    ? appState.files
    : appState.files.filter(f => f.folders.includes(appState.currentFolder));

  if (!filtered.length) {
    container.innerHTML = `<div style="text-align:center; color:#94a3b8; padding:40px 20px;">ఫైల్స్ లేవు. కింద ఉన్న <b>➕ Open</b> లేదా <b>📝 New</b> నొక్కండి.</div>`;
    return;
  }

  container.innerHTML = filtered.map(file => `
    <div class="file-card">
      <div class="file-info" onclick="openFileViewer('${file.id}')">
        <div class="ext-badge">${file.ext}</div>
        <div class="file-meta">
          <h4>${file.name}</h4>
          <span>${file.size} • ${file.syncedToGit ? '☁️ Git' : '📱 Local'} ${file.folders.length ? '• 📁 ' + file.folders.join(', ') : ''}</span>
        </div>
      </div>
      <div class="dropdown">
        <button class="icon-btn" onclick="toggleFileMenu(event, '${file.id}')">⋮</button>
        <div id="menu_${file.id}" class="dropdown-content">
          <button onclick="sendFileToConverter('${file.id}')">🔄 Convert File</button>
          <button onclick="saveFileToGit('${file.id}')">☁️ Save to Git</button>
          <button onclick="openPlaylistModal('${file.id}')">➕ Add to Playlist</button>
          <button onclick="shareFile('${file.id}')">📤 Share</button>
          <button onclick="deleteFileFromAppAndGit('${file.id}')" style="color:#f87171;">🗑️ Delete</button>
        </div>
      </div>
    </div>
  `).join('');
}

function toggleFileMenu(e, id) {
  e.stopPropagation();
  document.querySelectorAll('.dropdown-content').forEach(d => { if (d.id !== `menu_${id}`) d.classList.remove('show'); });
  document.getElementById(`menu_${id}`).classList.toggle('show');
}

function closePlaylistModal() { document.getElementById('playlistModal').classList.add('hidden'); }
function closeViewer() {
  hideViewerTopBar();
  document.getElementById('viewerModal').classList.add('hidden');
  document.getElementById('pageCounterPill').classList.add('hidden');
}
function setSyncDot(state) { document.getElementById('syncIndicator').className = 'sync-dot ' + state; }
function getGitConfig() { return { user: localStorage.getItem('git_user'), repo: localStorage.getItem('git_repo'), token: localStorage.getItem('git_token') }; }

function arrayBufferToBase64(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
// ==========================================
// IN-APP UPDATE CHECKER & ONE-CLICK RELOAD
// ==========================================
const CURRENT_APP_VER = '11';

async function checkForDoxUpdates() {
  try {
    const res = await fetch(`version.json?nocache=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data.version && String(data.version) !== CURRENT_APP_VER) {
      showUpdatePopup(data.version, data.notes || 'New improvements available');
    }
  } catch (e) {}
}

function showUpdatePopup(newVer, notes) {
  if (document.getElementById('doxUpdateBanner')) return;
  const banner = document.createElement('div');
  banner.id = 'doxUpdateBanner';
  banner.className = 'update-banner-popup';
  banner.innerHTML = `
    <div class="update-banner-text">
      <h4>✨ Update Available (v${escapeHtml(String(newVer))})</h4>
      <p>${escapeHtml(notes)}</p>
    </div>
    <div class="update-banner-btns">
      <button class="btn-success" onclick="applyDoxUpdate('${escapeHtml(String(newVer))}')">Update</button>
      <button class="btn-secondary" onclick="this.closest('#doxUpdateBanner').remove()">Later</button>
    </div>
  `;
  document.body.appendChild(banner);
}

async function applyDoxUpdate(newVer) {
  if ('caches' in window) {
    const keys = await caches.keys();
    for (const k of keys) await caches.delete(k);
  }
  const url = new URL(window.location.href);
  url.searchParams.set('v', newVer);
  window.location.replace(url.toString());
}

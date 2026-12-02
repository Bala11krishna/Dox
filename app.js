if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

let appState = {
  files: [],
  folders: JSON.parse(localStorage.getItem('dox_folders') || '["Favorites", "Work", "Study"]'),
  currentFolder: 'ALL',
  activeFile: null,
  selectedFileForPlaylist: null,
  convertSourceFile: null,
  lastConvertedBlob: null,
  lastConvertedName: null,
  lastConvertedId: null,
  currentExcelWorkbook: null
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
// TWO-FINGER PINCH-TO-ZOOM ENGINE
// ==========================================
let zoomScale = 1;
let initialPinchDistance = null;
let initialZoomScale = 1;

function setupPinchToZoom() {
  const wrapper = document.getElementById('viewerScrollWrapper');
  const target = document.getElementById('viewerZoomTarget');

  wrapper.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      initialPinchDistance = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      initialZoomScale = zoomScale;
    }
  }, { passive: true });

  wrapper.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && initialPinchDistance) {
      e.preventDefault();
      const currentDistance = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      zoomScale = Math.min(Math.max(initialZoomScale * (currentDistance / initialPinchDistance), 0.6), 4.0);
      target.style.transform = `scale(${zoomScale})`;
      target.style.width = `${100 * zoomScale}%`;
    }
  }, { passive: false });

  wrapper.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) initialPinchDistance = null;
  });
}

function resetZoom() {
  zoomScale = 1;
  const target = document.getElementById('viewerZoomTarget');
  if (target) {
    target.style.transform = 'scale(1)';
    target.style.width = '100%';
  }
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
  setupPinchToZoom();

  if (localStorage.getItem('git_token')) {
    syncFromGit(false);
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
// UNIVERSAL FILE VIEWER (PPTX Slides + Proper Excel Grid + PDF + Docs)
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
}

async function openFileViewer(fileId) {
  const file = appState.files.find(f => f.id === fileId);
  if (!file) return;
  appState.activeFile = file;
  resetZoom();

  const modal = document.getElementById('viewerModal');
  const title = document.getElementById('viewerTitle');
  const wrapper = document.getElementById('viewerScrollWrapper');
  const viewer = document.getElementById('viewerContent');
  const editor = document.getElementById('editorArea');
  const editBtn = document.getElementById('editToggleBtn');
  const saveBtn = document.getElementById('saveLocalBtn');

  title.textContent = file.name;
  viewer.innerHTML = '<p style="padding:20px;">Opening file...</p>';
  wrapper.classList.remove('hidden');
  editor.classList.add('hidden');
  saveBtn.classList.add('hidden');
  modal.classList.remove('hidden');

  if (EDITABLE_EXTS.includes(file.ext)) editBtn.classList.remove('hidden');
  else editBtn.classList.add('hidden');

  const clonedBuffer = file.buffer.slice(0);
  const blobUrl = URL.createObjectURL(new Blob([clonedBuffer], { type: file.mime }));

  try {
    if (file.ext === 'pdf') {
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(clonedBuffer) }).promise;
      viewer.innerHTML = '';
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const viewport = page.getViewport({ scale: 1.4 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        canvas.style.width = '100%'; canvas.style.marginBottom = '10px';
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        viewer.appendChild(canvas);
      }
    } else if (file.ext === 'pptx' || file.ext === 'odp') {
      // Extract clean readable text from every Slide XML inside PPTX ZIP!
      const zip = await JSZip.loadAsync(clonedBuffer);
      const slideFiles = Object.keys(zip.files)
        .filter(name => name.match(/^ppt\/slides\/slide\d+\.xml$/))
        .sort((a, b) => {
          const numA = parseInt(a.match(/slide(\d+)\.xml/)[1], 10);
          const numB = parseInt(b.match(/slide(\d+)\.xml/)[1], 10);
          return numA - numB;
        });

      if (!slideFiles.length) {
        viewer.innerHTML = '<p>ఈ Presentation లో స్లైడ్స్ కనిపించలేదు.</p>';
      } else {
        let slidesHtml = '';
        for (let i = 0; i < slideFiles.length; i++) {
          const xmlText = await zip.files[slideFiles[i]].async('string');
          const parser = new DOMParser();
          const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
          const paragraphs = xmlDoc.getElementsByTagName('a:p');
          let slideLines = [];
          for (const p of paragraphs) {
            const texts = p.getElementsByTagName('a:t');
            let line = '';
            for (const t of texts) line += t.textContent;
            if (line.trim()) slideLines.push(line.trim());
          }
          slidesHtml += `
            <div class="ppt-slide-card">
              <div class="ppt-slide-badge">Slide ${i + 1} / ${slideFiles.length}</div>
              <div class="ppt-slide-text">${escapeHtml(slideLines.join('\n') || '(Image / Graphic Slide)')}</div>
            </div>
          `;
        }
        viewer.innerHTML = slidesHtml;
      }
    } else if (file.ext === 'ppt') {
      // Legacy binary .ppt readable text extraction
      const raw = new TextDecoder('utf-16le', { fatal: false }).decode(clonedBuffer);
      const matches = raw.match(/[\w\u0C00-\u0C7F ,.\-:;?!()]{4,}/g) || [];
      viewer.innerHTML = `<div class="ppt-slide-card"><div class="ppt-slide-badge">PPT Content</div><div class="ppt-slide-text">${escapeHtml(matches.join('\n'))}</div></div>`;
    } else if (file.ext === 'docx') {
      const result = await mammoth.convertToHtml({ arrayBuffer: clonedBuffer });
      viewer.innerHTML = result.value || '<p>Empty Word Document</p>';
    } else if (file.ext === 'doc') {
      const rawText = new TextDecoder('utf-8', { fatal: false }).decode(clonedBuffer);
      const cleanText = rawText.replace(/[^\x20-\x7E\n\r\t\u0C00-\u0C7F]/g, ' ');
      viewer.innerHTML = `<pre style="white-space:pre-wrap; font-family:sans-serif;">${escapeHtml(cleanText)}</pre>`;
    } else if (['xlsx', 'xls', 'csv', 'ods'].includes(file.ext)) {
      const workbook = XLSX.read(new Uint8Array(clonedBuffer), { type: 'array' });
      appState.currentExcelWorkbook = workbook;
      renderExcelSheet(0);
    } else if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico'].includes(file.ext)) {
      viewer.innerHTML = `<img src="${blobUrl}" style="max-width:100%; display:block; margin:auto;"/>`;
    } else if (['mp4', 'webm', 'mkv', 'mov'].includes(file.ext)) {
      viewer.innerHTML = `<video src="${blobUrl}" controls style="width:100%; max-height:80vh;"></video>`;
    } else if (['mp3', 'wav', 'ogg', 'm4a'].includes(file.ext)) {
      viewer.innerHTML = `<div style="padding:30px; text-align:center;"><h3>🎵 ${file.name}</h3><br><audio src="${blobUrl}" controls style="width:100%;"></audio></div>`;
    } else if (file.ext === 'md') {
      viewer.innerHTML = marked.parse(new TextDecoder().decode(clonedBuffer));
    } else if (file.ext === 'html' || file.ext === 'htm') {
      viewer.innerHTML = `<iframe src="${blobUrl}" style="width:100%; height:80vh; border:none;"></iframe>`;
    } else {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(clonedBuffer);
      viewer.innerHTML = `<pre style="white-space:pre-wrap; font-family:monospace; font-size:13px;">${escapeHtml(text.slice(0, 150000))}</pre>`;
    }
  } catch (err) {
    viewer.innerHTML = `<p style="color:red; padding:16px;">Preview Error: ${err.message}</p>`;
  }
}

// Render Excel in strict A, B, C... columns and 1, 2, 3... rows with Sheet Tabs
function renderExcelSheet(sheetIndex) {
  const wb = appState.currentExcelWorkbook;
  if (!wb) return;
  const viewer = document.getElementById('viewerContent');
  const sheetName = wb.SheetNames[sheetIndex];
  const sheet = wb.Sheets[sheetName];

  // Convert sheet to 2D array preserving every blank cell position!
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  const maxCols = rows.reduce((max, r) => Math.max(max, r.length), 1);

  let tabsHtml = '';
  if (wb.SheetNames.length > 1) {
    tabsHtml = `<div class="excel-tabs">` +
      wb.SheetNames.map((name, idx) => `<button class="excel-tab-btn ${idx === sheetIndex ? 'active' : ''}" onclick="renderExcelSheet(${idx})">${escapeHtml(name)}</button>`).join('') +
      `</div>`;
  }

  let tableHtml = `<table class="excel-grid-table"><thead><tr><th>#</th>`;
  for (let c = 0; c < maxCols; c++) {
    tableHtml += `<th>${XLSX.utils.encode_col(c)}</th>`;
  }
  tableHtml += `</tr></thead><tbody>`;

  for (let r = 0; r < rows.length; r++) {
    tableHtml += `<tr><td class="row-num">${r + 1}</td>`;
    for (let c = 0; c < maxCols; c++) {
      const val = rows[r][c] !== undefined && rows[r][c] !== null ? String(rows[r][c]) : '';
      tableHtml += `<td>${escapeHtml(val)}</td>`;
    }
    tableHtml += `</tr>`;
  }
  tableHtml += `</tbody></table>`;

  viewer.style.padding = '0';
  viewer.innerHTML = tabsHtml + tableHtml;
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
  } else {
    wrapper.classList.remove('hidden');
    editor.classList.add('hidden');
    saveBtn.classList.add('hidden');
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
// FILE CONVERTER
// ==========================================
document.getElementById('convertUploadInput').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const buf = await file.arrayBuffer();
  const ext = file.name.split('.').pop().toLowerCase();
  appState.convertSourceFile = { name: file.name, ext, mime: file.type, buffer: buf };

  document.getElementById('uploadedFileName').textContent = `📄 ${file.name}`;
  document.getElementById('uploadedFileInfo').textContent = `Format: ${ext.toUpperCase()} • ${(file.size/1024).toFixed(1)} KB`;
  const fromSel = document.getElementById('fromFormatSelect');
  if ([...fromSel.options].some(o => o.value === ext)) fromSel.value = ext;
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
  appState.convertSourceFile = { name: file.name, ext: file.ext, mime: file.mime, buffer: file.buffer.slice(0) };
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

async function runOnlineStyleConversion() {
  const src = appState.convertSourceFile;
  if (!src) return alert('ముందుగా ఫైల్ Upload చేయండి లేదా లిస్ట్ నుండి ఎంచుకోండి!');

  const targetExt = document.getElementById('toFormatSelect').value;
  const btn = document.getElementById('startConvertBtn');
  btn.textContent = '⏳ Converting...';
  btn.disabled = true;

  const baseName = src.name.substring(0, src.name.lastIndexOf('.')) || src.name;
  const newFileName = `${baseName}.${targetExt}`;
  const workBuffer = src.buffer.slice(0);

  try {
    let extractedText = '';
    if (['png', 'jpg', 'jpeg', 'webp'].includes(src.ext)) {
      extractedText = `[Image: ${src.name}]`;
    } else if (src.ext === 'docx') {
      const res = await mammoth.extractRawText({ arrayBuffer: workBuffer.slice(0) });
      extractedText = res.value;
    } else if (src.ext === 'pptx') {
      const zip = await JSZip.loadAsync(workBuffer.slice(0));
      const slideFiles = Object.keys(zip.files).filter(n => n.match(/^ppt\/slides\/slide\d+\.xml$/)).sort();
      for (const s of slideFiles) {
        const xml = await zip.files[s].async('string');
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        extractedText += [...doc.getElementsByTagName('a:t')].map(t => t.textContent).join(' ') + '\n\n';
      }
    } else if (['xlsx', 'xls', 'csv'].includes(src.ext)) {
      const wb = XLSX.read(new Uint8Array(workBuffer.slice(0)), { type: 'array' });
      extractedText = XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]]);
    } else if (src.ext === 'pdf') {
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(workBuffer.slice(0)) }).promise;
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        extractedText += content.items.map(it => it.str).join(' ') + '\n\n';
      }
    } else {
      extractedText = new TextDecoder().decode(workBuffer.slice(0));
    }

    let outputBlob = null;

    if (targetExt === 'pdf') {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF();
      if (['png', 'jpg', 'jpeg', 'webp'].includes(src.ext)) {
        const imgUrl = URL.createObjectURL(new Blob([workBuffer.slice(0)], { type: src.mime }));
        const img = await loadImage(imgUrl);
        doc.addImage(img, 'JPEG', 10, 10, 180, 160);
      } else {
        const lines = doc.splitTextToSize(extractedText || 'Empty Document', 180);
        doc.text(lines, 10, 15);
      }
      outputBlob = doc.output('blob');
    } else if (['png', 'jpg', 'webp'].includes(targetExt)) {
      const mimeMap = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');

      if (['png', 'jpg', 'jpeg', 'webp'].includes(src.ext)) {
        const imgUrl = URL.createObjectURL(new Blob([workBuffer.slice(0)], { type: src.mime }));
        const img = await loadImage(imgUrl);
        canvas.width = img.width; canvas.height = img.height;
        ctx.drawImage(img, 0, 0);
      } else if (src.ext === 'pdf') {
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(workBuffer.slice(0)) }).promise;
        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: 1.5 });
        canvas.width = viewport.width; canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport }).promise;
      } else {
        canvas.width = 800; canvas.height = 1000;
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 800, 1000);
        ctx.fillStyle = '#000000'; ctx.font = '16px monospace';
        extractedText.split('\n').slice(0, 45).forEach((line, idx) => {
          ctx.fillText(line.substring(0, 85), 20, 30 + idx * 20);
        });
      }
      outputBlob = await new Promise(res => canvas.toBlob(res, mimeMap[targetExt], 0.92));
    } else if (['xlsx', 'csv'].includes(targetExt)) {
      const rows = extractedText.split('\n').map(r => r.split(','));
      const ws = XLSX.utils.aoa_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
      const outData = XLSX.write(wb, { bookType: targetExt, type: 'array' });
      outputBlob = new Blob([outData], { type: 'application/octet-stream' });
    } else if (targetExt === 'doc') {
      outputBlob = new Blob([`<html><body><pre>${escapeHtml(extractedText)}</pre></body></html>`], { type: 'application/msword' });
    } else if (targetExt === 'json') {
      outputBlob = new Blob([JSON.stringify({ source: src.name, lines: extractedText.split('\n') }, null, 2)], { type: 'application/json' });
    } else if (targetExt === 'xml') {
      outputBlob = new Blob([`<?xml version="1.0"?>\n<doc>${escapeHtml(extractedText)}</doc>`], { type: 'application/xml' });
    } else if (targetExt === 'html') {
      outputBlob = new Blob([`<!DOCTYPE html><html><body><pre>${escapeHtml(extractedText)}</pre></body></html>`], { type: 'text/html' });
    } else {
      outputBlob = new Blob([extractedText], { type: 'text/plain' });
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
  document.getElementById('viewerContent').style.padding = '14px';
  document.getElementById('viewerModal').classList.add('hidden');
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

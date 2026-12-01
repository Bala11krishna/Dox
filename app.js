let appState = {
  files: JSON.parse(localStorage.getItem('dox_files') || '[]'),
  folders: JSON.parse(localStorage.getItem('dox_folders') || '["Favorites", "Work", "Study"]'),
  currentFolder: 'ALL',
  activeFile: null,
  selectedFileForPlaylist: null,
  convertSourceFile: null,
  lastConvertedBlob: null,
  lastConvertedName: null,
  lastConvertedId: null
};

const EDITABLE_EXTS = ['txt', 'js', 'html', 'htm', 'css', 'json', 'md', 'csv', 'py', 'xml', 'log', 'ini', 'sql', 'ts', 'php', 'java', 'c', 'cpp'];

const ALL_EXTENSIONS = [
  'html', 'htm', 'htmls', 'htaccess', 'htc', 'http', 'https', 'htx',
  'js', 'jsx', 'ts', 'tsx', 'json', 'css', 'scss', 'xml', 'yaml', 'yml',
  'txt', 'md', 'csv', 'tsv', 'log', 'ini', 'env', 'cfg', 'conf',
  'py', 'java', 'c', 'cpp', 'h', 'cs', 'php', 'rb', 'go', 'rs', 'swift', 'kt',
  'sql', 'db', 'sh', 'bat', 'ps1', 'svg', 'doc', 'rtf', 'tex', 'l5x'
];

document.addEventListener('DOMContentLoaded', () => {
  renderFolders();
  renderFiles();
  setupFileHandlers();
  setupExtensionAutocomplete();
  if (localStorage.getItem('git_token')) syncFromGit();
});

// Switch Tabs
function switchMainTab(tab) {
  document.getElementById('tabFilesBtn').classList.toggle('active', tab === 'files');
  document.getElementById('tabConvertBtn').classList.toggle('active', tab === 'convert');
  document.getElementById('filesSection').classList.toggle('hidden', tab !== 'files');
  document.getElementById('convertSection').classList.toggle('hidden', tab !== 'convert');
  if (tab === 'convert') populateExistingFileDropdown();
}

// Top 3 Dots Menu
document.getElementById('topMenuBtn').onclick = (e) => {
  e.stopPropagation();
  document.getElementById('topMenuDropdown').classList.toggle('show');
};
window.onclick = () => {
  document.querySelectorAll('.dropdown-content').forEach(d => d.classList.remove('show'));
};

// Open File Input
document.getElementById('openFileBtn').onclick = () => document.getElementById('fileInput').click();
document.getElementById('fileInput').onchange = async (e) => {
  for (const file of e.target.files) {
    await processIncomingFile(file);
  }
};

// Handle OS "Open With Dox"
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

function processIncomingFile(file, autoOpen = false) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const base64Data = reader.result.split(',')[1];
      const fileObj = {
        id: Date.now() + '_' + Math.random().toString(36).substr(2, 5),
        name: file.name,
        ext: file.name.split('.').pop().toLowerCase(),
        size: (file.size / 1024).toFixed(1) + ' KB',
        mime: file.type || 'application/octet-stream',
        contentBase64: base64Data,
        folders: [],
        syncedToGit: false,
        updatedAt: new Date().toISOString()
      };
      appState.files.unshift(fileObj);
      saveLocalState();
      renderFiles();
      if (autoOpen) openFileViewer(fileObj.id);
      resolve(fileObj);
    };
    reader.readAsDataURL(file);
  });
}

// ==========================================
// UNIVERSAL FILE VIEWER & EDITOR
// ==========================================
function openBlankEditor() {
  appState.activeFile = null;
  document.getElementById('viewerTitle').textContent = '*untitled.txt';
  document.getElementById('viewerContent').classList.add('hidden');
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

  const modal = document.getElementById('viewerModal');
  const title = document.getElementById('viewerTitle');
  const viewer = document.getElementById('viewerContent');
  const editor = document.getElementById('editorArea');
  const editBtn = document.getElementById('editToggleBtn');
  const saveBtn = document.getElementById('saveLocalBtn');

  title.textContent = file.name;
  viewer.innerHTML = '<p>Loading...</p>';
  viewer.classList.remove('hidden');
  editor.classList.add('hidden');
  saveBtn.classList.add('hidden');
  modal.classList.remove('hidden');

  if (EDITABLE_EXTS.includes(file.ext)) editBtn.classList.remove('hidden');
  else editBtn.classList.add('hidden');

  const bytes = base64ToUint8Array(file.contentBase64);

  try {
    if (file.ext === 'pdf') {
      const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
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
    } else if (file.ext === 'docx') {
      const result = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer });
      viewer.innerHTML = result.value;
    } else if (['xlsx', 'xls', 'csv'].includes(file.ext)) {
      const workbook = XLSX.read(bytes, { type: 'array' });
      viewer.innerHTML = XLSX.utils.sheet_to_html(workbook.Sheets[workbook.SheetNames[0]]);
    } else if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(file.ext)) {
      viewer.innerHTML = `<img src="data:${file.mime};base64,${file.contentBase64}" style="max-width:100%;"/>`;
    } else if (file.ext === 'md') {
      viewer.innerHTML = marked.parse(new TextDecoder().decode(bytes));
    } else {
      const text = new TextDecoder().decode(bytes);
      viewer.innerHTML = `<pre style="white-space:pre-wrap; font-family:monospace;">${escapeHtml(text)}</pre>`;
    }
  } catch (err) {
    viewer.innerHTML = `<p>Preview error: ${err.message}</p>`;
  }
}

function toggleEditMode() {
  const viewer = document.getElementById('viewerContent');
  const editor = document.getElementById('editorArea');
  const saveBtn = document.getElementById('saveLocalBtn');

  if (editor.classList.contains('hidden')) {
    editor.value = decodeURIComponent(escape(atob(appState.activeFile.contentBase64)));
    viewer.classList.add('hidden');
    editor.classList.remove('hidden');
    saveBtn.classList.remove('hidden');
  } else {
    viewer.classList.remove('hidden');
    editor.classList.add('hidden');
    saveBtn.classList.add('hidden');
  }
}

// ==========================================
// CUSTOM SAVE AS DIALOG (CUSTOM EXTENSION)
// ==========================================
function openCustomSaveDialog() {
  const currentName = appState.activeFile ? appState.activeFile.name : 'untitled.txt';
  const lastDot = currentName.lastIndexOf('.');
  
  const baseName = lastDot !== -1 ? currentName.substring(0, lastDot) : currentName;
  const extName = lastDot !== -1 ? currentName.substring(lastDot + 1) : 'txt';

  document.getElementById('saveBaseNameInput').value = baseName;
  document.getElementById('saveExtInput').value = extName;
  
  document.getElementById('customSaveModal').classList.remove('hidden');
  showExtensionSuggestions(extName);
  document.getElementById('saveExtInput').focus();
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
  const matches = query
    ? ALL_EXTENSIONS.filter(ext => ext.startsWith(query) || ext.includes(query))
    : ALL_EXTENSIONS;

  if (!matches.length) {
    listEl.classList.add('hidden');
    return;
  }

  listEl.innerHTML = matches.map(ext => `
    <div class="ext-suggestion-item" onclick="selectSuggestedExt('${ext}')">${ext}</div>
  `).join('');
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

  const updatedBase64 = btoa(unescape(encodeURIComponent(editedText)));
  if (appState.activeFile && appState.activeFile.name === finalFileName) {
    appState.activeFile.contentBase64 = updatedBase64;
    appState.activeFile.updatedAt = new Date().toISOString();
  } else {
    const newObj = {
      id: Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      name: finalFileName,
      ext: customExt.toLowerCase(),
      size: (new Blob([editedText]).size / 1024).toFixed(1) + ' KB',
      mime: 'text/plain',
      contentBase64: updatedBase64,
      folders: [],
      syncedToGit: false,
      updatedAt: new Date().toISOString()
    };
    appState.files.unshift(newObj);
    appState.activeFile = newObj;
  }
  saveLocalState();
  renderFiles();
  document.getElementById('viewerTitle').textContent = finalFileName;
  closeCustomSaveModal();

  const blob = new Blob([editedText], { type: 'text/plain;charset=utf-8' });
  await saveBlobToFileManager(blob, finalFileName);
}

// ==========================================
// ONLINE-CONVERT.COM STYLE CONVERTER
// ==========================================
document.getElementById('convertUploadInput').onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const ext = file.name.split('.').pop().toLowerCase();
    appState.convertSourceFile = {
      name: file.name, ext: ext, mime: file.type || 'application/octet-stream', base64: reader.result.split(',')[1]
    };
    document.getElementById('uploadedFileName').textContent = `📄 ${file.name}`;
    document.getElementById('uploadedFileInfo').textContent = `Format: ${ext.toUpperCase()} • Size: ${(file.size/1024).toFixed(1)} KB`;
    const fromSel = document.getElementById('fromFormatSelect');
    if ([...fromSel.options].some(o => o.value === ext)) fromSel.value = ext;
    document.getElementById('convertResultBox').classList.add('hidden');
  };
  reader.readAsDataURL(file);
};

function populateExistingFileDropdown() {
  const sel = document.getElementById('existingDoxFileSelect');
  sel.innerHTML = `<option value="">-- Select from Dox Files --</option>` +
    appState.files.map(f => `<option value="${f.id}">${f.name} (${f.ext.toUpperCase()})</option>`).join('');
}

function selectExistingFileForConvert() {
  const id = document.getElementById('existingDoxFileSelect').value;
  const file = appState.files.find(f => f.id === id);
  if (!file) return;
  appState.convertSourceFile = { name: file.name, ext: file.ext, mime: file.mime, base64: file.contentBase64 };
  document.getElementById('uploadedFileName').textContent = `📄 ${file.name}`;
  document.getElementById('uploadedFileInfo').textContent = `Selected from Dox • Format: ${file.ext.toUpperCase()}`;
  const fromSel = document.getElementById('fromFormatSelect');
  if ([...fromSel.options].some(o => o.value === file.ext)) fromSel.value = file.ext;
  document.getElementById('convertResultBox').classList.add('hidden');
}

function sendFileToConverter(fileId) {
  switchMainTab('convert');
  document.getElementById('existingDoxFileSelect').value = fileId;
  selectExistingFileForConvert();
}

async function runOnlineStyleConversion() {
  const src = appState.convertSourceFile;
  if (!src) return alert('ముందుగా ఒక ఫైల్ Upload చేయండి లేదా లిస్ట్ నుండి ఎంచుకోండి!');

  const targetExt = document.getElementById('toFormatSelect').value;
  const btn = document.getElementById('startConvertBtn');
  btn.textContent = '⏳ Converting...';
  btn.disabled = true;

  const baseName = src.name.substring(0, src.name.lastIndexOf('.')) || src.name;
  const newFileName = `${baseName}.${targetExt}`;
  const bytes = base64ToUint8Array(src.base64);

  try {
    let extractedText = '';
    if (['png', 'jpg', 'jpeg', 'webp'].includes(src.ext)) {
      extractedText = `[Image: ${src.name}]`;
    } else if (src.ext === 'docx') {
      const res = await mammoth.extractRawText({ arrayBuffer: bytes.buffer });
      extractedText = res.value;
    } else if (['xlsx', 'xls', 'csv'].includes(src.ext)) {
      const wb = XLSX.read(bytes, { type: 'array' });
      extractedText = XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]]);
    } else if (src.ext === 'pdf') {
      const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        extractedText += content.items.map(it => it.str).join(' ') + '\n\n';
      }
    } else {
      extractedText = new TextDecoder().decode(bytes);
    }

    let outputBlob = null;

    if (targetExt === 'pdf') {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF();
      if (['png', 'jpg', 'jpeg', 'webp'].includes(src.ext)) {
        doc.addImage(`data:${src.mime};base64,${src.base64}`, 'JPEG', 10, 10, 180, 160);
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
        const img = await loadImage(`data:${src.mime};base64,${src.base64}`);
        canvas.width = img.width; canvas.height = img.height;
        ctx.drawImage(img, 0, 0);
      } else if (src.ext === 'pdf') {
        const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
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
      const htmlContent = `<html><body><pre style="font-family:Arial;">${escapeHtml(extractedText)}</pre></body></html>`;
      outputBlob = new Blob([htmlContent], { type: 'application/msword' });
    } else if (targetExt === 'json') {
      const jsonObj = { sourceFile: src.name, convertedAt: new Date().toISOString(), lines: extractedText.split('\n') };
      outputBlob = new Blob([JSON.stringify(jsonObj, null, 2)], { type: 'application/json' });
    } else if (targetExt === 'xml') {
      const xmlStr = `<?xml version="1.0" encoding="UTF-8"?>\n<document name="${src.name}">\n  <content>${escapeHtml(extractedText)}</content>\n</document>`;
      outputBlob = new Blob([xmlStr], { type: 'application/xml' });
    } else if (targetExt === 'html') {
      const htmlStr = `<!DOCTYPE html><html><body><pre>${escapeHtml(extractedText)}</pre></body></html>`;
      outputBlob = new Blob([htmlStr], { type: 'text/html' });
    } else {
      outputBlob = new Blob([extractedText], { type: 'text/plain' });
    }

    const convertedFile = new File([outputBlob], newFileName, { type: outputBlob.type });
    const savedObj = await processIncomingFile(convertedFile, false);

    appState.lastConvertedBlob = outputBlob;
    appState.lastConvertedName = newFileName;
    appState.lastConvertedId = savedObj.id;

    document.getElementById('convertSuccessMsg').textContent = `✅ Ready: ${newFileName} (${(outputBlob.size/1024).toFixed(1)} KB)`;
    document.getElementById('convertResultBox').classList.remove('hidden');

    document.getElementById('downloadConvertedBtn').onclick = () => {
      saveBlobToFileManager(appState.lastConvertedBlob, appState.lastConvertedName);
    };
    document.getElementById('openConvertedBtn').onclick = () => {
      openFileViewer(appState.lastConvertedId);
    };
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
      alert(`"${fileName}" File Manager లో సేవ్ అయింది!`);
      return;
    } catch (e) {}
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
}

// ==========================================
// GIT SYNC, PLAYLIST FOLDERS & SHARE
// ==========================================
async function saveFileToGit(fileId) {
  const file = appState.files.find(f => f.id === fileId);
  const { user, repo, token } = getGitConfig();
  if (!token) return alert('ముందుగా పైన 3 డాట్స్ నొక్కి Git Token ఇవ్వండి!');

  const url = `https://api.github.com/repos/${user}/${repo}/contents/files/${file.name}`;
  let sha = null;
  const checkRes = await fetch(url, { headers: { Authorization: `token ${token}` } });
  if (checkRes.ok) sha = (await checkRes.json()).sha;

  const res = await fetch(url, {
    method: 'PUT',
    headers: { Authorization: `token ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: `Save ${file.name} via Dox`,
      content: file.contentBase64,
      ...(sha && { sha })
    })
  });

  if (res.ok) {
    file.syncedToGit = true;
    saveLocalState();
    await syncMetadataToGit();
    renderFiles();
    alert(`"${file.name}" Git లో సేవ్ అయింది!`);
  } else {
    alert('Git Save విఫలమైంది. Token/Repo వివరాలు సరిచూడండి.');
  }
}

async function deleteFileFromAppAndGit(fileId) {
  const file = appState.files.find(f => f.id === fileId);
  if (!confirm(`"${file.name}" ను App మరియు Git నుండి డిలీట్ చేయాలా?`)) return;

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

  appState.files = appState.files.filter(f => f.id !== fileId);
  saveLocalState();
  await syncMetadataToGit();
  renderFiles();
}

function createNewFolder(fromModal = false) {
  const name = prompt('కొత్త Playlist Folder పేరు ఇవ్వండి:');
  if (!name || appState.folders.includes(name)) return;
  appState.folders.push(name);
  saveLocalState();
  renderFolders();
  syncMetadataToGit();
  if (fromModal) openPlaylistModal(appState.selectedFileForPlaylist);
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

function toggleFileInFolder(fileId, folderName) {
  const file = appState.files.find(f => f.id === fileId);
  if (file.folders.includes(folderName)) file.folders = file.folders.filter(f => f !== folderName);
  else file.folders.push(folderName);
  saveLocalState();
  renderFiles();
  syncMetadataToGit();
}

async function syncMetadataToGit() {
  const { user, repo, token } = getGitConfig();
  if (!token) return;
  const metadata = {
    folders: appState.folders,
    fileMap: appState.files.map(f => ({ name: f.name, folders: f.folders, ext: f.ext, size: f.size }))
  };
  const content = btoa(unescape(encodeURIComponent(JSON.stringify(metadata, null, 2))));
  const url = `https://api.github.com/repos/${user}/${repo}/contents/dox_metadata.json`;

  let sha = null;
  const check = await fetch(url, { headers: { Authorization: `token ${token}` } });
  if (check.ok) sha = (await check.json()).sha;

  await fetch(url, {
    method: 'PUT',
    headers: { Authorization: `token ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Sync Dox Folders', content, ...(sha && { sha }) })
  });
}

async function syncFromGit() {
  const { user, repo, token } = getGitConfig();
  if (!token) return alert('Git వివరాలు సెట్టింగ్స్‌లో ఇవ్వండి.');

  try {
    const metaRes = await fetch(`https://api.github.com/repos/${user}/${repo}/contents/dox_metadata.json`, {
      headers: { Authorization: `token ${token}` }
    });
    if (metaRes.ok) {
      const metaJson = await metaRes.json();
      const decoded = JSON.parse(decodeURIComponent(escape(atob(metaJson.content))));
      appState.folders = decoded.folders || appState.folders;
      
      for (const item of (decoded.fileMap || [])) {
        if (!appState.files.some(f => f.name === item.name)) {
          const fRes = await fetch(`https://api.github.com/repos/${user}/${repo}/contents/files/${item.name}`, {
            headers: { Authorization: `token ${token}` }
          });
          if (fRes.ok) {
            const fData = await fRes.json();
            appState.files.push({
              id: Date.now() + '_' + Math.random().toString(36).substr(2, 5),
              name: item.name, ext: item.ext, size: item.size,
              contentBase64: fData.content.replace(/\n/g, ''),
              folders: item.folders || [], syncedToGit: true
            });
          }
        }
      }
    }
    saveLocalState();
    renderFolders();
    renderFiles();
    alert('Git Sync పూర్తయింది! అన్ని Folders & Files లోడ్ అయ్యాయి.');
  } catch (e) {
    alert('Sync Error: ' + e.message);
  }
}

async function shareFile(fileId) {
  const file = appState.files.find(f => f.id === fileId);
  const bytes = base64ToUint8Array(file.contentBase64);
  const shareableFile = new File([bytes], file.name, { type: file.mime || 'application/octet-stream' });

  if (navigator.canShare && navigator.canShare({ files: [shareableFile] })) {
    await navigator.share({ title: file.name, text: 'Shared via Dox', files: [shareableFile] });
  } else {
    alert('ఈ బ్రౌజర్‌లో డైరెక్ట్ ఫైల్ షేర్ సపోర్ట్ లేదు. దయచేసి Android App (APK) లో వాడండి.');
  }
}

function renderFolders() {
  const bar = document.getElementById('foldersBar');
  bar.innerHTML = `<button class="folder-chip ${appState.currentFolder === 'ALL' ? 'active' : ''}" onclick="selectFolder('ALL')">All Files</button>` +
    appState.folders.map(f => `
      <button class="folder-chip ${appState.currentFolder === f ? 'active' : ''}" onclick="selectFolder('${f}')">📁 ${f}</button>
    `).join('');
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
    container.innerHTML = `<div style="text-align:center; color:#94a3b8; padding:30px;">ఫైల్స్ లేవు. "+ Open File" నొక్కండి లేదా "+ New" నొక్కి కొత్త ఫైల్ రాయండి.</div>`;
    return;
  }

  container.innerHTML = filtered.map(file => `
    <div class="file-card">
      <div class="file-info" onclick="openFileViewer('${file.id}')">
        <div class="ext-badge">${file.ext}</div>
        <div class="file-meta">
          <h4>${file.name}</h4>
          <span>${file.size} • ${file.syncedToGit ? '☁️ Saved in Git' : '📱 Local'} ${file.folders.length ? '• 📁 ' + file.folders.join(', ') : ''}</span>
        </div>
      </div>

      <div class="dropdown">
        <button class="icon-btn" onclick="toggleFileMenu(event, '${file.id}')">⋮</button>
        <div id="menu_${file.id}" class="dropdown-content">
          <button onclick="sendFileToConverter('${file.id}')">🔄 Convert (From → To)</button>
          <button onclick="saveFileToGit('${file.id}')">☁️ Save to Git</button>
          <button onclick="openPlaylistModal('${file.id}')">➕ Add to Playlist Folder</button>
          <button onclick="shareFile('${file.id}')">📤 Share (WhatsApp, Mail, BT...)</button>
          <button onclick="deleteFileFromAppAndGit('${file.id}')" style="color:#f87171;">🗑️ Delete (App & Git)</button>
        </div>
      </div>
    </div>
  `).join('');
}

function toggleFileMenu(e, id) {
  e.stopPropagation();
  document.querySelectorAll('.dropdown-content').forEach(d => {
    if (d.id !== `menu_${id}`) d.classList.remove('show');
  });
  document.getElementById(`menu_${id}`).classList.toggle('show');
}

function openGitModal() {
  document.getElementById('gitUser').value = localStorage.getItem('git_user') || '';
  document.getElementById('gitRepo').value = localStorage.getItem('git_repo') || '';
  document.getElementById('gitToken').value = localStorage.getItem('git_token') || '';
  document.getElementById('securityKey').value = localStorage.getItem('dox_sec_key') || '';
  document.getElementById('gitModal').classList.remove('hidden');
}
function closeGitModal() { document.getElementById('gitModal').classList.add('hidden'); }
function closePlaylistModal() { document.getElementById('playlistModal').classList.add('hidden'); }
function closeViewer() { document.getElementById('viewerModal').classList.add('hidden'); }

function saveGitSettings() {
  localStorage.setItem('git_user', document.getElementById('gitUser').value.trim());
  localStorage.setItem('git_repo', document.getElementById('gitRepo').value.trim());
  localStorage.setItem('git_token', document.getElementById('gitToken').value.trim());
  localStorage.setItem('dox_sec_key', document.getElementById('securityKey').value.trim());
  closeGitModal();
  syncFromGit();
}

function getGitConfig() {
  return {
    user: localStorage.getItem('git_user'),
    repo: localStorage.getItem('git_repo'),
    token: localStorage.getItem('git_token')
  };
}

function saveLocalState() {
  localStorage.setItem('dox_files', JSON.stringify(appState.files));
  localStorage.setItem('dox_folders', JSON.stringify(appState.folders));
}

function base64ToUint8Array(base64) {
  const binaryStr = atob(base64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
  return bytes;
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

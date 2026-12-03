# Dox — Universal File Viewer, Editor, Batch Converter & Git Sync App
> **CRITICAL AI HANDOFF INSTRUCTION:** If the user pastes this `README.md` in a new conversation (even years later), treat this document as the **complete, authoritative technical specification** of the project. Do NOT ask basic questions about tech stack, hosting, or build setup. When modifying any file, preserve every existing feature, storage key, DOM ID, and edge-case fix documented below unless explicitly asked to remove it.

---

## 1. Identity, Hosting & Build Environment
- **App Name:** Dox
- **Android Package Name:** `com.bala.dox` (Version Code: `2`, Version Name: `1.1`, Min SDK: `24`, Target SDK: `34`)
- **GitHub Owner & Repository:** `Bala11krishna/Dox` (Branch: `main`)
- **Live Web App URL (GitHub Pages):** `[https://bala11krishna.github.io/Dox/index.html](https://bala11krishna.github.io/Dox/index.html)`
- **Owner's Hardware Constraint:** Developed **100% on an Android smartphone** without a PC or laptop. Never suggest Android Studio, local Gradle commands, `npm`, or desktop terminal steps. All edits are done via GitHub mobile/desktop web UI or file uploads, and APKs are compiled via GitHub Actions.

---

## 2. Complete Repository File Map
1. **`index.html`** — Main single-page application shell, CDN script imports, bottom navigation bar, modals, and auto-hiding viewer top bar.
2. **`style.css`** — Complete dark-slate & red-accent UI styling (`--bg: #0f172a`, `--surface: #1e293b`, `--accent: #ef4444`, `--convert-green: #2d6a1e`), A4 paper sheet, 960×540 virtual PPTX slide canvas, Excel grid/tabs, draggable scroll handle, and update popup banner.
3. **`app.js`** — Full client-side application logic (IndexedDB, GitHub API sync, file viewers, multi-file batch converter, focal-point pinch zoom, fast scroll thumb, and in-app update checker).
4. **`logo.png`** — Minimalist red neon accent app icon (used for web favicon, PWA icon, and Android `res/drawable/app_logo.png`).
5. **`manifest.json`** — PWA manifest with `launchQueue` file-handling support.
6. **`version.json`** — Remote version manifest (`{"version": "11", "notes": "..."}`) checked on app startup to trigger the one-click in-app update banner without rebuilding the APK.
7. **`dox_metadata.json`** — Auto-created/updated in repo root via GitHub API to store playlist folder names and file-to-folder mappings.
8. **`files/<filename>`** — Folder in repo root where user-synced binary/text files are stored via GitHub Contents API.
9. **`LICENSE`** — MIT License file in repository root.
10. **`.github/workflows/build-apk.yml`** — GitHub Actions workflow (`workflow_dispatch` only) that builds `Dox-Signed.apk`.

---

## 3. Android Native Wrapper & APK Build Architecture (`.github/workflows/build-apk.yml`)
- **No Gradle:** Ubuntu runners do not pre-install Gradle. The workflow downloads Google Android Command-line Tools (`commandlinetools-linux-11076708_latest.zip`), installs `"platforms;android-34"` and `"build-tools;34.0.0"`, and compiles directly using:
  - `aapt2 compile` & `aapt2 link`
  - `javac -source 11 -target 11`
  - `java -cp "$BUILD_TOOLS/lib/d8.jar" com.android.tools.r8.D8`
  - `zipalign -f 4`
  - `java -jar "$BUILD_TOOLS/lib/apksigner.jar"`
- **Deterministic Keystore (No-Uninstall Updates):**
  - Signed with `keytool` using `-alias doxkey -storepass 123456 -keypass 123456 -startdate "2026/01/01 00:00:00" -validity 10000 -dname "CN=Dox, OU=Dev, O=Bala, L=Mancherial, S=TS, C=IN"`.
  - **Rule:** Never remove `-startdate "2026/01/01 00:00:00"`. Keeping these exact keystore parameters ensures every future APK has the exact same signature so Android overwrites/updates the existing app without requiring an uninstall (preserving IndexedDB & localStorage).
- **`MainActivity.java` Native Capabilities:**
  - Full-screen `WebView` (`Theme.Material.NoActionBar`, `#0f172a` status/nav bar) loading `[https://bala11krishna.github.io/Dox/index.html](https://bala11krishna.github.io/Dox/index.html)`.
  - **Open With / Share Intent (`ACTION_VIEW`, `ACTION_SEND`):** Reads incoming `content://` or `file://` URIs via `ContentResolver`, converts to Base64, and calls `processIncomingFile(f, true)` inside `WebView` via `evaluateJavascript`.
  - **Multi-File File Picker (`onShowFileChooser` + `onActivityResult`):** Sets `Intent.EXTRA_ALLOW_MULTIPLE = true` and extracts multiple URIs via `data.getClipData()` (falling back to `data.getData()` for single files).

---

## 4. External CDN Dependencies (`index.html`)
- `pdf.js` (`3.11.174`) + `pdf.worker.min.js`
- `jspdf` (`2.5.1`)
- `mammoth.js` (`1.6.0`)
- `xlsx.js` (`0.18.5`)
- `jszip` (`3.10.1`)
- `marked.js` (latest via jsDelivr)

---

## 5. Data Storage Schema (IndexedDB & localStorage)
### A. IndexedDB (`DoxLargeStorageDB`, Version `1`, Object Store: `files`, `keyPath: 'id'`)
Each stored file object has the exact keys:
- `id`: String unique ID (`Date.now() + '_' + random`)
- `name`: Original filename with extension (e.g., `"example.xlsx"`)
- `ext`: Lowercase extension without dot (e.g., `"xlsx"`)
- `size`: Formatted size string (e.g., `"1.25 MB"`)
- `mime`: MIME type string
- `buffer`: Raw `ArrayBuffer` binary content (always call `.slice(0)` before reading!)
- `folders`: Array of playlist folder names (e.g., `["Work"]`)
- `syncedToGit`: Boolean Git sync status (`true` / `false`)
- `createdAt`: Numeric timestamp for descending sort

### B. `localStorage` Keys
- `dox_folders` — JSON array of playlist folder names (default: `["Favorites", "Work", "Study"]`).
- `git_user` — GitHub username (`Bala11krishna`).
- `git_repo` — GitHub repository name (`Dox`).
- `git_token` — GitHub Personal Access Token (PAT) for Contents API (`PUT` / `GET` / `DELETE`).
- `dox_sec_key` — User-defined Security PIN required to unlock `gitModal` (`pinGateModal`).

---

## 6. Core Architecture & Exact Logic Details (`app.js` & `style.css`)

### A. Navigation & Views (`switchView`)
- **Bottom Nav (`nav.bottom-nav`):** `navFiles` (`viewFiles`), `navOpen` (triggers `#fileInput` multiple picker), `navNew` (`openBlankEditor()`), `navConvert` (`viewConvert`), `navPlaylists` (`viewPlaylists`).
- **Header (`header.app-header`):** Displays `logo.png`, `Dox` title, `#syncIndicator` dot (`ok` = green, `syncing` = amber), and `#topMenuBtn` dropdown (`openGitAuthGate()`, `syncFromGit(true)`).

### B. Desktop-Fidelity File Viewers (`openFileViewer(fileId)`)
1. **PPTX / ODP (`file.ext === 'pptx' || file.ext === 'odp'`):**
   - Unzips via `JSZip`, reads slide dimensions from `ppt/presentation.xml` (`p:sldSz`, default `12192000 × 6858000` EMUs).
   - Preloads only raster/SVG images from `ppt/media/` (`/\.(png|jpg|jpeg|webp|gif|svg)$/i`) to prevent broken `❌` icons from `.emf`/`.wmf` vectors.
   - Maps `r:embed` IDs via `ppt/slides/_rels/slide{N}.xml.rels`.
   - Renders each slide inside `.ppt-virtual-canvas` (`960px × 540px`) scaled to mobile width (`transform: scale(availWidth / 960)`).
   - **Auto-Collision Guard:** Sorts text shapes top-to-bottom (`a.top - b.top`), uses compact font scaling (`0.80x`, `line-height: 1.15`), and pushes down any overlapping lower textbox (`box.top = above.top + 38`) so multi-line headings never collide with body paragraphs.
2. **Excel (`['xlsx', 'xls', 'csv', 'ods']` -> `renderExcelSheet(sheetIndex)`):**
   - Parses with `XLSX.read(..., { type: 'array', cellStyles: true })` and loads `JSZip` for `.xlsx`.
   - Renders `.excel-tabs` for multi-sheet workbooks.
   - Reconstructs `sheet['!merges']` using `rowspan` and `colspan`, and applies `cell.s.fgColor.rgb`, `cell.s.font.bold`, `cell.s.font.color.rgb`, and `cell.s.alignment.horizontal`.
   - **Exact Image Positioning:** After rendering `#excelGridTable`, measures actual `th.offsetLeft` and `tr.offsetTop` pixels and maps `xdr:twoCellAnchor` drawings from `xl/drawings/drawing{N}.xml` onto `#excelSheetCanvas` as `.excel-floating-img`.
3. **Word (`docx`, `doc`) & Markdown (`md`):**
   - `mammoth.convertToHtml` output is wrapped inside `.docx-paper-sheet` (white A4-style container, `max-width: 780px`, `img { max-width: 100% !important; height: auto !important; }`).
4. **PDF (`pdf`):**
   - Rendered sequentially onto `<canvas>` elements via `pdfjsLib` (`scale: 1.5`), updating `appState.totalItemsCount = pdf.numPages`.

### C. Reader UX Controls
1. **5-Second Auto-Hiding Top Bar (`#viewerTopBar`):**
   - Fixed overlay header (`Back` + `#viewerTitle` with ellipsis + `✏️` + `💾` + `✕` with `flex-shrink: 0` so buttons never get pushed off-screen by long filenames).
   - Appears for 5 seconds (`showViewerTopBar(true)`) on file open or single quick tap (`dx < 10 && dy < 10 && dt < 300`) on `#viewerScrollWrapper`, then slides up (`translateY(-100%)`). Remains locked visible in text edit mode (`#editorArea`).
2. **Focal-Point Pinch Zoom (`setupPinchToZoom`):**
   - Uses `#viewerZoomSpacer` + `#viewerZoomTarget` (`transform: scale(zoomScale)`). Supports `0.5x` (Zoom Out) to `4.0x` (Zoom In) anchored at the exact midpoint `(focalX, focalY)` between two fingers without jumping to the top of the document.
   - **Rule:** Keep `<meta name="viewport" content="... user-scalable=no" />` so browser native zoom never double-triggers with custom pinch math.
3. **Draggable Fast-Scroll Thumb (`#fastScrollThumb`) & Page Counter (`#pageCounterPill`):**
   - Right-edge vertical thumb (`▲▼`) synced to `#viewerScrollWrapper` scroll ratio, displaying live `current / total` page or slide numbers.

### D. Multi-File Batch Converter (`runOnlineStyleConversion`)
- Accepts multiple files in `appState.convertSourceFiles` via `#convertUploadInput` (`multiple`).
- When target is `pdf`, loops through all selected images (normalized via `<canvas>` to JPEG so WebP/PNG never fail in `jsPDF`), PDFs (rendered page-by-page), and documents, merging them sequentially into a single multi-page PDF (`{firstBase}_merged_{count}.pdf`) and saving it into IndexedDB.

### E. Text Editor & Custom `Save As` Dialog (`#customSaveModal`)
- Supports editing 21+ text/code extensions (`EDITABLE_EXTS`).
- `Save As` splits filename into `#saveBaseNameInput` and `#saveExtInput` with searchable autocomplete (`#extSuggestionsList` across 60+ extensions in `ALL_EXTENSIONS`), saves to IndexedDB, and triggers `window.showSaveFilePicker` / download.

### F. In-App Update System (`checkForDoxUpdates`)
- Compares `CURRENT_APP_VER` in `app.js` against `version.json?nocache=${Date.now()}`.
- If different, displays `#doxUpdateBanner` (`.update-banner-popup`) with **Update** (`applyDoxUpdate` clears `caches` and reloads with `?v=<newVer>`) and **Later** buttons.

---

## 7. Mandatory Rules for Future Modifications
1. **Cache-Busting & Version Bump:** Whenever updating `index.html`, `style.css`, or `app.js`, ALWAYS increment:
   - Query params in `index.html`: `style.css?v=X` and `app.js?v=X`
   - `CURRENT_APP_VER` in `app.js`
   - `"version"` in `version.json`
2. **Buffer Cloning:** Always call `file.buffer.slice(0)` before passing an `ArrayBuffer` to `pdf.js`, `mammoth`, `xlsx`, or `JSZip` so the stored IndexedDB buffer is never detached.
3. **No Regression:** Never replace the 960×540 scaled PPTX renderer with plain text cards, never remove `cellStyles: true` / `!merges` / measured image offsets from Excel, and never remove the 5-second auto-hide top bar or focal-point pinch zoom.

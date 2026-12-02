const DEFAULT_FILES = {
  "main.tex": String.raw`\documentclass[12pt,a4paper]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{geometry}
\usepackage{xcolor}
\usepackage{hyperref}
\usepackage{amsmath}

\geometry{margin=2.5cm}
\definecolor{accent}{HTML}{6351E8}
\hypersetup{colorlinks=true, linkcolor=accent, urlcolor=accent}

\title{\textbf{The Future of Knowledge}}
\author{Münir Berk BABAL}
\date{\today}

\begin{document}
\maketitle

\begin{abstract}
This document was typeset with Berk Compile — a fast, local-first, browser-based
\LaTeX{} studio supporting Overleaf ZIP imports and automatic TeX Live package resolution.
\end{abstract}

\section{Introduction}

Great tools shorten the distance between ideas and finished publications. Berk Compile
brings an Overleaf-grade editing experience directly to your local machine.

\section{An Equation}

\begin{equation}
  e^{i\pi} + 1 = 0
\end{equation}

\section{Highlights}

\begin{itemize}
  \item Direct Overleaf ZIP import and export
  \item Automatic pdfLaTeX / XeLaTeX / LuaLaTeX selection and TinyTeX auto-install
  \item Clickable compile diagnostics and crisp PDF preview
\end{itemize}

\end{document}
`,
  "references.bib": `@article{berkcompile2026,
  title   = {Local-First Scientific Publishing},
  author  = {Münir Berk BABAL},
  year    = {2026},
  journal = {Berk Compile Notes}
}
`,
  "notes.md": `# Project Notes

- Expand the introduction section
- Add bibliography entries
- Review final PDF layout
`,
};

const STORAGE_PREFIX = "texora-project-v2:";

function isBinaryFile(fileName) {
  const textExtensions = /\.(tex|cls|sty|ist|bib|bst|bbx|cbx|lbx|dbx|txt|md|html|css|js|json|xml|cfg|clo|def|ldf|fd|cwl|tikz|pgf|csv|dat|tsv|yaml|yml|py|sh|latexmkrc|log|aux|toc|out|bbl|blg)$/i;
  if (!fileName.includes(".")) return false;
  return !textExtensions.test(fileName);
}

function detectMainFile(projectFiles, preferred = null) {
  const names = Object.keys(projectFiles || {});
  const isDocTex = (name) =>
    /\.tex$/i.test(name) &&
    typeof projectFiles[name] === "string" &&
    /\\documentclass\b/.test(projectFiles[name]) &&
    /\\begin\s*\{document\}/.test(projectFiles[name]);

  if (preferred && isDocTex(preferred)) return preferred;
  if (projectFiles["main.tex"] && isDocTex("main.tex")) return "main.tex";
  const rootDocs = names.filter((n) => !n.includes("/") && isDocTex(n));
  if (rootDocs.length) {
    return rootDocs.find((n) => /^(main|document|thesis|paper|cv|resume)\.tex$/i.test(n)) || rootDocs[0];
  }
  const anyDocs = names.filter(isDocTex);
  if (anyDocs.length) return anyDocs[0];
  if (preferred && typeof projectFiles[preferred] === "string") return preferred;
  if (typeof projectFiles["main.tex"] === "string") return "main.tex";
  return names.find((n) => /\.tex$/i.test(n)) || null;
}

function downloadFile(name, content, isBinary) {
  const link = document.createElement("a");
  let url;
  if (isBinary) {
    const binData = Uint8Array.from(atob(content), (c) => c.charCodeAt(0));
    url = URL.createObjectURL(new Blob([binData], { type: "application/octet-stream" }));
  } else {
    url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  }
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const SETTINGS_KEY = "texora-settings-v1";
const PROJECT_ID = new URLSearchParams(location.search).get("project") || "default";
const DEFAULT_SETTINGS = {
  fontSize: 15,
  autoCompile: true,
  wordWrap: false,
};
let session = null;
try { session = JSON.parse(localStorage.getItem("texora-session")); } catch {}
const apiHeaders = (json = false) => ({
  ...(json ? { "Content-Type": "application/json" } : {}),
  ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
});

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const editor = $("#editor");
const fileTree = $("#fileTree");
const tabs = $("#tabs");
const lineNumbers = $("#lineNumbers");
const compileButton = $("#compileButton");
const compileLabel = $("#compileLabel");
const compileStatus = $("#compileStatus");
const compilePill = $("#compilePill");
const saveState = $("#saveState");
const wordCount = $("#wordCount");
const cursorPosition = $("#cursorPosition");
let pdfPreview = $("#pdfPreview");
const emptyPreview = $("#emptyPreview");
const compileOverlay = $("#compileOverlay");
const compileOverlayTitle = $("#compileOverlayTitle");
const compileOverlaySub = $("#compileOverlaySub");
const compileTimerLabel = $("#compileTimer");
const mainFileSelect = $("#mainFileSelect");
const engineSelect = $("#engineSelect");
const diagnosticsList = $("#diagnosticsList");
const logPanel = $("#logPanel");
const logOutput = $("#logOutput");
const toast = $("#toast");
const modalBackdrop = $("#modalBackdrop");

let projectName = "Research Paper";
let projectMainFile = null;
let files = loadLocalProject();
let activeFile = detectMainFile(files, projectMainFile) || Object.keys(files)[0];
let openFiles = [activeFile];
let dirtyFiles = new Set();
let activities = [];
let selectedContextFile = null;
let renameMode = null;
let pdfUrl = null;
let zoom = null; // null = FitH
let saveTimer;
let compileTimer;
let isCompiling = false;
let compileTickInterval = null;
let compileQueued = false;
let projectEngine = "auto";
let settings = loadSettings();
localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

function projectStorageKey() {
  return `${STORAGE_PREFIX}${PROJECT_ID}`;
}

function loadLocalProject() {
  try {
    const saved = JSON.parse(localStorage.getItem(projectStorageKey()));
    if (saved?.files && Object.keys(saved.files).length) {
      projectName = saved.name || projectName;
      projectMainFile = saved.mainFile || null;
      return saved.files;
    }
  } catch {}
  return { ...DEFAULT_FILES };
}

function loadSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    return {
      fontSize: Number(stored.fontSize) || DEFAULT_SETTINGS.fontSize,
      autoCompile: stored.autoCompile ?? DEFAULT_SETTINGS.autoCompile,
      wordWrap: stored.wordWrap ?? DEFAULT_SETTINGS.wordWrap,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function persistSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  applySettings();
}

function applySettings() {
  document.documentElement.style.setProperty("--editor-font-size", `${settings.fontSize}px`);
  editor.classList.toggle("word-wrap", settings.wordWrap);
  $("#fontSizeValue").textContent = `${settings.fontSize} px`;
  $("#autoCompileToggle").checked = settings.autoCompile;
  $("#wordWrapToggle").checked = settings.wordWrap;
}

function setSaveState(type, message) {
  saveState.className = `save-state ${type || ""}`;
  saveState.innerHTML = `<i></i>${escapeHtml(message)}`;
}

async function saveProject({ announce = false } = {}) {
  const mainFile = detectMainFile(files, projectMainFile) || "main.tex";
  projectMainFile = mainFile;
  try {
    localStorage.setItem(projectStorageKey(), JSON.stringify({ name: projectName, mainFile, files }));
  } catch {}
  setSaveState("saving", "Saving locally…");
  try {
    const response = await fetch(`/api/projects/${PROJECT_ID}`, {
      method: "PUT",
      headers: apiHeaders(true),
      body: JSON.stringify({ name: projectName, mainFile, files }),
    });
    if (response.status === 401) {
      localStorage.removeItem("texora-session");
      location.replace(`/?auth=login&next=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    if (!response.ok) throw new Error("Could not save project.");
    dirtyFiles.clear();
    setSaveState("", "All changes saved");
    renderFiles();
    renderTabs();
    if (announce) {
      addActivity("save", "Project saved", `${Object.keys(files).length} files written to local storage`);
      showToast("Project saved");
    }
  } catch {
    setSaveState("error", "Saved in browser only");
    showToast("Server unreachable; changes kept in browser");
  }
}

function scheduleSave() {
  setSaveState("saving", "Saving changes…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveProject(), 550);
}

function fileType(fileName) {
  if (/\.tex$/i.test(fileName)) return "TEX";
  if (/\.bib$/i.test(fileName)) return "BIB";
  if (/\.md$/i.test(fileName)) return "MD";
  if (/\.(png|jpg|jpeg|gif|webp|svg)$/i.test(fileName)) return "IMG";
  if (/\.(cls|sty)$/i.test(fileName)) return "STY";
  return "DOC";
}

function languageName(fileName) {
  if (/\.tex$/i.test(fileName)) return "LaTeX";
  if (/\.bib$/i.test(fileName)) return "BibTeX";
  if (/\.md$/i.test(fileName)) return "Markdown";
  if (isBinaryFile(fileName)) return "Binary";
  return "Text";
}

function renderProjectName() {
  $("#projectTitle").textContent = projectName;
  $("#sidebarProjectTitle").textContent = projectName;
  const icon = document.querySelector(".sidebar .project-icon");
  if (icon) icon.textContent = (projectName.trim()[0] || "B").toUpperCase();
  document.title = `${projectName} · Berk Compile`;
}

function renderFiles() {
  fileTree.innerHTML = "";
  const names = Object.keys(files).sort((a, b) => a.localeCompare(b));
  $("#fileCount").textContent = `${names.length} ${names.length === 1 ? "file" : "files"}`;
  names.forEach((fileName) => {
    const row = document.createElement("div");
    row.className = `file-item ${fileName === activeFile ? "active" : ""}`;
    row.innerHTML = `<span class="file-icon">${fileType(fileName)}</span><span class="file-name">${escapeHtml(fileName)}</span><button class="icon-button file-more" aria-label="${escapeHtml(fileName)} options">•••</button>`;
    row.addEventListener("click", (event) => {
      if (event.target.closest(".file-more")) return;
      openFile(fileName);
    });
    row.querySelector(".file-more").addEventListener("click", (event) => openFileContextMenu(event, fileName));
    fileTree.append(row);
  });
  renderMainFileOptions();
  if ($("#fileSearchInput") && $("#fileSearchInput").value.trim()) {
    filterFiles();
  }
}

function renderMainFileOptions() {
  if (!mainFileSelect) return;
  const texFiles = Object.keys(files).filter((n) => /\.tex$/i.test(n)).sort((a, b) => a.localeCompare(b));
  const current = detectMainFile(files, projectMainFile);
  if (current) projectMainFile = current;
  mainFileSelect.innerHTML = texFiles.length
    ? texFiles.map((n) => `<option value="${escapeHtml(n)}"${n === projectMainFile ? " selected" : ""}>${escapeHtml(n)}</option>`).join("")
    : `<option value="">—</option>`;
}

function jumpToFileLine(fileName, lineNum) {
  const target = files[fileName] !== undefined ? fileName : detectMainFile(files, projectMainFile);
  if (!target || files[target] === undefined || isBinaryFile(target)) return;
  openFile(target);
  if (!lineNum || lineNum < 1) return;
  const lines = editor.value.split("\n");
  const idx = Math.min(lineNum - 1, lines.length - 1);
  let offset = 0;
  for (let i = 0; i < idx; i += 1) offset += lines[i].length + 1;
  editor.focus();
  editor.setSelectionRange(offset, offset + (lines[idx]?.length || 0));
  const lineHeight = settings.fontSize * 1.65;
  editor.scrollTop = Math.max(0, idx * lineHeight - editor.clientHeight / 3);
  lineNumbers.scrollTop = editor.scrollTop;
  updateCursorPosition();
}

function renderDiagnostics(items = []) {
  if (!diagnosticsList) return;
  diagnosticsList.innerHTML = "";
  if (!Array.isArray(items) || !items.length) return;
  items.forEach((diag) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `diag-item ${diag.severity === "warning" ? "warning" : "error"}`;
    const loc = diag.line ? `${diag.file} · Line ${diag.line}` : diag.file;
    const badge = diag.severity === "warning" ? "Warning" : "Error";
    btn.innerHTML = `<span class="diag-meta">${escapeHtml(badge)} · ${escapeHtml(loc)}</span><span class="diag-msg">${escapeHtml(diag.message)}</span>`;
    btn.addEventListener("click", () => jumpToFileLine(diag.file, diag.line));
    diagnosticsList.append(btn);
  });
}

function showPdf(url) {
  const nextFrame = pdfPreview.cloneNode(false);
  const viewParam = zoom ? `zoom=${zoom}` : "view=FitH";
  nextFrame.src = `${url}#toolbar=1&navpanes=0&${viewParam}`;
  nextFrame.style.display = "block";
  nextFrame.style.transform = "";
  nextFrame.classList.add("pdf-reveal");
  pdfPreview.replaceWith(nextFrame);
  pdfPreview = nextFrame;
  emptyPreview.style.display = "none";
  $("#previewStage")?.classList.add("has-pdf");
  $("#zoomLabel").textContent = zoom ? `${zoom}%` : "Fit";
}

async function exportProjectZip() {
  if (typeof JSZip === "undefined") return showToast("ZIP library unavailable");
  if (!isBinaryFile(activeFile) && files[activeFile] !== undefined) files[activeFile] = editor.value;
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) {
    if (isBinaryFile(name)) {
      zip.file(name, content, { base64: true });
    } else {
      zip.file(name, content);
    }
  }
  const blob = await zip.generateAsync({ type: "blob" });
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = `${projectName.replace(/[<>:"/\\|?*]+/g, "_") || "project"}.zip`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("Project exported as ZIP");
}

async function handleFileUploads(fileList) {
  const list = [...(fileList || [])];
  if (!list.length) return;
  let added = 0;
  for (const file of list) {
    const cleanName = file.name.replaceAll("\\", "/").split("/").pop();
    if (!validFileName(cleanName)) continue;
    if (isBinaryFile(cleanName)) {
      const buf = await file.arrayBuffer();
      let binary = "";
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      files[cleanName] = btoa(binary);
    } else {
      files[cleanName] = await file.text();
    }
    dirtyFiles.add(cleanName);
    added += 1;
  }
  if (!added) return showToast("No valid files uploaded");
  renderFiles();
  saveProject({ announce: true });
  showToast(`Added ${added} ${added === 1 ? "file" : "files"} to project`);
}

function filterFiles() {
  const query = $("#fileSearchInput").value.trim().toLowerCase();
  $$(".file-tree .file-item").forEach((item) => {
    const fileName = item.querySelector(".file-name").textContent.toLowerCase();
    item.style.display = fileName.includes(query) ? "" : "none";
  });
}

function toggleTheme() {
  const isLight = document.body.classList.toggle("light-theme");
  document.documentElement.classList.toggle("light-theme", isLight);
  localStorage.setItem("texora-theme", isLight ? "light" : "dark");
  showToast(isLight ? "Light theme enabled" : "Dark theme enabled");
}

function renderTabs() {
  tabs.innerHTML = "";
  openFiles.forEach((fileName) => {
    if (files[fileName] === undefined) return;
    const button = document.createElement("button");
    button.className = `tab ${fileName === activeFile ? "active" : ""}`;
    button.innerHTML = `<span class="file-icon">${fileType(fileName)}</span><span class="tab-name">${escapeHtml(fileName)}</span>${dirtyFiles.has(fileName) ? '<i class="dirty" title="Unsaved changes"></i>' : '<i class="tab-close" title="Close tab">×</i>'}`;
    button.addEventListener("click", (event) => {
      if (event.target.closest(".tab-close")) {
        event.stopPropagation();
        closeTab(fileName);
        return;
      }
      openFile(fileName);
    });
    tabs.append(button);
  });
}

function openFile(fileName, preserveCurrent = true) {
  if (preserveCurrent && files[activeFile] !== undefined && !isBinaryFile(activeFile)) {
    files[activeFile] = editor.value;
  }
  if (files[fileName] === undefined) return;
  activeFile = fileName;
  if (!openFiles.includes(fileName)) openFiles.push(fileName);

  const isBinary = isBinaryFile(fileName);
  const binaryPreview = $("#binaryPreview");

  if (isBinary) {
    editor.style.display = "none";
    lineNumbers.style.display = "none";
    binaryPreview.style.display = "flex";

    const isImage = /\.(png|jpg|jpeg|gif|webp)$/i.test(fileName);
    if (isImage) {
      const ext = fileName.split(".").pop().toLowerCase();
      const mime = ext === "jpg" ? "jpeg" : ext;
      binaryPreview.innerHTML = `
        <img src="data:image/${mime};base64,${files[fileName]}" alt="${escapeHtml(fileName)}" />
        <div class="binary-info">
          <div class="binary-name">${escapeHtml(fileName)}</div>
          <div class="binary-meta">Image asset · Read-only preview</div>
        </div>
      `;
    } else {
      binaryPreview.innerHTML = `
        <div class="binary-icon">📁</div>
        <div class="binary-info">
          <div class="binary-name">${escapeHtml(fileName)}</div>
          <div class="binary-meta">Binary file · Read-only</div>
        </div>
      `;
    }
  } else {
    editor.style.display = "block";
    lineNumbers.style.display = "flex";
    binaryPreview.style.display = "none";
    editor.value = files[fileName];
  }

  $("#languageLabel").textContent = languageName(fileName);
  renderFiles();
  renderTabs();
  updateEditorMeta();
  if (!isBinary) editor.focus();
  $("#sidebar").classList.remove("open");
}

function closeTab(fileName) {
  if (openFiles.length === 1) return showToast("At least one tab must remain open");
  const index = openFiles.indexOf(fileName);
  openFiles = openFiles.filter((name) => name !== fileName);
  if (activeFile === fileName) activeFile = openFiles[Math.max(0, index - 1)];
  openFile(activeFile, false);
}

function escapeHtml(value) {
  const span = document.createElement("span");
  span.textContent = value;
  return span.innerHTML;
}

function updateEditorMeta() {
  if (isBinaryFile(activeFile)) {
    wordCount.textContent = "Binary file";
    cursorPosition.textContent = "Read-only";
    return;
  }
  const lineCount = editor.value.split("\n").length;
  lineNumbers.innerHTML = Array.from({ length: lineCount }, (_, index) => `<span>${index + 1}</span>`).join("");
  lineNumbers.scrollTop = editor.scrollTop;
  const words = editor.value.trim().match(/[\p{L}\p{N}_]+/gu)?.length || 0;
  wordCount.textContent = `${words} ${words === 1 ? "word" : "words"}`;
  updateCursorPosition();
}

function updateCursorPosition() {
  const rows = editor.value.slice(0, editor.selectionStart).split("\n");
  cursorPosition.textContent = `Ln ${rows.length}, Col ${rows.at(-1).length + 1}`;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("visible"), 2600);
}

function addActivity(type, title, detail) {
  activities.unshift({ type, title, detail, time: new Date() });
  activities = activities.slice(0, 30);
  renderActivities();
}

function renderActivities() {
  const icons = { compile: "▶", save: "✓", file: "+", edit: "✎", error: "!" };
  $("#activityList").innerHTML = activities.length
    ? activities.map((item) => `<div class="activity-item"><span class="activity-icon">${icons[item.type] || "•"}</span><div><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.detail)} · ${item.time.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}</span></div></div>`).join("")
    : `<div class="activity-item"><span class="activity-icon">◷</span><div><strong>No activity yet</strong><span>Save and compile events will appear here.</span></div></div>`;
}

function setCompileState(type, message, pillText) {
  compileStatus.className = `compile-status ${type || ""}`;
  compileStatus.textContent = message;
  compilePill.className = `compile-pill ${type || ""}`;
  compilePill.innerHTML = `<i></i>${escapeHtml(pillText)}`;
}

function showCompileOverlay(mainFile) {
  if (!compileOverlay) return;
  const startedAt = Date.now();
  compileOverlayTitle.textContent = `Compiling ${mainFile}…`;
  compileOverlaySub.textContent = "TeX Live engine is building your document";
  compileTimerLabel.textContent = "0s";
  compileOverlay.classList.add("visible");
  clearInterval(compileTickInterval);
  compileTickInterval = setInterval(() => {
    const secs = Math.floor((Date.now() - startedAt) / 1000);
    compileTimerLabel.textContent = `${secs}s`;
    if (secs >= 6) {
      compileOverlaySub.textContent = "Checking or auto-installing missing LaTeX packages…";
    }
  }, 500);
}

function hideCompileOverlay() {
  clearInterval(compileTickInterval);
  compileTickInterval = null;
  if (compileOverlay) compileOverlay.classList.remove("visible");
}

async function compile() {
  if (isCompiling) {
    compileQueued = true;
    return;
  }
  if (!isBinaryFile(activeFile) && files[activeFile] !== undefined) {
    files[activeFile] = editor.value;
  }
  const mainFile = detectMainFile(files, projectMainFile);
  if (!mainFile || typeof files[mainFile] !== "string") {
    setCompileState("error", "No main .tex document found", "Error");
    return showToast("A .tex file containing \\begin{document} is required to compile");
  }
  projectMainFile = mainFile;
  renderMainFileOptions();
  isCompiling = true;
  compileQueued = false;
  compileButton.disabled = true;
  compileButton.classList.add("is-loading");
  const emptyBtn = $("#emptyCompileButton");
  if (emptyBtn) emptyBtn.disabled = true;
  compileLabel.textContent = "Compiling…";
  setCompileState("compiling", `Compiling ${mainFile}…`, "Compiling");
  showCompileOverlay(mainFile);

  try {
    const response = await fetch("/api/compile", {
      method: "POST",
      headers: apiHeaders(true),
      body: JSON.stringify({ files, mainFile, engine: projectEngine }),
    });
    if (response.status === 401) {
      localStorage.removeItem("texora-session");
      location.replace(`/?auth=login&next=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    if (!response.ok) {
      const result = await response.json();
      throw Object.assign(new Error(result.error), { log: result.log, diagnostics: result.diagnostics || [] });
    }
    const engine = response.headers.get("X-Compile-Engine") || "pdflatex";
    const installed = (response.headers.get("X-Installed-Packages") || "").split(",").filter(Boolean);
    let diagnostics = [];
    try {
      const diagHeader = response.headers.get("X-Diagnostics");
      if (diagHeader) {
        const bytes = Uint8Array.from(atob(diagHeader), (c) => c.charCodeAt(0));
        diagnostics = JSON.parse(new TextDecoder("utf-8").decode(bytes));
      }
    } catch {}
    renderDiagnostics(diagnostics);

    const blob = await response.blob();
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(blob);
    showPdf(pdfUrl);
    const time = new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
    setCompileState("success", `Last compiled (${engine}): ${time}`, "Success");
    const installedNote = installed.length ? `\nAuto-installed packages: ${installed.join(", ")}` : "";
    logOutput.textContent = `Compilation succeeded.\n\nMain file: ${mainFile}\nEngine: ${engine}\nPDF size: ${(blob.size / 1024).toFixed(1)} KB\nTime: ${time}${installedNote}`;
    addActivity("compile", "PDF compiled", `${mainFile} · ${engine} · ${(blob.size / 1024).toFixed(1)} KB`);
    showToast(installed.length ? `PDF ready (${installed.length} package${installed.length > 1 ? "s" : ""} installed)` : "PDF updated");
  } catch (error) {
    const message = error.log || error.message;
    renderDiagnostics(error.diagnostics || []);
    setCompileState("error", "Compilation failed; inspect log", "Error");
    logOutput.textContent = message;
    logPanel.classList.add("visible");
    addActivity("error", "Compilation error", error.message);
  } finally {
    isCompiling = false;
    hideCompileOverlay();
    compileButton.disabled = false;
    compileButton.classList.remove("is-loading");
    if (emptyBtn) emptyBtn.disabled = false;
    compileLabel.textContent = "Compile";
    if (compileQueued) {
      compileQueued = false;
      setTimeout(compile, 200);
    }
  }
}

function insertSnippet(snippet) {
  if (isBinaryFile(activeFile)) return showToast("Cannot insert LaTeX snippets into a binary file");
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const selected = editor.value.slice(start, end);
  const content = selected ? snippet.replace("selected text", selected) : snippet;
  editor.setRangeText(content, start, end, "end");
  editor.dispatchEvent(new Event("input"));
  editor.focus();
}

function openModal(id) {
  modalBackdrop.classList.add("visible");
  $$(".modal").forEach((modal) => modal.classList.toggle("visible", modal.id === id));
  setTimeout(() => $(`#${id} input`)?.focus(), 50);
}

function closeModals() {
  modalBackdrop.classList.remove("visible");
  $$(".modal").forEach((modal) => modal.classList.remove("visible"));
}

function validFileName(fileName) {
  if (!fileName) return false;
  const clean = fileName.replaceAll("\\", "/");
  if (clean.startsWith("/") || clean.endsWith("/") || clean.includes("//")) return false;
  return !clean.split("/").some((part) => !part || part === "." || part === "..");
}

function createFile(rawName) {
  const fileName = rawName.replaceAll("\\", "/");
  if (!validFileName(fileName)) return showToast("Enter a valid file name");
  if (files[fileName] !== undefined) return showToast("A file with that name already exists");
  files[fileName] = fileName.endsWith(".tex") ? "% New LaTeX file\n" : "";
  dirtyFiles.add(fileName);
  openFile(fileName);
  scheduleSave();
  addActivity("file", `Created ${fileName}`, "New file added to project");
  closeModals();
}

function renameFile(oldName, rawNewName) {
  const newName = rawNewName.replaceAll("\\", "/");
  if (!validFileName(newName)) return showToast("Enter a valid file name");
  if (files[newName] !== undefined && oldName !== newName) return showToast("A file with that name already exists");
  if (activeFile === oldName && !isBinaryFile(oldName)) files[oldName] = editor.value;
  files[newName] = files[oldName];
  if (newName !== oldName) {
    delete files[oldName];
    dirtyFiles.delete(oldName);
  }
  openFiles = openFiles.map((name) => (name === oldName ? newName : name));
  if (activeFile === oldName) activeFile = newName;
  if (projectMainFile === oldName) projectMainFile = newName;
  dirtyFiles.add(newName);
  openFile(activeFile, false);
  scheduleSave();
  addActivity("edit", `Renamed ${oldName}`, `New name: ${newName}`);
  closeModals();
}

function deleteFile(fileName) {
  const allNames = Object.keys(files);
  if (allNames.length <= 1) return showToast("Cannot delete the only file in the project");
  const currentMain = detectMainFile(files, projectMainFile);
  if (fileName === currentMain) return showToast(`Cannot delete the active main document (${fileName})`);
  if (!confirm(`Delete ${fileName}?`)) return;
  delete files[fileName];
  dirtyFiles.delete(fileName);
  openFiles = openFiles.filter((name) => name !== fileName);
  const fallback = detectMainFile(files, projectMainFile) || Object.keys(files)[0];
  if (!openFiles.length) openFiles = [fallback];
  if (activeFile === fileName) activeFile = openFiles[0];
  openFile(activeFile, false);
  scheduleSave();
  addActivity("file", `Deleted ${fileName}`, "Removed from project");
}

function openFileContextMenu(event, fileName) {
  event.stopPropagation();
  selectedContextFile = fileName;
  const menu = $("#fileContextMenu");
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - 205)}px`;
  menu.style.top = `${Math.min(event.clientY, window.innerHeight - 145)}px`;
  menu.classList.add("visible");
}

function renameProject(newName) {
  if (!newName.trim()) return showToast("Project name cannot be empty");
  const oldName = projectName;
  projectName = newName.trim();
  renderProjectName();
  scheduleSave();
  addActivity("edit", "Project renamed", `${oldName} → ${projectName}`);
  closeModals();
}

function resetProject() {
  if (!confirm("Reset this project back to the starter template?")) return;
  files = { ...DEFAULT_FILES };
  projectName = "Research Paper";
  projectMainFile = "main.tex";
  activeFile = "main.tex";
  openFiles = ["main.tex"];
  dirtyFiles.clear();
  renderProjectName();
  openFile("main.tex", false);
  saveProject({ announce: true });
  compile();
  showToast("Project reset to starter template");
}

function setLayout(layout) {
  $("#appShell").classList.remove("layout-editor", "layout-preview");
  if (layout !== "split") $("#appShell").classList.add(`layout-${layout}`);
  $$(".view-button").forEach((button) => button.classList.toggle("active", button.dataset.layout === layout));
  localStorage.setItem("texora-layout", layout);
}

function initializeResizer() {
  const resizer = $("#panelResizer");
  resizer.addEventListener("pointerdown", (event) => {
    resizer.setPointerCapture(event.pointerId);
    resizer.classList.add("dragging");
  });
  resizer.addEventListener("pointermove", (event) => {
    if (!resizer.hasPointerCapture(event.pointerId)) return;
    const sidebar = $("#sidebar");
    const isDrawer = getComputedStyle(sidebar).position === "fixed";
    const sidebarWidth = isDrawer ? 0 : sidebar.getBoundingClientRect().width;
    const available = window.innerWidth - sidebarWidth;
    const percent = Math.max(25, Math.min(75, ((event.clientX - sidebarWidth) / available) * 100));
    document.documentElement.style.setProperty("--editor-ratio", `${percent}%`);
  });
  resizer.addEventListener("pointerup", (event) => {
    resizer.releasePointerCapture(event.pointerId);
    resizer.classList.remove("dragging");
  });
}

editor.addEventListener("input", () => {
  if (!isBinaryFile(activeFile)) {
    files[activeFile] = editor.value;
    dirtyFiles.add(activeFile);
    updateEditorMeta();
    renderTabs();
    scheduleSave();
    if (settings.autoCompile && /\.(tex|bib)$/i.test(activeFile)) {
      clearTimeout(compileTimer);
      compileTimer = setTimeout(compile, 1800);
    }
  }
});

editor.addEventListener("scroll", () => { lineNumbers.scrollTop = editor.scrollTop; });
editor.addEventListener("click", updateCursorPosition);
editor.addEventListener("keyup", updateCursorPosition);
editor.addEventListener("keydown", (event) => {
  if (event.key === "Tab") {
    event.preventDefault();
    editor.setRangeText("  ", editor.selectionStart, editor.selectionEnd, "end");
    editor.dispatchEvent(new Event("input"));
  }
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    compile();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    if (!isBinaryFile(activeFile)) files[activeFile] = editor.value;
    saveProject({ announce: true });
  }
});

compileButton.addEventListener("click", compile);
$("#emptyCompileButton").addEventListener("click", compile);
$("#newFileButton").addEventListener("click", () => openModal("newFileModal"));
$("#uploadFileButton")?.addEventListener("click", () => $("#editorFileUploadInput")?.click());
$("#editorFileUploadInput")?.addEventListener("change", async (event) => {
  await handleFileUploads(event.target.files);
  event.target.value = "";
});
mainFileSelect?.addEventListener("change", () => {
  projectMainFile = mainFileSelect.value || null;
  if (projectMainFile && files[projectMainFile] !== undefined) openFile(projectMainFile);
  saveProject();
  compile();
});
engineSelect?.addEventListener("change", () => {
  projectEngine = engineSelect.value || "auto";
  compile();
});
$("#downloadButton").addEventListener("click", () => {
  const isBinary = isBinaryFile(activeFile);
  if (!isBinary) files[activeFile] = editor.value;
  downloadFile(activeFile, files[activeFile], isBinary);
  showToast(`Downloaded ${activeFile}`);
});

$("#pdfDownloadButton").addEventListener("click", () => {
  if (!pdfUrl) return showToast("Compile the document first");
  const link = document.createElement("a");
  link.href = pdfUrl;
  link.download = `${projectName}.pdf`;
  link.click();
});
$("#logButton").addEventListener("click", () => logPanel.classList.toggle("visible"));
$("#closeLog").addEventListener("click", () => logPanel.classList.remove("visible"));
$("#historyButton").addEventListener("click", () => $("#activityDrawer").classList.add("visible"));
$("#closeHistory").addEventListener("click", () => $("#activityDrawer").classList.remove("visible"));
$("#shareButton").addEventListener("click", () => showToast("Real-time collaboration is coming in a future release"));
$("#settingsButton").addEventListener("click", () => openModal("settingsModal"));
$("#sidebarToggle").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
$("#themeToggleButton").addEventListener("click", toggleTheme);
$("#shortcutsButton").addEventListener("click", () => openModal("shortcutsModal"));
$("#fileSearchInput").addEventListener("input", filterFiles);
$("#projectMenuButton").addEventListener("click", (event) => {
  event.stopPropagation();
  $("#projectMenu").classList.toggle("visible");
});

$$(".tool-button").forEach((button) => button.addEventListener("click", () => insertSnippet(button.dataset.insert)));
$$(".view-button").forEach((button) => button.addEventListener("click", () => setLayout(button.dataset.layout)));
$$(".modal-close").forEach((button) => button.addEventListener("click", closeModals));
$$("[data-exit-link]").forEach((link) => link.addEventListener("click", async (event) => {
  event.preventDefault();
  if (!isBinaryFile(activeFile) && files[activeFile] !== undefined) {
    files[activeFile] = editor.value;
  }
  if (dirtyFiles.size > 0) {
    await saveProject().catch(() => {});
  }
  location.href = link.href;
}));

$("#newFileForm").addEventListener("submit", (event) => {
  event.preventDefault();
  createFile($("#newFileName").value.trim());
});
$("#renameForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (renameMode?.type === "file") renameFile(renameMode.value, $("#renameInput").value.trim());
  if (renameMode?.type === "project") renameProject($("#renameInput").value);
});

$("#fileContextMenu").addEventListener("click", (event) => {
  const action = event.target.closest("button")?.dataset.fileAction;
  if (!action || !selectedContextFile) return;
  if (action === "rename") {
    renameMode = { type: "file", value: selectedContextFile };
    $("#renameTitle").textContent = "Rename File";
    $("#renameDescription").textContent = selectedContextFile;
    $("#renameInput").value = selectedContextFile;
    openModal("renameModal");
  }
  if (action === "download") {
    const isBinary = isBinaryFile(selectedContextFile);
    downloadFile(selectedContextFile, files[selectedContextFile], isBinary);
  }
  if (action === "delete") deleteFile(selectedContextFile);
  $("#fileContextMenu").classList.remove("visible");
});

$("#projectMenu").addEventListener("click", (event) => {
  const action = event.target.closest("button")?.dataset.projectAction;
  if (action === "rename") {
    renameMode = { type: "project", value: projectName };
    $("#renameTitle").textContent = "Rename Project";
    $("#renameDescription").textContent = "Displayed in the top bar and dashboard";
    $("#renameInput").value = projectName;
    openModal("renameModal");
  }
  if (action === "save") saveProject({ announce: true });
  if (action === "export-zip") exportProjectZip();
  if (action === "reset") resetProject();
  $("#projectMenu").classList.remove("visible");
});

document.addEventListener("click", () => {
  $("#fileContextMenu").classList.remove("visible");
  $("#projectMenu").classList.remove("visible");
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeModals();
    logPanel.classList.remove("visible");
    $("#activityDrawer").classList.remove("visible");
  }

  const activeTag = document.activeElement?.tagName?.toLowerCase();
  const isEditing = activeTag === "textarea" || activeTag === "input";

  if (!isEditing && event.key === "?") {
    event.preventDefault();
    openModal("shortcutsModal");
  }
  if (event.altKey && event.key.toLowerCase() === "s") {
    event.preventDefault();
    $("#sidebar").classList.toggle("open");
  }
});
modalBackdrop.addEventListener("click", (event) => {
  if (event.target === modalBackdrop) closeModals();
});

$("#fontDecrease").addEventListener("click", () => {
  settings.fontSize = Math.max(12, settings.fontSize - 1);
  persistSettings();
});
$("#fontIncrease").addEventListener("click", () => {
  settings.fontSize = Math.min(22, settings.fontSize + 1);
  persistSettings();
});
$("#autoCompileToggle").addEventListener("change", (event) => {
  settings.autoCompile = event.target.checked;
  persistSettings();
  showToast(settings.autoCompile ? "Auto-compile enabled" : "Auto-compile disabled");
});
$("#wordWrapToggle").addEventListener("change", (event) => {
  settings.wordWrap = event.target.checked;
  persistSettings();
});

$("#zoomIn").addEventListener("click", () => {
  zoom = Math.min(200, (zoom || 100) + 20);
  $("#zoomLabel").textContent = `${zoom}%`;
  if (pdfUrl) showPdf(pdfUrl);
});
$("#zoomOut").addEventListener("click", () => {
  zoom = Math.max(60, (zoom || 100) - 20);
  $("#zoomLabel").textContent = `${zoom}%`;
  if (pdfUrl) showPdf(pdfUrl);
});
$("#zoomLabel")?.addEventListener("click", () => {
  zoom = null;
  $("#zoomLabel").textContent = "Fit";
  if (pdfUrl) showPdf(pdfUrl);
});

async function bootstrap() {
  applySettings();
  initializeResizer();
  setLayout(localStorage.getItem("texora-layout") || "split");
  renderActivities();

  const isLight = localStorage.getItem("texora-theme") === "light";
  document.documentElement.classList.toggle("light-theme", isLight);
  document.body.classList.toggle("light-theme", isLight);

  if (session?.user?.name) {
    const footerAvatar = document.querySelector(".sidebar-footer .avatar");
    const footerName = document.querySelector(".sidebar-footer strong");
    const footerSub = document.querySelector(".sidebar-footer span");
    if (footerAvatar) {
      footerAvatar.textContent = session.user.name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
    }
    if (footerName) footerName.textContent = session.user.name;
    if (footerSub && session.user.email) footerSub.textContent = session.user.email;
  }

  try {
    const response = await fetch(`/api/projects/${PROJECT_ID}`, { headers: apiHeaders() });
    if (response.ok) {
      const project = await response.json();
      if (project.files && Object.keys(project.files).length) {
        projectName = project.name || projectName;
        projectMainFile = project.mainFile || null;
        files = project.files;
        activeFile = detectMainFile(files, projectMainFile) || Object.keys(files)[0];
        openFiles = [activeFile];
      }
      setSaveState("", "All changes saved");
    } else if (response.status === 401) {
      localStorage.removeItem("texora-session");
      location.replace(`/?auth=login&next=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    } else if (response.status === 404) {
      await saveProject();
    }
  } catch {
    setSaveState("error", "Local mode · server offline");
  }
  renderProjectName();
  openFile(activeFile, false);
  addActivity("save", "Project opened", `${Object.keys(files).length} files loaded`);
  setTimeout(compile, 450);
}

bootstrap();

const DEFAULT_PROJECT_FILES = {
  "main.tex": "\\documentclass[12pt,a4paper]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}\n\\usepackage{geometry}\n\\usepackage{amsmath}\n\\geometry{margin=2.5cm}\n\n\\title{New Academic Paper}\n\\author{}\n\\date{\\today}\n\n\\begin{document}\n\\maketitle\n\n\\section{Introduction}\nStart writing here.\n\n\\end{document}\n",
  "references.bib": "",
  "notes.md": "# Project Notes\n",
};

function isBinaryFile(fileName) {
  const textExtensions = /\.(tex|cls|sty|ist|bib|bst|bbx|cbx|lbx|dbx|txt|md|html|css|js|json|xml|cfg|clo|def|ldf|fd|cwl|tikz|pgf|csv|dat|tsv|yaml|yml|py|sh|latexmkrc|log|aux|toc|out|bbl|blg)$/i;
  if (!fileName.includes(".")) return false;
  return !textExtensions.test(fileName);
}

function isBuildArtifact(fileName) {
  return /\.(aux|log|fls|fdb_latexmk|synctex\.gz|bbl|blg|nav|snm|vrb|toc|out|lot|lof|bcf|run\.xml)$/i.test(fileName);
}

function detectMainFile(files) {
  const names = Object.keys(files);
  const isDocTex = (name) =>
    /\.tex$/i.test(name) &&
    typeof files[name] === "string" &&
    /\\documentclass\b/.test(files[name]) &&
    /\\begin\s*\{document\}/.test(files[name]);

  if (files["main.tex"] && isDocTex("main.tex")) return "main.tex";
  const rootDocs = names.filter((n) => !n.includes("/") && isDocTex(n));
  if (rootDocs.length) {
    return rootDocs.find((n) => /^(main|document|thesis|paper|cv|resume)\.tex$/i.test(n)) || rootDocs[0];
  }
  const anyDocs = names.filter(isDocTex);
  if (anyDocs.length) return anyDocs[0];
  return names.find((n) => /\.tex$/i.test(n)) || "main.tex";
}

let session;
let projects = [];
let selectedProjectId = null;
try { session = JSON.parse(localStorage.getItem("texora-session")); } catch {}
if (!session?.token) {
  location.replace(`/?auth=login&next=${encodeURIComponent(location.pathname + location.search)}`);
}

const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${session.token}` });

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  setTimeout(() => toast.classList.remove("visible"), 2300);
}

function applySavedTheme() {
  const isLight = localStorage.getItem("texora-theme") === "light";
  document.documentElement.classList.toggle("light-theme", isLight);
  document.body.classList.toggle("light-theme", isLight);
}

function toggleTheme() {
  const isLight = !document.body.classList.contains("light-theme");
  localStorage.setItem("texora-theme", isLight ? "light" : "dark");
  applySavedTheme();
  showToast(isLight ? "Light theme enabled" : "Dark theme enabled");
}

function renderUser() {
  const user = session.user;
  const nameEl = document.querySelector("#userName");
  const emailEl = document.querySelector("#userEmail");
  nameEl.textContent = user.name;
  nameEl.title = user.name;
  emailEl.textContent = user.email;
  emailEl.title = user.email;
  document.querySelector("#avatar").textContent = user.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

function relativeDate(value) {
  if (!value) return "Not updated yet";
  const minutes = Math.round((Date.now() - new Date(value)) / 60000);
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes}m ago`;
  if (minutes < 1440) return `Updated ${Math.round(minutes / 60)}h ago`;
  return new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function escapeHtml(value) {
  const span = document.createElement("span");
  span.textContent = value;
  return span.innerHTML;
}

function renderProjects(query = "") {
  const filtered = projects.filter((project) => project.name.toLowerCase().includes(query.toLowerCase()));
  document.querySelector("#projectCount").textContent = projects.length;
  document.querySelector("#totalFiles").textContent = projects.reduce((total, project) => total + project.fileCount, 0);
  document.querySelector("#projectGrid").innerHTML = filtered.length ? filtered.map((project) => `
    <article class="project-card" data-project="${project.id}">
      <div class="project-card-top"><div class="project-icon">${escapeHtml((project.name[0] || "T").toUpperCase())}</div><button title="Project options">•••</button></div>
      <h3>${escapeHtml(project.name)}</h3>
      <p>${project.fileCount} ${project.fileCount === 1 ? "file" : "files"} · LaTeX project</p>
      <div class="project-meta"><span>${relativeDate(project.updatedAt)}</span><span>LaTeX → PDF</span></div>
    </article>`).join("") : `<div class="empty-state"><strong>No projects yet</strong><span>Create your first LaTeX project or import an Overleaf ZIP.</span><button class="primary-button" id="emptyNewProject">Create new project</button></div>`;
  document.querySelectorAll(".project-card").forEach((card) => {
    card.addEventListener("click", () => { location.href = `/editor?project=${encodeURIComponent(card.dataset.project)}`; });
    card.querySelector("button").addEventListener("click", (event) => {
      event.stopPropagation();
      selectedProjectId = card.dataset.project;
      const menu = document.querySelector("#projectMenu");
      const rect = event.currentTarget.getBoundingClientRect();
      menu.style.left = `${Math.max(8, Math.min(rect.right - 185, window.innerWidth - 193))}px`;
      menu.style.top = `${Math.min(rect.bottom + 5, window.innerHeight - 135)}px`;
      menu.classList.add("visible");
    });
  });
  document.querySelector("#emptyNewProject")?.addEventListener("click", openTemplatesModal);
}

async function loadProjects() {
  const response = await fetch("/api/projects", { headers: headers() });
  if (response.status === 401) {
    localStorage.removeItem("texora-session");
    location.replace(`/?auth=login&next=${encodeURIComponent(location.pathname + location.search)}`);
    return;
  }
  const result = await response.json();
  projects = result.projects || [];
  renderProjects();
}

function openTemplatesModal() {
  const backdrop = document.querySelector("#templatesModalBackdrop");
  if (backdrop) backdrop.classList.add("visible");
  const nameInput = document.querySelector("#templateProjectName");
  if (nameInput) setTimeout(() => nameInput.focus(), 40);
}
function closeTemplatesModal() {
  const backdrop = document.querySelector("#templatesModalBackdrop");
  if (backdrop) backdrop.classList.remove("visible");
}

const safeAddListener = (selector, event, handler) => {
  const el = document.querySelector(selector);
  if (el) el.addEventListener(event, handler);
};

safeAddListener("#newProjectButton", "click", openTemplatesModal);
safeAddListener("#templatesButton", "click", openTemplatesModal);
safeAddListener("#templatesClose", "click", closeTemplatesModal);
safeAddListener("#cancelTemplateProject", "click", closeTemplatesModal);

const templatesBackdrop = document.querySelector("#templatesModalBackdrop");
if (templatesBackdrop) {
  templatesBackdrop.addEventListener("click", (event) => {
    if (event.target.id === "templatesModalBackdrop") closeTemplatesModal();
  });
}

document.querySelectorAll(".template-card").forEach((card) => {
  card.addEventListener("click", () => {
    document.querySelectorAll(".template-card").forEach((c) => {
      c.classList.remove("active");
      c.style.borderColor = "var(--border-md)";
      c.style.backgroundColor = "rgba(255,255,255,.02)";
    });
    card.classList.add("active");
    card.style.borderColor = "var(--accent)";
    card.style.backgroundColor = "rgba(124,106,240,.06)";

    const templateId = card.dataset.template;
    const selectedInput = document.querySelector("#selectedTemplateId");
    if (selectedInput) selectedInput.value = templateId;

    const zipUploadField = document.querySelector("#zipUploadField");
    const nameInput = document.querySelector("#templateProjectName");

    if (templateId === "article") {
      if (zipUploadField) zipUploadField.style.display = "none";
      if (nameInput) nameInput.value = "New LaTeX Project";
    } else if (templateId === "zip") {
      if (zipUploadField) zipUploadField.style.display = "flex";
      if (nameInput) nameInput.value = "Imported Overleaf Project";
    }
  });
});

document.querySelector("#templateZipFile")?.addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (file) {
    const nameInput = document.querySelector("#templateProjectName");
    if (nameInput) {
      const nameWithoutExt = file.name.substring(0, file.name.lastIndexOf(".")) || file.name;
      nameInput.value = nameWithoutExt.split(/[-_]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    }
  }
});

const templateForm = document.querySelector("#templateProjectForm");
if (templateForm) {
  templateForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const nameInput = document.querySelector("#templateProjectName");
    const selectedInput = document.querySelector("#selectedTemplateId");
    if (!nameInput || !selectedInput) return;

    const name = nameInput.value.trim();
    const templateId = selectedInput.value;
    const id = `project-${Date.now().toString(36)}`;

    let bodyData = { name };

    if (templateId === "article") {
      bodyData.files = {
        ...DEFAULT_PROJECT_FILES,
        "main.tex": DEFAULT_PROJECT_FILES["main.tex"].replace("New Academic Paper", name),
      };
    } else if (templateId === "zip") {
      const fileInput = document.querySelector("#templateZipFile");
      const file = fileInput?.files[0];
      if (!file) {
        showToast("Please select a ZIP archive");
        return;
      }

      showToast("Extracting ZIP archive…");
      try {
        const arrayBuffer = await file.arrayBuffer();
        const zip = new JSZip();
        const loadedZip = await zip.loadAsync(arrayBuffer);

        const paths = Object.keys(loadedZip.files);
        const contentPaths = paths.filter((p) => {
          const isDir = loadedZip.files[p].dir;
          const clean = p.replaceAll("\\", "/");
          return !isDir && !clean.startsWith("__MACOSX/") && !clean.includes("/__MACOSX/") && !clean.split("/").some((part) => part.startsWith("."));
        });

        let commonPrefix = "";
        if (contentPaths.length > 0) {
          let remaining = contentPaths.map((p) => p.replaceAll("\\", "/"));
          while (true) {
            const parts = remaining[0].split("/");
            if (parts.length <= 1) break;
            const candidate = `${parts[0]}/`;
            if (!remaining.every((p) => p.startsWith(candidate))) break;
            commonPrefix += candidate;
            remaining = remaining.map((p) => p.slice(candidate.length));
          }
        }

        const files = {};
        for (const [rawPath, zipEntry] of Object.entries(loadedZip.files)) {
          if (zipEntry.dir) continue;
          const normalized = rawPath.replaceAll("\\", "/");
          if (normalized.startsWith("__MACOSX/") || normalized.includes("/__MACOSX/") || normalized.split("/").some((part) => part.startsWith("."))) {
            continue;
          }

          const relativePath = commonPrefix ? normalized.slice(commonPrefix.length) : normalized;
          if (!relativePath || isBuildArtifact(relativePath)) continue;

          if (isBinaryFile(relativePath)) {
            files[relativePath] = await zipEntry.async("base64");
          } else {
            files[relativePath] = await zipEntry.async("string");
          }
        }

        if (Object.keys(files).length === 0) {
          showToast("ZIP archive is empty or contains no supported files");
          return;
        }

        const detectedMain = detectMainFile(files);
        if (!Object.keys(files).some((f) => /\.tex$/i.test(f))) {
          files["main.tex"] = DEFAULT_PROJECT_FILES["main.tex"].replace("New Academic Paper", name);
          bodyData.mainFile = "main.tex";
        } else {
          bodyData.mainFile = detectedMain;
        }

        bodyData.files = files;
      } catch (err) {
        console.error("Failed to parse zip archive:", err);
        showToast("Failed to extract ZIP archive");
        return;
      }
    }

    const response = await fetch(`/api/projects/${id}`, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify(bodyData),
    });

    if (!response.ok) {
      let errMsg = "Could not create project";
      try {
        const errData = await response.json();
        if (errData?.error) errMsg = errData.error;
      } catch {}
      showToast(errMsg);
      return;
    }
    location.href = `/editor?project=${encodeURIComponent(id)}`;
  });
}

function closeRename() {
  const backdrop = document.querySelector("#renameBackdrop");
  if (backdrop) backdrop.classList.remove("visible");
}

safeAddListener("#renameClose", "click", closeRename);
safeAddListener("#cancelRename", "click", closeRename);

const renameBackdrop = document.querySelector("#renameBackdrop");
if (renameBackdrop) {
  renameBackdrop.addEventListener("click", (event) => {
    if (event.target.id === "renameBackdrop") closeRename();
  });
}

safeAddListener("#projectSearch", "input", (event) => renderProjects(event.target.value));
safeAddListener("#sharedButton", "click", () => showToast("Shared workspaces are coming in a future release"));

function openSettings() {
  const nameInput = document.querySelector("#settingsUserName");
  const emailInput = document.querySelector("#settingsUserEmail");
  if (nameInput) nameInput.value = session.user.name;
  if (emailInput) emailInput.value = session.user.email;

  const backdrop = document.querySelector("#settingsBackdrop");
  if (backdrop) backdrop.classList.add("visible");
}

function closeSettings() {
  const backdrop = document.querySelector("#settingsBackdrop");
  if (backdrop) backdrop.classList.remove("visible");
}

safeAddListener("#settingsButton", "click", openSettings);
safeAddListener("#settingsClose", "click", closeSettings);
safeAddListener("#cancelSettings", "click", closeSettings);

const settingsBackdrop = document.querySelector("#settingsBackdrop");
if (settingsBackdrop) {
  settingsBackdrop.addEventListener("click", (event) => {
    if (event.target.id === "settingsBackdrop") closeSettings();
  });
}

const settingsForm = document.querySelector("#settingsForm");
if (settingsForm) {
  settingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const nameEl = document.querySelector("#settingsUserName");
    const emailEl = document.querySelector("#settingsUserEmail");
    if (nameEl && emailEl) {
      const name = nameEl.value.trim();
      const email = emailEl.value.trim();
      if (name && email) {
        const response = await fetch("/api/auth/me", {
          method: "PATCH",
          headers: headers(),
          body: JSON.stringify({ name, email }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          showToast(result.error || "Could not save settings");
          return;
        }
        session.user = result.user;
        localStorage.setItem("texora-session", JSON.stringify(session));
        renderUser();
      }
    }
    closeSettings();
    showToast("Settings saved");
  });
}

safeAddListener("#logoutButton", "click", async () => {
  await fetch("/api/auth/logout", { method: "POST", headers: headers() }).catch(() => {});
  localStorage.removeItem("texora-session");
  location.href = "/";
});

const projectForm = document.querySelector("#projectForm");
if (projectForm) {
  projectForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const nameEl = document.querySelector("#projectName");
    if (!nameEl) return;
    const name = nameEl.value.trim();
    const id = `project-${Date.now().toString(36)}`;
    const files = { ...DEFAULT_PROJECT_FILES, "main.tex": DEFAULT_PROJECT_FILES["main.tex"].replace("New Academic Paper", name) };
    const response = await fetch(`/api/projects/${id}`, { method: "PUT", headers: headers(), body: JSON.stringify({ name, files }) });
    if (!response.ok) return showToast("Could not create project");
    location.href = `/editor?project=${encodeURIComponent(id)}`;
  });
}

const projectMenu = document.querySelector("#projectMenu");
if (projectMenu) {
  projectMenu.addEventListener("click", async (event) => {
    const action = event.target.closest("button")?.dataset.action;
    if (!action || !selectedProjectId) return;
    const project = projects.find((item) => item.id === selectedProjectId);
    projectMenu.classList.remove("visible");
    if (action === "open") location.href = `/editor?project=${encodeURIComponent(selectedProjectId)}`;
    if (action === "rename") {
      const renameInput = document.querySelector("#renameProjectName");
      if (renameInput) renameInput.value = project?.name || "";
      const renameBack = document.querySelector("#renameBackdrop");
      if (renameBack) {
        renameBack.classList.add("visible");
        setTimeout(() => renameInput.focus(), 40);
      }
    }
    if (action === "delete") {
      if (!confirm(`Permanently delete "${project?.name || "this project"}"?`)) return;
      const response = await fetch(`/api/projects/${selectedProjectId}`, { method: "DELETE", headers: headers() });
      if (!response.ok) return showToast("Could not delete project");
      projects = projects.filter((item) => item.id !== selectedProjectId);
      const searchInput = document.querySelector("#projectSearch");
      renderProjects(searchInput ? searchInput.value : "");
      showToast("Project deleted");
    }
  });
}

const renameForm = document.querySelector("#renameForm");
if (renameForm) {
  renameForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const renameInput = document.querySelector("#renameProjectName");
    if (!renameInput) return;
    const name = renameInput.value.trim();
    const response = await fetch(`/api/projects/${selectedProjectId}`, { method: "PATCH", headers: headers(), body: JSON.stringify({ name }) });
    if (!response.ok) return showToast("Could not rename project");
    const project = projects.find((item) => item.id === selectedProjectId);
    if (project) {
      project.name = name;
      project.updatedAt = new Date().toISOString();
    }
    closeRename();
    const searchInput = document.querySelector("#projectSearch");
    renderProjects(searchInput ? searchInput.value : "");
    showToast("Project renamed");
  });
}

document.addEventListener("click", () => {
  const menu = document.querySelector("#projectMenu");
  if (menu) menu.classList.remove("visible");
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeTemplatesModal();
    closeRename();
    closeSettings();
    document.querySelector("#projectMenu")?.classList.remove("visible");
  }
});

safeAddListener("#themeToggleButton", "click", toggleTheme);
applySavedTheme();
renderUser();
loadProjects().catch(() => showToast("Could not load projects"));

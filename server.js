const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { spawn } = require("node:child_process");

const PORT = Number(process.env.PORT) || 4173;
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const PROJECTS_FILE = path.join(DATA_DIR, "projects.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const SERVE_STATIC = process.env.SERVE_STATIC !== "false";
const MAX_BODY_BYTES = 60 * 1024 * 1024;
const COMPILATION_TIMEOUT_MS = 90_000;
const TLMGR_TIMEOUT_MS = 120_000;
const MAX_AUTO_INSTALL_ROUNDS = 8;
const scrypt = promisify(crypto.scrypt);
const sessions = new Map();
let tlmgrLock = Promise.resolve();

function withTlmgrLock(fn) {
  const next = tlmgrLock.then(fn, fn);
  tlmgrLock = next.catch(() => {});
  return next;
}

function parseLatexDiagnostics(logOutput, fallbackFile = "main.tex") {
  const diagnostics = [];
  const seen = new Set();
  const lines = String(logOutput || "").split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    // File-line-error format: ./main.tex:51: Undefined control sequence.
    const fle = line.match(/^(?:\.\/)?([^:\r\n]+\.(?:tex|sty|cls|bib)):(\d+):\s*(.+)$/);
    if (fle) {
      const file = fle[1].trim();
      const lineNum = Number(fle[2]);
      let msg = fle[3].trim();
      if (lines[i + 1] && /^l\.\d+\s/.test(lines[i + 1])) {
        msg += ` (${lines[i + 1].trim()})`;
      }
      const key = `err:${file}:${lineNum}:${msg}`;
      if (!seen.has(key) && !/Fatal error occurred/i.test(msg) && !/Emergency stop/i.test(msg)) {
        seen.add(key);
        diagnostics.push({ severity: "error", file, line: lineNum, message: msg });
      }
      continue;
    }

    // Classic ! LaTeX Error: ...
    if (line.startsWith("! ")) {
      const msg = line.slice(2).trim();
      let lineNum = null;
      for (let j = i + 1; j < Math.min(i + 6, lines.length); j += 1) {
        const lm = lines[j].match(/^l\.(\d+)\b/);
        if (lm) {
          lineNum = Number(lm[1]);
          break;
        }
      }
      const key = `bang:${lineNum}:${msg}`;
      if (!seen.has(key) && !/Emergency stop/i.test(msg)) {
        seen.add(key);
        diagnostics.push({ severity: "error", file: fallbackFile, line: lineNum, message: msg });
      }
      continue;
    }

    // Package / LaTeX warnings
    const warn = line.match(/^(?:LaTeX|Package\s+[a-zA-Z0-9_-]+)\s+Warning:\s*(.+)$/);
    if (warn) {
      const msg = warn[1].trim();
      const lm = msg.match(/input line (\d+)/i);
      const lineNum = lm ? Number(lm[1]) : null;
      const key = `warn:${lineNum}:${msg}`;
      if (!seen.has(key) && diagnostics.length < 25) {
        seen.add(key);
        diagnostics.push({ severity: "warning", file: fallbackFile, line: lineNum, message: msg });
      }
    }
  }
  return diagnostics.slice(0, 25);
}
const LISTINGS_TURKISH_COMPAT = String.raw`
% Berk Compile: UTF-8 Turkish character support for listings.
\lstset{literate=
  {ç}{{\c{c}}}1 {Ç}{{\c{C}}}1
  {ğ}{{\u{g}}}1 {Ğ}{{\u{G}}}1
  {ı}{{\i}}1 {İ}{{\.{I}}}1
  {ö}{{\"o}}1 {Ö}{{\"O}}1
  {ş}{{\c{s}}}1 {Ş}{{\c{S}}}1
  {ü}{{\"u}}1 {Ü}{{\"U}}1
}
`;

function isBinaryFile(fileName) {
  const textExtensions = /\.(tex|cls|sty|ist|bib|bst|bbx|cbx|lbx|dbx|txt|md|html|css|js|json|xml|cfg|clo|def|ldf|fd|cwl|tikz|pgf|csv|dat|tsv|yaml|yml|py|sh|latexmkrc|log|aux|toc|out|bbl|blg)$/i;
  if (!fileName.includes(".")) return false;
  return !textExtensions.test(fileName);
}

function getTexBinDir() {
  if (process.env.PDFLATEX_PATH) {
    return path.dirname(process.env.PDFLATEX_PATH);
  }
  return path.join(__dirname, ".runtime", "TinyTeX", "bin", "windows");
}

async function resolveTexTool(name) {
  const binDir = getTexBinDir();
  const candidates = process.platform === "win32"
    ? [path.join(binDir, `${name}.exe`), path.join(binDir, `${name}.bat`), path.join(binDir, `${name}.cmd`), name]
    : [path.join(binDir, name), name];
  for (const candidate of candidates) {
    if (candidate === name) return candidate;
    try {
      await fs.access(candidate);
      return candidate;
    } catch {}
  }
  return name;
}

function texEnv() {
  const binDir = getTexBinDir();
  const sep = process.platform === "win32" ? ";" : ":";
  const currentPath = process.env.PATH || "";
  return {
    ...process.env,
    PATH: currentPath.includes(binDir) ? currentPath : `${binDir}${sep}${currentPath}`,
  };
}

function detectMainFile(files, preferred = null) {
  if (!files || typeof files !== "object") return null;
  const names = Object.keys(files);
  const isDocTex = (name) =>
    /\.tex$/i.test(name) &&
    typeof files[name] === "string" &&
    /\\documentclass\b/.test(files[name]) &&
    /\\begin\s*\{document\}/.test(files[name]);

  if (preferred && isDocTex(preferred)) return preferred;
  if (files["main.tex"] && isDocTex("main.tex")) return "main.tex";

  const rootDocs = names.filter((n) => !n.includes("/") && isDocTex(n));
  if (rootDocs.length) {
    return rootDocs.find((n) => /^(main|document|thesis|paper|cv|resume)\.tex$/i.test(n)) || rootDocs[0];
  }
  const anyDocs = names.filter(isDocTex);
  if (anyDocs.length) return anyDocs[0];
  if (preferred && typeof files[preferred] === "string") return preferred;
  if (typeof files["main.tex"] === "string") return "main.tex";
  return names.find((n) => /\.tex$/i.test(n)) || null;
}

function detectEngine(files, mainFile) {
  const sources = [];
  if (mainFile && typeof files[mainFile] === "string") sources.push(files[mainFile]);
  for (const [name, content] of Object.entries(files)) {
    if (/\.(tex|cls|sty)$/i.test(name) && typeof content === "string") {
      sources.push(content);
    }
  }
  const combined = sources.join("\n");
  if (/\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(luacode|luatexbase|luamplib)\b[^}]*\}/.test(combined) || /\\directlua\b/.test(combined)) {
    return "lualatex";
  }
  if (
    /\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(fontspec|xeCJK|xunicode|xltxtra|polyglossia|unicode-math)\b[^}]*\}/.test(combined) ||
    /\\(setmainfont|setsansfont|setmonofont|newfontfamily)\b/.test(combined)
  ) {
    return "xelatex";
  }
  return "pdflatex";
}


const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(payload));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error(`Request size exceeds the ${Math.round(MAX_BODY_BYTES / (1024 * 1024))} MB limit.`));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });

    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON request."));
      }
    });
    request.on("error", reject);
  });
}

function safeProjectPath(fileName) {
  if (typeof fileName !== "string" || !fileName.trim()) return null;
  const normalized = path.posix.normalize(fileName.replaceAll("\\", "/"));
  if (
    normalized.startsWith("../") ||
    normalized.startsWith("/") ||
    normalized.includes("/../") ||
    normalized === ".."
  ) {
    return null;
  }
  return normalized;
}

function validProjectId(projectId) {
  return typeof projectId === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(projectId);
}

const FA5_TO_FA6_COMPAT = String.raw`
% Berk Compile: fontawesome6 is already loaded by moderncv 2.6+ (FA5 compatibility aliases).
\makeatletter
\@ifundefined{faMapMarker}{\NewDocumentCommand{\faMapMarker}{s}{\faLocationDot}}{}
\@ifundefined{faPhoneAlt}{\NewDocumentCommand{\faPhoneAlt}{s}{\faPhone}}{}
\@ifundefined{faExternalLinkAlt}{\NewDocumentCommand{\faExternalLinkAlt}{s}{\faUpRightFromSquare}}{}
\@ifundefined{faHome}{\NewDocumentCommand{\faHome}{s}{\faHouse}}{}
\@ifundefined{faTimes}{\NewDocumentCommand{\faTimes}{s}{\faXmark}}{}
\@ifundefined{faSearch}{\NewDocumentCommand{\faSearch}{s}{\faMagnifyingGlass}}{}
\@ifundefined{faEdit}{\NewDocumentCommand{\faEdit}{s}{\faPenToSquare}}{}
\@ifundefined{faUniversity}{\NewDocumentCommand{\faUniversity}{s}{\faBuildingColumns}}{}
\@ifundefined{faBirthdayCake}{\NewDocumentCommand{\faBirthdayCake}{s}{\faCakeCandles}}{}
\makeatother
`;

function applyLatexCompatibility(fileName, content, engine = "pdflatex") {
  let updated = content;

  // TeX Live 2026 moderncv (v2.6+) loads fontawesome6 automatically, which
  // clashes with explicit \usepackage{fontawesome5} from older Overleaf CVs.
  if (
    fileName.endsWith(".tex") &&
    /\\documentclass(?:\[[^\]]*\])?\{moderncv\}/.test(updated) &&
    /\\usepackage(?:\[[^\]]*\])?\{fontawesome5\}/.test(updated)
  ) {
    updated = updated.replace(
      /\\usepackage(?:\[[^\]]*\])?\{fontawesome5\}/g,
      FA5_TO_FA6_COMPAT
    );
  }

  const listingsPackagePattern = /\\usepackage(?:\[[^\]]*\])?\{[^}\r\n]*\blistings\b[^}\r\n]*\}[^\r\n]*/;
  if (
    engine === "pdflatex" &&
    fileName.endsWith(".tex") &&
    listingsPackagePattern.test(updated) &&
    !/\\lstset\s*\{[^}]*literate\s*=/.test(updated)
  ) {
    const packageMatch = updated.match(listingsPackagePattern);
    if (packageMatch) {
      const insertionPoint = packageMatch.index + packageMatch[0].length;
      updated = `${updated.slice(0, insertionPoint)}\n${LISTINGS_TURKISH_COMPAT}${updated.slice(insertionPoint)}`;
    }
  }
  return updated;
}

async function readProjects() {
  try {
    const content = await fs.readFile(PROJECTS_FILE, "utf8");
    return JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function writeJsonAtomic(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2), "utf8");
  await fs.rename(tempPath, filePath);
}

async function writeProjects(projects) {
  await writeJsonAtomic(PROJECTS_FILE, projects);
}

async function readUsers() {
  try {
    const content = await fs.readFile(USERS_FILE, "utf8");
    return JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function writeUsers(users) {
  await writeJsonAtomic(USERS_FILE, users);
}

async function loadSessions() {
  try {
    const raw = await fs.readFile(SESSIONS_FILE, "utf8");
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
    for (const [token, user] of Object.entries(parsed)) {
      if (token && user?.id) sessions.set(token, user);
    }
  } catch {}
}

async function persistSessions() {
  try {
    await writeJsonAtomic(SESSIONS_FILE, Object.fromEntries(sessions));
  } catch {}
}

async function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const derivedKey = await scrypt(password, salt, 64);
  return { salt, hash: Buffer.from(derivedKey).toString("hex") };
}

async function passwordMatches(password, user) {
  const candidate = await hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(candidate.hash, "hex"), Buffer.from(user.passwordHash, "hex"));
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt };
}

function requestUser(request) {
  const authorization = request.headers.authorization || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  return sessions.get(token) || null;
}

async function registerUser(request, response) {
  const body = await readJson(request);
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 80) : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (name.length < 2 || !email.includes("@") || password.length < 8) {
    return sendJson(response, 400, { error: "Name, valid email, and a password of at least 8 characters are required." });
  }
  const users = await readUsers();
  if (Object.values(users).some((user) => user.email === email)) {
    return sendJson(response, 409, { error: "This email address is already registered." });
  }
  const credentials = await hashPassword(password);
  const id = crypto.randomUUID();
  const user = {
    id,
    name,
    email,
    salt: credentials.salt,
    passwordHash: credentials.hash,
    createdAt: new Date().toISOString(),
  };
  users[id] = user;
  await writeUsers(users);
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, publicUser(user));
  await persistSessions();
  sendJson(response, 201, { token, user: publicUser(user) });
}

async function loginUser(request, response) {
  const body = await readJson(request);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const users = await readUsers();
  const user = Object.values(users).find((candidate) => candidate.email === email);
  if (!user || !(await passwordMatches(password, user))) {
    return sendJson(response, 401, { error: "Invalid email or password." });
  }
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, publicUser(user));
  await persistSessions();
  sendJson(response, 200, { token, user: publicUser(user) });
}

async function logoutUser(request, response) {
  const authorization = request.headers.authorization || "";
  if (authorization.startsWith("Bearer ")) {
    sessions.delete(authorization.slice(7));
    await persistSessions();
  }
  sendJson(response, 200, { ok: true });
}

function getMe(request, response) {
  const user = requestUser(request);
  if (!user) return sendJson(response, 401, { error: "Session not found." });
  sendJson(response, 200, { user });
}

async function updateMe(request, response) {
  const current = requestUser(request);
  if (!current) return sendJson(response, 401, { error: "Session not found." });
  const body = await readJson(request);
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 80) : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (name.length < 2 || !email.includes("@")) {
    return sendJson(response, 400, { error: "Enter a valid full name and email address." });
  }
  const users = await readUsers();
  const user = users[current.id];
  if (!user) return sendJson(response, 404, { error: "User not found." });
  if (Object.values(users).some((u) => u.id !== user.id && u.email === email)) {
    return sendJson(response, 409, { error: "This email is already used by another account." });
  }
  user.name = name;
  user.email = email;
  await writeUsers(users);
  const updated = publicUser(user);
  for (const [token, sessUser] of sessions.entries()) {
    if (sessUser.id === user.id) sessions.set(token, updated);
  }
  await persistSessions();
  sendJson(response, 200, { user: updated });
}

async function listProjects(request, response) {
  const user = requestUser(request);
  if (!user) return sendJson(response, 401, { error: "Session expired. Please sign in." });
  const projects = await readProjects();
  const summaries = Object.values(projects)
    .filter((project) => !project.ownerId || project.ownerId === user.id)
    .map((project) => ({
      id: project.id,
      name: project.name,
      updatedAt: project.updatedAt,
      fileCount: Object.keys(project.files || {}).length,
    }))
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  sendJson(response, 200, { projects: summaries });
}

async function getProject(request, response, projectId) {
  if (!validProjectId(projectId)) {
    return sendJson(response, 400, { error: "Invalid project ID." });
  }
  const user = requestUser(request);
  if (!user) return sendJson(response, 401, { error: "Session expired. Please sign in." });
  const projects = await readProjects();
  const project = projects[projectId];
  if (!project) {
    return sendJson(response, 404, { error: "Project not found." });
  }
  if (project.ownerId && project.ownerId !== user.id) {
    return sendJson(response, 403, { error: "You do not have access to this project." });
  }
  sendJson(response, 200, project);
}

async function saveProject(request, response, projectId) {
  if (!validProjectId(projectId)) {
    return sendJson(response, 400, { error: "Invalid project ID." });
  }
  const user = requestUser(request);
  if (!user) return sendJson(response, 401, { error: "Session expired. Please sign in." });

  const body = await readJson(request);
  let files = {};

  if (!body?.files || typeof body.files !== "object" || Array.isArray(body.files)) {
    return sendJson(response, 400, { error: "No valid project files provided." });
  }
  for (const [unsafeName, content] of Object.entries(body.files)) {
    const fileName = safeProjectPath(unsafeName);
    if (fileName && typeof content === "string") files[fileName] = content;
  }

  if (!Object.keys(files).length) {
    return sendJson(response, 400, { error: "A project must contain at least one file." });
  }

  const projects = await readProjects();
  if (projects[projectId] && projects[projectId].ownerId && projects[projectId].ownerId !== user.id) {
    return sendJson(response, 403, { error: "You do not have access to this project." });
  }

  const mainFile = detectMainFile(files, safeProjectPath(body.mainFile) || projects[projectId]?.mainFile);
  projects[projectId] = {
    id: projectId,
    name: typeof body.name === "string" ? body.name.slice(0, 120) : "New LaTeX Project",
    mainFile: mainFile || "main.tex",
    files,
    ownerId: projects[projectId]?.ownerId || user.id,
    updatedAt: new Date().toISOString(),
  };
  await writeProjects(projects);
  sendJson(response, 200, projects[projectId]);
}

async function renameProject(request, response, projectId) {
  if (!validProjectId(projectId)) return sendJson(response, 400, { error: "Invalid project ID." });
  const user = requestUser(request);
  if (!user) return sendJson(response, 401, { error: "Session expired. Please sign in." });
  const body = await readJson(request);
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";
  if (!name) return sendJson(response, 400, { error: "Project name cannot be empty." });
  const projects = await readProjects();
  const project = projects[projectId];
  if (!project) return sendJson(response, 404, { error: "Project not found." });
  if (project.ownerId && project.ownerId !== user.id) return sendJson(response, 403, { error: "You do not have access to this project." });
  project.name = name;
  project.updatedAt = new Date().toISOString();
  await writeProjects(projects);
  sendJson(response, 200, project);
}

async function deleteProject(request, response, projectId) {
  if (!validProjectId(projectId)) return sendJson(response, 400, { error: "Invalid project ID." });
  const user = requestUser(request);
  if (!user) return sendJson(response, 401, { error: "Session expired. Please sign in." });
  const projects = await readProjects();
  const project = projects[projectId];
  if (!project) return sendJson(response, 404, { error: "Project not found." });
  if (project.ownerId && project.ownerId !== user.id) {
    return sendJson(response, 403, { error: "You do not have access to this project." });
  }
  delete projects[projectId];
  await writeProjects(projects);
  sendJson(response, 200, { ok: true });
}

function spawnTool(command, args, workingDirectory, timeoutMs = COMPILATION_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const isBatch = process.platform === "win32" && /\.(bat|cmd)$/i.test(command);
    const child = isBatch
      ? spawn("cmd.exe", ["/d", "/s", "/c", command, ...args], {
          cwd: workingDirectory,
          env: texEnv(),
          windowsHide: true,
          shell: false,
        })
      : spawn(command, args, {
          cwd: workingDirectory,
          env: texEnv(),
          windowsHide: true,
          shell: false,
        });
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Process timed out after ${Math.round(timeoutMs / 1000)} seconds.`));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      if (error.code === "ENOENT") {
        reject(new Error(`${command} was not found. Start the app with run.bat to automatically provision TinyTeX.`));
        return;
      }
      reject(new Error(`Could not start ${command}: ${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

function extractMissingLatexAsset(logOutput) {
  // 1) ! LaTeX Error: File `moderncv.cls' not found.
  const fileMatch = logOutput.match(/!\s*LaTeX Error:\s*File [`']([^`'\r\n]+)' not found/i);
  if (fileMatch) return { type: "file", name: fileMatch[1].trim() };

  // 2) ! Package fontenc Error: Encoding file `t1enc.def' not found.
  const encMatch = logOutput.match(/Encoding file [`']([^`'\r\n]+)' not found/i);
  if (encMatch) return { type: "file", name: encMatch[1].trim() };

  // 3) ! Package babel Error: Unknown option 'turkish'.
  const babelMatch = logOutput.match(/Package babel Error:\s*Unknown (?:option|language)\s*[`']([a-zA-Z0-9_-]+)'/i);
  if (babelMatch) return { type: "package", name: `babel-${babelMatch[1].toLowerCase()}` };

  // 4) ! Font ...=ecrm1000 at 10.0pt not loadable: Metric (TFM) file not found.
  const tfmMatch = logOutput.match(/Font [^=\r\n]+=([a-zA-Z0-9_-]+)(?:\s+at\s+[^\r\n]+)?\s+not loadable:\s*Metric \(TFM\) file not found/i);
  if (tfmMatch) return { type: "file", name: `${tfmMatch[1].trim()}.tfm` };

  // 5) ! I can't find file `foo.tex' or `foo.def'
  const cantFind = logOutput.match(/!\s*I can't find file [`']([^`'\r\n]+)'/i);
  if (cantFind && /\.(sty|cls|def|fd|cfg|clo|ldf|tfm|enc|map|bst)$/i.test(cantFind[1].trim())) {
    return { type: "file", name: cantFind[1].trim() };
  }

  // 6) kpathsea / fontspec missing font file
  const fontNotFound = logOutput.match(/The font "([^"\r\n]+)" cannot be found/i);
  if (fontNotFound) return { type: "font", name: fontNotFound[1].trim() };

  return null;
}

async function autoInstallMissingPackage(asset, workingDirectory) {
  return withTlmgrLock(async () => {
    const tlmgr = await resolveTexTool("tlmgr");
    const logs = [];
    let pkgName = null;

    if (asset.type === "package") {
      pkgName = asset.name;
    } else if (asset.type === "file") {
      const search = await spawnTool(tlmgr, ["search", "--global", "--file", `/${asset.name}`], workingDirectory, TLMGR_TIMEOUT_MS);
      logs.push(search.output);
      const matches = [...search.output.matchAll(/^([a-zA-Z0-9._-]+):\s*$/gm)].map((m) => m[1]);
      if (matches.length) {
        const base = asset.name.replace(/\.[^.]+$/, "").toLowerCase();
        pkgName = matches.find((m) => m.toLowerCase() === base) || matches[0];
      }
    } else if (asset.type === "font") {
      const query = asset.name.toLowerCase().replace(/\s+/g, "");
      const search = await spawnTool(tlmgr, ["search", "--global", query], workingDirectory, TLMGR_TIMEOUT_MS);
      logs.push(search.output);
      const match = search.output.match(/^([a-zA-Z0-9._-]+)\s+-\s+/m);
      if (match) pkgName = match[1];
    }

    if (!pkgName) {
      return { installed: false, pkgName: null, log: logs.join("\n") };
    }

    let install = await spawnTool(tlmgr, ["install", pkgName], workingDirectory, TLMGR_TIMEOUT_MS);
    logs.push(install.output);

    if (/tlmgr itself needs to be updated/i.test(install.output)) {
      const selfUpdate = await spawnTool(tlmgr, ["update", "--self"], workingDirectory, TLMGR_TIMEOUT_MS);
      logs.push(selfUpdate.output);
      install = await spawnTool(tlmgr, ["install", pkgName], workingDirectory, TLMGR_TIMEOUT_MS);
      logs.push(install.output);
    }

    const failed = install.code !== 0 || /tlmgr\.pl:\s*Terminating/i.test(install.output);
    return { installed: !failed, pkgName, log: logs.join("\n") };
  });
}

async function runLatexPass(workingDirectory, mainFile, engine = "pdflatex") {
  const tool = await resolveTexTool(engine);
  const runDir = path.join(workingDirectory, path.dirname(mainFile));
  const targetFile = path.basename(mainFile);
  const args = [
    "-interaction=nonstopmode",
    "-halt-on-error",
    "-file-line-error",
    "-no-shell-escape",
    targetFile,
  ];
  return spawnTool(tool, args, runDir, COMPILATION_TIMEOUT_MS);
}

async function runBibliographyIfNeeded(workingDirectory, mainFile) {
  const runDir = path.join(workingDirectory, path.dirname(mainFile));
  const baseName = path.basename(mainFile, path.extname(mainFile));
  const bcfPath = path.join(runDir, `${baseName}.bcf`);
  const auxPath = path.join(runDir, `${baseName}.aux`);

  try {
    await fs.access(bcfPath);
    const biber = await resolveTexTool("biber");
    const res = await spawnTool(biber, [baseName], runDir, COMPILATION_TIMEOUT_MS);
    return { ran: true, tool: "biber", output: `\n===== biber =====\n${res.output}` };
  } catch {}

  try {
    const auxContent = await fs.readFile(auxPath, "utf8");
    if (/\\bibdata\{/.test(auxContent)) {
      const bibtex = await resolveTexTool("bibtex");
      const res = await spawnTool(bibtex, [baseName], runDir, COMPILATION_TIMEOUT_MS);
      return { ran: true, tool: "bibtex", output: `\n===== bibtex =====\n${res.output}` };
    }
  } catch {}

  return { ran: false, tool: null, output: "" };
}

async function runLatex(workingDirectory, mainFile, engine = "pdflatex") {
  const outputs = [];
  const attemptedAssets = new Set();
  const installedPackages = [];

  // Pass 1 with automatic missing TinyTeX package installation (Overleaf compatibility).
  let pass1;
  for (let round = 0; round <= MAX_AUTO_INSTALL_ROUNDS; round += 1) {
    pass1 = await runLatexPass(workingDirectory, mainFile, engine);
    outputs.push(`\n===== ${engine} pass 1${round ? ` (retry ${round})` : ""} =====\n${pass1.output}`);
    if (pass1.code === 0) break;

    const missing = extractMissingLatexAsset(pass1.output);
    const key = missing ? `${missing.type}:${missing.name}` : null;
    if (!missing || attemptedAssets.has(key) || round === MAX_AUTO_INSTALL_ROUNDS) {
      return { code: pass1.code, output: outputs.join(""), engine, installedPackages };
    }
    attemptedAssets.add(key);
    outputs.push(`\n===== TinyTeX auto-install (${missing.name}) =====\n`);
    try {
      const result = await autoInstallMissingPackage(missing, workingDirectory);
      outputs.push(result.log);
      if (!result.installed) {
        return { code: pass1.code, output: outputs.join(""), engine, installedPackages };
      }
      installedPackages.push(result.pkgName);
    } catch (installErr) {
      outputs.push(`Automatic package installation failed: ${installErr.message}\n`);
      return { code: pass1.code, output: outputs.join(""), engine, installedPackages };
    }
  }

  // Run BibTeX or Biber if bibliography references exist.
  const bib = await runBibliographyIfNeeded(workingDirectory, mainFile);
  if (bib.ran) {
    outputs.push(bib.output);
  }

  // Pass 2 (and Pass 3 if bibliography ran) to resolve cross-references, TOC, and citations.
  const remainingPasses = bib.ran ? 2 : 1;
  for (let i = 1; i <= remainingPasses; i += 1) {
    const passNum = i + 1;
    const result = await runLatexPass(workingDirectory, mainFile, engine);
    outputs.push(`\n===== ${engine} pass ${passNum}/${remainingPasses + 1} =====\n${result.output}`);
    if (result.code !== 0) {
      return { code: result.code, output: outputs.join(""), engine, installedPackages };
    }
  }

  return { code: 0, output: outputs.join(""), engine, installedPackages };
}

async function compileProject(request, response) {
  const user = requestUser(request);
  if (!user) return sendJson(response, 401, { error: "Session expired. Please sign in." });
  let temporaryDirectory;
  try {
    const body = await readJson(request);
    const files = body?.files;
    const requestedMain = safeProjectPath(body?.mainFile || "");
    const mainFile = detectMainFile(files, requestedMain);

    if (!files || typeof files !== "object" || Array.isArray(files) || !mainFile) {
      return sendJson(response, 400, { error: "No valid LaTeX project or main .tex file found." });
    }
    if (typeof files[mainFile] !== "string") {
      return sendJson(response, 400, { error: `${mainFile} was not found in the project.` });
    }
    const mainSource = files[mainFile].trimStart();
    if (
      mainSource.startsWith("This is pdfTeX") ||
      mainSource.startsWith("This is LuaHBTeX") ||
      mainSource.startsWith("This is XeTeX")
    ) {
      return sendJson(response, 422, {
        error: `${mainFile} contains a compiler log instead of LaTeX source.`,
        log: "A build log was pasted into the main .tex file. A LaTeX document must begin with \\documentclass{...} and contain \\begin{document}.",
      });
    }
    if (!/\\begin\s*\{document\}/.test(files[mainFile])) {
      return sendJson(response, 422, {
        error: `\\begin{document} was not found in ${mainFile}.`,
        log: "The main LaTeX document should start with \\documentclass{...} and place its body between \\begin{document} and \\end{document}.",
      });
    }

    const requestedEngine = typeof body?.engine === "string" ? body.engine.toLowerCase() : "auto";
    let engine = ["pdflatex", "xelatex", "lualatex"].includes(requestedEngine)
      ? requestedEngine
      : detectEngine(files, mainFile);
    temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "texora-"));
    for (const [unsafeName, content] of Object.entries(files)) {
      const fileName = safeProjectPath(unsafeName);
      if (!fileName || typeof content !== "string") continue;
      const target = path.join(temporaryDirectory, ...fileName.split("/"));
      await fs.mkdir(path.dirname(target), { recursive: true });
      const isBinary = isBinaryFile(fileName);
      if (isBinary) {
        await fs.writeFile(target, Buffer.from(content, "base64"));
      } else {
        const text = applyLatexCompatibility(fileName, content, engine);
        await fs.writeFile(target, text, "utf8");
      }
    }

    let result = await runLatex(temporaryDirectory, mainFile, engine);
    // Automatic XeLaTeX fallback if auto-selected pdflatex hits a XeTeX/LuaTeX-only package.
    if (
      result.code !== 0 &&
      requestedEngine === "auto" &&
      engine === "pdflatex" &&
      /requires XeTeX|Fatal Package fontspec Error|cannot be run with pdfTeX/i.test(result.output)
    ) {
      engine = "xelatex";
      result = await runLatex(temporaryDirectory, mainFile, engine);
    }

    const pdfName = `${path.basename(mainFile, path.extname(mainFile))}.pdf`;
    const pdfPath = path.join(temporaryDirectory, path.dirname(mainFile), pdfName);
    const diagnostics = parseLatexDiagnostics(result.output, mainFile);

    if (result.code !== 0) {
      try {
        await fs.mkdir(DATA_DIR, { recursive: true });
        await fs.writeFile(path.join(DATA_DIR, "compile-debug-error.log"), result.output, "utf8");
      } catch {}
      return sendJson(response, 422, {
        error: `LaTeX compilation (${engine}) failed.`,
        engine,
        mainFile,
        diagnostics,
        log: result.output.slice(-16_000),
      });
    }

    const pdf = await fs.readFile(pdfPath);
    response.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": pdf.length,
      "Cache-Control": "no-store",
      "X-Compile-Engine": engine,
      "X-Main-File": encodeURIComponent(mainFile),
      "X-Installed-Packages": (result.installedPackages || []).join(","),
      "X-Diagnostics": Buffer.from(JSON.stringify(diagnostics)).toString("base64"),
      "X-Compile-Log": Buffer.from(result.output.slice(-2000)).toString("base64"),
    });
    response.end(pdf);
  } catch (error) {
    sendJson(response, 500, { error: error.message || "An error occurred during compilation." });
  } finally {
    if (temporaryDirectory) {
      await fs.rm(temporaryDirectory, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function serveStatic(request, response) {
  const urlPath = decodeURIComponent(new URL(request.url, `http://${request.headers.host}`).pathname);
  const routeFiles = { "/": "index.html", "/dashboard": "dashboard.html", "/editor": "editor.html" };
  const requested = routeFiles[urlPath] || urlPath.slice(1);
  const safePath = path.normalize(requested).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = path.resolve(PUBLIC_DIR, safePath);
  const publicRoot = path.resolve(PUBLIC_DIR);

  if (filePath !== publicRoot && !filePath.startsWith(publicRoot + path.sep)) {
    return sendJson(response, 403, { error: "Access to this file is forbidden." });
  }

  try {
    const content = await fs.readFile(filePath);
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    response.end(content);
  } catch {
    sendJson(response, 404, { error: "Page not found." });
  }
}

const server = http.createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url, `http://${request.headers.host}`);
    const projectMatch = requestUrl.pathname.match(/^\/api\/projects\/([^/]+)$/);

    if (request.method === "POST" && requestUrl.pathname === "/api/auth/register") {
      await registerUser(request, response);
      return;
    }
    if (request.method === "POST" && requestUrl.pathname === "/api/auth/login") {
      await loginUser(request, response);
      return;
    }
    if (request.method === "POST" && requestUrl.pathname === "/api/auth/logout") {
      await logoutUser(request, response);
      return;
    }
    if (request.method === "GET" && requestUrl.pathname === "/api/auth/me") {
      getMe(request, response);
      return;
    }
    if (request.method === "PATCH" && requestUrl.pathname === "/api/auth/me") {
      await updateMe(request, response);
      return;
    }
    if (request.method === "GET" && requestUrl.pathname === "/api/projects") {
      await listProjects(request, response);
      return;
    }
    if (request.method === "POST" && requestUrl.pathname === "/api/compile") {
      await compileProject(request, response);
      return;
    }
    if (projectMatch && request.method === "GET") {
      await getProject(request, response, projectMatch[1]);
      return;
    }
    if (projectMatch && request.method === "PUT") {
      await saveProject(request, response, projectMatch[1]);
      return;
    }
    if (projectMatch && request.method === "PATCH") {
      await renameProject(request, response, projectMatch[1]);
      return;
    }
    if (projectMatch && request.method === "DELETE") {
      await deleteProject(request, response, projectMatch[1]);
      return;
    }
    if (request.method === "GET" && SERVE_STATIC) {
      await serveStatic(request, response);
      return;
    }
    sendJson(response, 405, { error: "Method not allowed." });
  } catch (error) {
    sendJson(response, 500, { error: error.message || "Internal server error." });
  }
});

loadSessions().then(() => {
  server.listen(PORT, () => {
    console.log(`Berk Compile is running at http://localhost:${PORT}`);
  });
});

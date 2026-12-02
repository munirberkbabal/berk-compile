# Berk Compile — Local-First Overleaf-Grade LaTeX Studio

**Berk Compile** is a self-contained, local-first web LaTeX studio built from scratch with zero backend npm dependencies. Drop in any **Overleaf `.zip` export**, edit multi-file projects with figures and bibliographies, auto-install missing TeX Live packages on demand, and preview crisp PDFs directly in your browser — while keeping 100% of your files, accounts, and work private on your own machine.

> **A Note from the Creator:** A tremendous amount of thought, engineering effort, and iterative refinement went into designing and building **Berk Compile** — from zero-dependency Node.js compilation orchestration and automatic `tlmgr` package resolution to responsive layouts, clickable diagnostics, and seamless Overleaf compatibility. I am sharing it openly with the community in the hope that it empowers researchers, students, and engineers everywhere.

---

## Key Features

- **Direct Overleaf `.zip` Import & Export:**
  - Upload any Overleaf project `.zip` straight from the dashboard — nested wrapper folders and build artifacts are cleaned automatically, subfolders and images are preserved, and the true root `.tex` file (even if named `cv.tex`, `thesis.tex`, or `paper.tex`) is detected automatically.
  - Export your entire multi-file project back to an Overleaf-compatible `.zip` anytime.
- **Automatic Missing Package Installation (`tlmgr`):**
  - Powered by TinyTeX: whenever a document requires a package not yet installed (such as `moderncv`, `fontawesome6`, `babel-turkish`, `tcolorbox`, etc.), the compiler automatically queries `tlmgr`, self-updates if needed, installs the package safely under a concurrency lock, and retries compilation.
- **Multi-Engine & Bibliography Pipeline:**
  - Supports **pdfLaTeX**, **XeLaTeX**, and **LuaLaTeX** with automatic engine detection (`fontspec` / `xeCJK` / `luacode`) and automatic XeLaTeX fallback.
  - Automatically runs **BibTeX** or **Biber** between compilation passes when references are present.
  - Built-in compatibility shims for TeX Live 2026 (`moderncv v2.6+` FontAwesome 5 → 6 aliases) and UTF-8 Turkish characters inside `listings`.
- **Overleaf-Grade Editor Experience:**
  - Main `.tex` document switcher and compiler engine selector right in the sidebar.
  - **Clickable Build Diagnostics:** Errors and warnings are parsed with file and line numbers — click any diagnostic card to open the file and jump directly to that line.
  - Upload images/assets directly into any project, preview images in both dark and light themes, and use quick LaTeX snippet buttons & keyboard shortcuts (`Ctrl+Enter`, `Ctrl+S`, `Alt+S`, `?`).
  - Crisp `FitH` PDF preview with glassmorphic live compilation overlay, elapsed timer, and non-blocking browser history.
- **Unified Light & Dark Theme:** Consistent theme state across Home, Dashboard, and Editor with smooth cross-page view transitions and full responsive layout support.
- **Local-First Security & Persistence:**
  - Salted `scrypt` password hashing with timing-safe verification.
  - Atomic JSON writes (`temp + rename`) in `data/` so projects, users, and sessions survive restarts safely.
  - Strict `-no-shell-escape` sandboxing, isolated temporary build directories, path-traversal protection, and `X-Content-Type-Options: nosniff` headers.

---

## Architecture

| Layer | Technology |
| --- | --- |
| **Server & Compiler Orchestrator** | Pure Node.js (`node:http`, `node:child_process`, `node:crypto`, `node:fs/promises`) — zero backend npm dependencies |
| **LaTeX Toolchain** | Auto-provisioned TinyTeX (`pdflatex`, `xelatex`, `lualatex`, `bibtex`, `biber`, `tlmgr`) |
| **Frontend** | Vanilla HTML / CSS / JavaScript + client-side `JSZip` |
| **Storage** | Local atomic JSON files in `data/` (strictly git-ignored) |

---

## Getting Started

### One-Click Launch (Windows)

Double-click `run.bat`:
1. If Node.js is not installed, `ensure-node.ps1` downloads a local Node.js LTS runtime into `.runtime/node/`.
2. If `pdflatex` is not installed, `ensure-tinytex.ps1` downloads a local TinyTeX distribution into `.runtime/TinyTeX/`.
3. The server starts at `http://localhost:4173` and opens automatically in your browser.

### Manual Launch (Windows / macOS / Linux)

Requires **Node.js 18+** and a TeX distribution (**TinyTeX**, **TeX Live**, or **MiKTeX**) on your `PATH`:

```bash
npm start
```

Then open `http://localhost:4173`, create a local account, and start writing or upload an Overleaf `.zip`.

---

## Privacy Note

All user accounts, hashed passwords, sessions, and LaTeX projects are stored strictly in the local `data/` directory on your machine. Both `data/` and `.runtime/` are excluded in `.gitignore` so personal files are never published.

---

## Support the Project

Building and polishing **Berk Compile** to Overleaf quality took significant time and dedication. If this project saves you time or helps your academic/professional work and you would like to support its continued development or make a donation, **please feel free to reach out via the LinkedIn link on my GitHub profile** ([@munirberkbabal](https://github.com/munirberkbabal)).

Starring the repository or sharing it with fellow researchers is also greatly appreciated!

---

## License

Licensed under the [MIT License](LICENSE).

**Crafted by Münir Berk BABAL**

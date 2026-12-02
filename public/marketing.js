const authBackdrop = document.querySelector("#authBackdrop");
const authModal = document.querySelector(".auth-modal");
const authForm = document.querySelector("#authForm");
const authError = document.querySelector("#authError");
let authMode = "login";
let activeSession = null;

function setAuthMode(mode) {
  authMode = mode;
  authModal.classList.toggle("register-mode", mode === "register");
  document.querySelectorAll("[data-auth-tab]").forEach((button) => button.classList.toggle("active", button.dataset.authTab === mode));
  document.querySelector("#authEyebrow").textContent = mode === "login" ? "Welcome back" : "Your new workspace";
  document.querySelector("#authTitle").textContent = mode === "login" ? "Sign in to Berk Compile" : "Create a Berk Compile account";
  document.querySelector("#authDescription").textContent = mode === "login" ? "Continue working on your LaTeX projects." : "Start writing and compiling locally in seconds.";
  document.querySelector("#authSubmit").innerHTML = `${mode === "login" ? "Sign in" : "Create account"} <span>→</span>`;
  document.querySelector("#authPassword").autocomplete = mode === "login" ? "current-password" : "new-password";
  authError.textContent = "";
}

function openAuth(mode) {
  setAuthMode(mode);
  authBackdrop.classList.add("visible");
  setTimeout(() => document.querySelector(mode === "register" ? "#authName" : "#authEmail").focus(), 50);
}

function closeAuth() {
  authBackdrop.classList.remove("visible");
}

document.querySelectorAll("[data-auth]").forEach((button) => button.addEventListener("click", () => {
  if (activeSession?.token) {
    location.href = "/dashboard";
    return;
  }
  openAuth(button.dataset.auth);
}));
document.querySelectorAll("[data-auth-tab]").forEach((button) => button.addEventListener("click", () => setAuthMode(button.dataset.authTab)));
document.querySelector("#authClose").addEventListener("click", closeAuth);
authBackdrop.addEventListener("click", (event) => { if (event.target === authBackdrop) closeAuth(); });
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeAuth();
    document.querySelector("#userPopover").classList.remove("visible");
  }
});

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  authError.textContent = "";
  const submit = document.querySelector("#authSubmit");
  submit.disabled = true;
  submit.textContent = "Please wait…";
  const payload = {
    name: document.querySelector("#authName").value.trim(),
    email: document.querySelector("#authEmail").value.trim(),
    password: document.querySelector("#authPassword").value,
  };
  try {
    const response = await fetch(`/api/auth/${authMode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    localStorage.setItem("texora-session", JSON.stringify(result));
    const nextUrl = new URLSearchParams(location.search).get("next");
    const safeNext = nextUrl && nextUrl.startsWith("/") && !nextUrl.startsWith("//") ? nextUrl : "/dashboard";
    location.href = safeNext;
  } catch (error) {
    authError.textContent = error.message || "Request could not be completed.";
    submit.innerHTML = `${authMode === "login" ? "Sign in" : "Create account"} <span>→</span>`;
  } finally {
    submit.disabled = false;
  }
});

function initials(name) {
  return name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

function showUserNavigation(user) {
  document.querySelector("#guestActions").style.display = "none";
  document.querySelector("#userNavigation").classList.add("visible");
  document.querySelector("#headerAvatar").textContent = initials(user.name);
  document.querySelector("#headerUserName").textContent = user.name;
  document.querySelector("#popoverUserName").textContent = user.name;
  document.querySelector("#popoverUserEmail").textContent = user.email;
}

function showGuestNavigation() {
  document.querySelector("#guestActions").style.display = "flex";
  document.querySelector("#userNavigation").classList.remove("visible");
}

async function restoreSession() {
  try {
    activeSession = JSON.parse(localStorage.getItem("texora-session"));
    if (!activeSession?.token) return showGuestNavigation();
    const response = await fetch("/api/auth/me", { headers: { Authorization: `Bearer ${activeSession.token}` } });
    if (!response.ok) throw new Error();
    const result = await response.json();
    activeSession.user = result.user;
    localStorage.setItem("texora-session", JSON.stringify(activeSession));
    showUserNavigation(result.user);
  } catch {
    localStorage.removeItem("texora-session");
    activeSession = null;
    showGuestNavigation();
  }
}

document.querySelector("#userMenuButton").addEventListener("click", (event) => {
  event.stopPropagation();
  document.querySelector("#userPopover").classList.toggle("visible");
});
document.addEventListener("click", () => document.querySelector("#userPopover").classList.remove("visible"));
document.querySelector("#homeLogoutButton").addEventListener("click", async () => {
  if (activeSession?.token) {
    await fetch("/api/auth/logout", { method: "POST", headers: { Authorization: `Bearer ${activeSession.token}` } }).catch(() => {});
  }
  localStorage.removeItem("texora-session");
  activeSession = null;
  showGuestNavigation();
});

function applySavedTheme() {
  const isLight = localStorage.getItem("texora-theme") === "light";
  document.documentElement.classList.toggle("light-theme", isLight);
  document.body.classList.toggle("light-theme", isLight);
}

document.querySelector("#homeThemeToggle")?.addEventListener("click", () => {
  const isLight = !document.body.classList.contains("light-theme");
  localStorage.setItem("texora-theme", isLight ? "light" : "dark");
  applySavedTheme();
});

applySavedTheme();

restoreSession().then(() => {
  const params = new URLSearchParams(location.search);
  const requestedAuth = params.get("auth");
  if (!activeSession?.token && (requestedAuth === "login" || requestedAuth === "register")) {
    openAuth(requestedAuth);
  }
});

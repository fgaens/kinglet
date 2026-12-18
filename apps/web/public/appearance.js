(function () {
  var root = document.documentElement;
  var saved = null;
  try {
    saved = JSON.parse(localStorage.getItem("kinglet.appearance") || "null");
  } catch {
    saved = null;
  }
  var mode = saved && saved.mode;
  var dark =
    mode === "dark" ||
    (mode !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.classList.toggle("dark", dark);
  var vars = saved && (dark ? saved.dark : saved.light);
  if (vars && typeof vars === "object") {
    for (var name in vars) {
      if (name.indexOf("--") === 0) root.style.setProperty(name, String(vars[name]));
    }
  }
})();

// S5 prototypes: the URL hash picks the theme (#dark, #light) so one file shows both.
// No inline script or style anywhere (the app's CSP). Example: c.html#dark
(function () {
  function apply() {
    var h = (location.hash || "").replace("#", "").split(",");
    var root = document.documentElement;
    if (h.indexOf("dark") >= 0) root.setAttribute("data-theme", "dark");
    else if (h.indexOf("light") >= 0) root.setAttribute("data-theme", "light");
    else root.removeAttribute("data-theme");
  }
  apply();
  window.addEventListener("hashchange", apply);
  // Toggle buttons that only change aria-pressed, so the prototypes feel alive to the touch.
  document.addEventListener("click", function (e) {
    var b = e.target.closest("button[aria-pressed]");
    if (!b) return;
    var group = b.closest(".seg");
    if (group) group.querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
    else b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
  });
})();

// Before first paint (blocking; no 'unsafe-inline'): stamps attributes only. Same keys, defaults and phase
// cuts as src/theme.js (test/theme-setting.test.mjs): data-theme, data-transparency, data-style, data-phase.
(function () {
  var root = document.documentElement;
  var theme = "auto", transparency = "off", large = false, look = "sky";
  try {
    var t = localStorage.getItem("haimunia-demo:theme");
    if (t === "light" || t === "dark" || t === "auto") theme = t;
    if (localStorage.getItem("haimunia-demo:transparency") === "on") transparency = "on";
    large = localStorage.getItem("haimunia-demo:textScale") === "large";
    var s = localStorage.getItem("haimunia-demo:style");
    if (s === "poster" || s === "calm") look = s;
  } catch (e) {}
  if (theme !== "auto") root.setAttribute("data-theme", theme);
  root.setAttribute("data-transparency", transparency);
  root.setAttribute("data-style", look);
  var h = new Date().getHours();
  root.setAttribute("data-phase", h >= 5 && h < 11 ? "morning" : h >= 11 && h < 16 ? "noon" : h >= 16 && h < 19 ? "evening" : "night");
  if (large) root.setAttribute("data-text-scale", "large");
  // BL-127: the desktop layout from 1024px; app.js keeps it in step on resize.
  try { if (window.matchMedia && window.matchMedia("(min-width: 1024px)").matches) root.setAttribute("data-layout", "desktop"); } catch (e) {}
  // BL-30: no app database is a first run (welcome paints first); a link with a query or hash is left
  // to app.js (finishBootFirstRun); data-boot="done" stops a late answer.
  try {
    if (!location.search && !location.hash && window.indexedDB && indexedDB.databases) {
      indexedDB.databases().then(function (list) {
        var fresh = !list.some(function (d) { return d && d.name === "haimunia-demo-db"; });
        if (fresh && root.getAttribute("data-boot") !== "done") root.setAttribute("data-first-run", "");
      }, function () {});
    }
  } catch (e) {}
  // After the first paint (precached in sw.js): WP-C's large title, BL-144's install head and VoiceOver.
  addEventListener("load", function () { ["large-title", "install-head", "voiceover"].forEach(function (n) { var s = document.createElement("script"); s.src = "./src/" + n + ".js"; document.head.appendChild(s); }); });
})();

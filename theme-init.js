// Runs before first paint (loaded early in <head>, blocking) so there is no
// flash of the wrong theme. Kept as its own tiny file rather than an inline
// <script> because the CSP's script-src 'self' has no 'unsafe-inline'.
//
// It only stamps attributes; every color is a token in tokens.css. Same keys and
// defaults as src/theme.js, which owns the logic once the app is running
// (test/theme-setting.test.mjs keeps them equal):
//   data-theme         light | dark; left off to follow the system ("auto", the default
//                      since BL-90: one brand, S4 since BL-100, in both themes).
//   data-transparency  on | off                              (default off)
// There is no palette any more (retired in BL-90).
(function () {
  var root = document.documentElement;
  var theme = "auto", transparency = "off", large = false;
  try {
    var t = localStorage.getItem("haimunia-demo:theme");
    if (t === "light" || t === "dark" || t === "auto") theme = t;
    if (localStorage.getItem("haimunia-demo:transparency") === "on") transparency = "on";
    large = localStorage.getItem("haimunia-demo:textScale") === "large";
  } catch (e) {}
  if (theme !== "auto") root.setAttribute("data-theme", theme);
  root.setAttribute("data-transparency", transparency);
  if (large) root.setAttribute("data-text-scale", "large");
  // BL-127: the desktop layout (side rail, two columns), from 1024px. app.js keeps it in step on resize.
  try { if (window.matchMedia && window.matchMedia("(min-width: 1024px)").matches) root.setAttribute("data-layout", "desktop"); } catch (e) {}
})();

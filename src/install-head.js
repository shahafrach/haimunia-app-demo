// @ts-check
// BL-144: what Safari reads when a member taps Add to Home Screen, written into <head> after the first paint
// (loaded by theme-init.js), so the first load carries none of it.
//  - the launch images (icons/splash, scripts/render-splash.mjs): one per iPhone size and orientation, for the
//    style on screen, light and dark by prefers-color-scheme (or only the theme the member picked). Each link
//    has a media query, so the phone downloads one image, and only when the app is added.
//  - the touch icons at every size iOS asks for (index.html keeps the 180 px one for a first load without JS).
// Safari keeps the launch images and the icon it saw when the app was added; a member who changes style later
// sees the new style's image after adding the app again. Inside the installed app there is nothing to do.
(function () {
  const root = document.documentElement;
  const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || /** @type {any} */ (navigator).standalone === true;
  if (standalone || document.querySelector("link[data-install-head]")) return;
  // [width, height, pixel ratio] in pt, portrait: the same list as scripts/render-splash.mjs (a test holds them equal).
  const SIZES = [[440, 956, 3], [430, 932, 3], [428, 926, 3], [420, 912, 3], [414, 896, 3], [414, 896, 2], [414, 736, 3], [402, 874, 3], [393, 852, 3], [390, 844, 3], [375, 812, 3], [375, 667, 2]];
  const STYLES = ["sky", "poster", "calm"];

  /** @param {Record<string, string>} attrs @param {string} kind */
  function link(attrs, kind) {
    const el = document.createElement("link");
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    el.setAttribute("data-install-head", kind);
    document.head.appendChild(el);
  }
  function write() {
    document.head.querySelectorAll('link[data-install-head="splash"]').forEach((el) => el.remove());
    const attr = root.getAttribute("data-style") || "";
    const look = STYLES.indexOf(attr) >= 0 ? attr : "sky";
    const picked = root.getAttribute("data-theme");
    const themes = picked === "light" || picked === "dark" ? [picked] : ["light", "dark"];
    for (const [w, h, r] of SIZES) for (const land of [false, true]) for (const theme of themes) {
      const scheme = themes.length > 1 ? ` and (prefers-color-scheme: ${theme})` : "";
      const px = land ? `${h * r}x${w * r}` : `${w * r}x${h * r}`;
      link({
        rel: "apple-touch-startup-image",
        href: `./icons/splash/${look}-${theme}-${px}.png`,
        media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: ${land ? "landscape" : "portrait"})${scheme}`,
      }, "splash");
    }
  }
  for (const s of [120, 152, 167, 180]) link({ rel: "apple-touch-icon", sizes: `${s}x${s}`, href: `./icons/apple-touch-icon-${s}.png` }, "icon");
  write();
  // A style or theme picked in Me > תצוגה rewrites the launch images, so the app added next opens in it.
  new MutationObserver(write).observe(root, { attributes: true, attributeFilter: ["data-style", "data-theme"] });
})();

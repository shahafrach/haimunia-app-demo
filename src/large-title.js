// @ts-check
// WP-C (I-09): the iOS large title. Each screen's large title (the h1 of its head) scrolls with the page; once it
// has gone under the status bar, the nav bar shows it small and centred. This file only writes the text into the
// bar (aria-hidden: the h1 stays the one heading) and, where the engine has no scroll-driven animations, sets
// html[data-nav-small] on scroll. Where it has them, app-styles.css fades the bar on the title's view timeline.
// Loaded after the first paint by theme-init.js; nothing on the first screen depends on it.
(function () {
  if (document.querySelector(".navbar")) return;
  const root = document.documentElement;
  const bar = document.createElement("div");
  bar.className = "navbar";
  bar.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  bar.appendChild(label);
  document.body.appendChild(bar);

  const HEAD = "#content > .scene-page > :is(.home-intro, .journal-head, .scene-page__intro) h1";
  /** @type {Element | null} */
  let title = null;
  const scrollDriven = typeof CSS !== "undefined" && CSS.supports && CSS.supports("animation-timeline: view()");

  function sync() {
    title = document.querySelector(HEAD);
    const text = title ? (title.textContent || "").replace(/\s+/g, " ").trim() : "";
    if (label.textContent !== text) label.textContent = text;
    if (!scrollDriven) place();
  }
  // The fallback: small once the title's foot is above the nav bar's foot.
  function place() {
    const small = !!title && title.getBoundingClientRect().bottom <= bar.getBoundingClientRect().bottom;
    if (small !== root.hasAttribute("data-nav-small")) root.toggleAttribute("data-nav-small", small);
  }
  let queued = false;
  const later = (/** @type {() => void} */ fn) => () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(); });
  };
  const content = document.getElementById("content");
  if (content) new MutationObserver(later(sync)).observe(content, { childList: true, subtree: true, characterData: true });
  if (!scrollDriven) addEventListener("scroll", later(place), { passive: true });
  sync();
})();

// @ts-check
// WP-C (I-09): the iOS large title. Each screen's large title (the h1 of its head) scrolls with the page; as it
// goes under the nav bar, the bar shows it small and centred. This file writes the text into the bar (aria-hidden:
// the h1 stays the one heading) and sets the bar's opacity from one passive, rAF-throttled scroll listener.
// Wave 5.8: no CSS scroll-driven timeline (WebKit at 200% text left the bar at 0). The opacity follows the title,
// measured on every pass, and is 1 once the title's foot is behind the bar, whatever the text size or header height. A title that takes no space shows the bar. BL-130: reads only, never
// pins or nudges layout. Loaded after the first paint by theme-init.js.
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

  function sync() {
    title = document.querySelector(HEAD);
    const text = title ? (title.textContent || "").replace(/\s+/g, " ").trim() : "";
    if (label.textContent !== text) label.textContent = text;
    place();
  }
  function place() {
    let o = 0;
    if (title && label.textContent) {
      // 0 while the title's top is below the bar's top (at rest), 1 once its foot is above the bar's foot.
      const t = title.getBoundingClientRect(), b = bar.getBoundingClientRect();
      const span = Math.max(8, t.height - b.height);
      o = t.height < 1 || t.bottom <= b.bottom ? 1 : Math.min(1, Math.max(0, (b.top - t.top) / span));
    }
    o = Math.round(o * 100) / 100;
    if (bar.style.opacity !== String(o)) { bar.style.opacity = String(o); bar.style.visibility = o > 0 ? "visible" : "hidden"; }
    if ((o >= 1) !== root.hasAttribute("data-nav-small")) root.toggleAttribute("data-nav-small", o >= 1);
  }
  let queued = false;
  const later = (/** @type {() => void} */ fn) => () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(); });
  };
  const content = document.getElementById("content");
  if (content) new MutationObserver(later(sync)).observe(content, { childList: true, subtree: true, characterData: true });
  // Text size, style and layout change the header's height: measure again.
  new MutationObserver(later(sync)).observe(root, { attributes: true, attributeFilter: ["data-text-scale", "data-style", "data-layout", "style"] });
  addEventListener("scroll", later(place), { passive: true });
  addEventListener("resize", later(sync), { passive: true });
  if (typeof ResizeObserver === "function") new ResizeObserver(later(place)).observe(bar);
  sync();
})();

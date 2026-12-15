// BL-129 (replaces BL-126): installed, the bottom stack is fixed to bottom:0 on a document that scrolls, the model
// of the Home app (src/lib/viewportPin.ts there). The only measure left is the keyboard-stuck offset: when the
// visual viewport and the layout viewport disagree, :root[data-vv] moves the chrome by the difference. The measure
// and pin logic of app.js (visibleViewportEdges, pinVisibleViewport, syncVisibleViewport) is lifted out of the real
// file and run against a mocked window: innerHeight and visualViewport as iOS reports them in each case.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const index = fs.readFileSync(path.join(root, "index.html"), "utf8") + "\n" + fs.readFileSync(path.join(root, "app.css"), "utf8"); // BL-25: the app CSS is app.css
const start = app.indexOf("const VV_SLACK");
const end = app.indexOf("if (isStandalone()) {\n  syncVisibleViewport();");
assert.ok(start > -1 && end > start, "the BL-129 block is in app.js");
const block = app.slice(start, end);

function fakeRoot() {
  const props = new Map(), attrs = new Map();
  return {
    props, attrs,
    style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) },
    hasAttribute: (k) => attrs.has(k), setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k),
  };
}
function harness({ innerHeight, vv, standalone = true, focused = false }) {
  const rootEl = fakeRoot();
  const win = { innerHeight, visualViewport: vv };
  const calls = { reset: 0, frames: [], timers: [] };
  const focus = { on: focused };
  const make = new Function("window", "document", "isStandalone", "keyboardLikelyOpen", "resetLayoutViewport", "requestAnimationFrame", "setTimeout", "clearTimeout",
    block + "\nreturn { visibleViewportEdges, pinVisibleViewport, syncVisibleViewport, queueVisibleViewport };");
  const api = make(win, { documentElement: rootEl }, () => standalone, () => focus.on, () => { calls.reset++; }, (fn) => calls.frames.push(fn), (fn) => { calls.timers.push(fn); return calls.timers.length; }, () => {});
  return { api, rootEl, win, calls, focus };
}

test("web view and screen agree (852): no pin, the stack stays at bottom:0", () => {
  const { api, rootEl, calls } = harness({ innerHeight: 852, vv: { height: 852, offsetTop: 0, scale: 1 } });
  api.syncVisibleViewport();
  assert.equal(rootEl.attrs.has("data-vv"), false);
  assert.equal(rootEl.props.size, 0);
  assert.equal(calls.reset, 0);
});

test("the owner's iPhone with a 793 layout viewport and a 793 visual viewport: nothing to move (BL-126 pinned here)", () => {
  // BL-126 set --vv-bottom to 793 and drew the bar there, above a 59 pt band. Layout and visual agree, so BL-129
  // leaves the bar on bottom:0; the band itself is gone because the document is no longer locked (index.html).
  const { api, rootEl } = harness({ innerHeight: 793, vv: { height: 793, offsetTop: 0, scale: 1 } });
  api.syncVisibleViewport();
  assert.equal(rootEl.attrs.has("data-vv"), false);
});

test("keyboard-stuck offset: the chrome moves by what the visual viewport says, after one nudge", () => {
  const { api, rootEl, calls } = harness({ innerHeight: 852, vv: { height: 852, offsetTop: 310, scale: 1 } });
  api.syncVisibleViewport();
  assert.equal(rootEl.props.get("--vv-top"), "310px");
  assert.equal(rootEl.props.get("--vv-bottom"), "310px");
  assert.ok(rootEl.attrs.has("data-vv"));
  assert.equal(calls.reset, 1);
  api.syncVisibleViewport();
  assert.equal(calls.reset, 1, "the same stuck offset is not nudged twice");
});

test("layout viewport left taller than the visible area: the stack moves up to the visible bottom", () => {
  const { api, rootEl } = harness({ innerHeight: 852, vv: { height: 792, offsetTop: 0, scale: 1 } });
  api.syncVisibleViewport();
  assert.equal(rootEl.props.get("--vv-bottom"), "-60px");
});

test("pinch zoom, a focused field or a browser tab: no pin", () => {
  let h = harness({ innerHeight: 852, vv: { height: 400, offsetTop: 200, scale: 2 } });
  h.api.syncVisibleViewport();
  assert.equal(h.rootEl.props.size, 0, "zoom");
  h = harness({ innerHeight: 852, vv: { height: 500, offsetTop: 0, scale: 1 }, focused: true });
  h.api.syncVisibleViewport();
  assert.equal(h.rootEl.props.size, 0, "keyboard up: the stack stays behind it");
  h = harness({ innerHeight: 852, vv: { height: 852, offsetTop: 300, scale: 1 }, standalone: false });
  h.api.syncVisibleViewport();
  assert.equal(h.rootEl.attrs.has("data-vv"), false, "browser tab");
});

test("the pin clears once iOS lines up again, and leaves no trace", () => {
  const vv = { height: 852, offsetTop: 310, scale: 1 };
  const { api, rootEl } = harness({ innerHeight: 852, vv });
  api.syncVisibleViewport();
  assert.ok(rootEl.attrs.has("data-vv"));
  vv.offsetTop = 0;
  api.syncVisibleViewport();
  assert.equal(rootEl.props.size, 0);
  assert.equal(rootEl.attrs.has("data-vv"), false);
});

test("a burst of events: one frame, and a settle timer restarted by each", () => {
  const h = harness({ innerHeight: 852, vv: { height: 852, offsetTop: 0, scale: 1 } });
  h.api.queueVisibleViewport();
  h.api.queueVisibleViewport();
  assert.equal(h.calls.frames.length, 1);
  assert.equal(h.calls.timers.length, 2);
});

test("no visualViewport (older engines): nothing measured", () => {
  const { api } = harness({ innerHeight: 793 });
  assert.equal(api.visibleViewportEdges(793, undefined), null);
});

test("app.js listens where iOS changes the visible area, and the CSS reads the pin with translate only", () => {
  const wiring = app.slice(end, app.indexOf("// The last open sheet closing", end));
  for (const ev of ['vvEl.addEventListener("resize"', 'vvEl.addEventListener("scroll"', '"resize", queueVisibleViewport', '"orientationchange"', '"pageshow"', '"visibilitychange"', '"focusout"'])
    assert.ok(wiring.includes(ev), ev);
  assert.match(index, /:root\[data-vv\] :is\(#bottomNavWrap, \[data-dock\], \.modal-overlay\)\{ translate:0 var\(--vv-bottom, 0px\); \}/);
  assert.match(index, /:root\[data-vv\] body::before\{ translate:0 var\(--vv-top, 0px\); \}/);
  assert.doesNotMatch(index, /--vv-lift|:root\[data-vv\] #appShell/);
});

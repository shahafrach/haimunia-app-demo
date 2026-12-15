// BL-126: installed on an iPhone, the bottom stack sits at the bottom of what is visible. The measure and pin
// logic of app.js (visibleViewportEdges, pinVisibleViewport, syncVisibleViewport) is lifted out of the real file
// and run against a mocked window: innerHeight and visualViewport as iOS reports them in each case.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
const start = app.indexOf("const VV_SLACK");
const end = app.indexOf("if (isStandalone()) {\n  syncVisibleViewport();");
assert.ok(start > -1 && end > start, "the BL-126 block is in app.js");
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

test("full-height web view: the stack's bottom is the screen's bottom (852)", () => {
  const { api, rootEl } = harness({ innerHeight: 852, vv: { height: 852, offsetTop: 0, scale: 1 } });
  api.syncVisibleViewport();
  assert.equal(rootEl.props.get("--vv-bottom"), "852px");
  assert.equal(rootEl.props.get("--vv-top"), "0px");
  assert.equal(rootEl.props.get("--vv-lift"), "0px");
  assert.ok(rootEl.attrs.has("data-vv"));
});

test("the owner's iPhone: web view 59 pt short of the screen, the stack ends at 793, not 852 (100lvh)", () => {
  const { api, rootEl, calls } = harness({ innerHeight: 793, vv: { height: 793, offsetTop: 0, scale: 1 } });
  api.syncVisibleViewport();
  assert.equal(rootEl.props.get("--vv-bottom"), "793px");
  assert.equal(calls.reset, 0, "nothing to nudge: the document is not shifted");
});

test("keyboard-stuck offset: the stack follows the visual viewport, and the document is nudged once", () => {
  const { api, rootEl, calls } = harness({ innerHeight: 852, vv: { height: 852, offsetTop: 310, scale: 1 } });
  api.syncVisibleViewport();
  assert.equal(rootEl.props.get("--vv-top"), "310px");
  assert.equal(rootEl.props.get("--vv-bottom"), "1162px");
  assert.equal(rootEl.props.get("--vv-lift"), "-310px");
  assert.equal(calls.reset, 1);
  assert.equal(calls.frames.length, 1, "measured again next frame");
  api.syncVisibleViewport();
  assert.equal(calls.reset, 1, "the same stuck offset is not nudged twice");
});

test("layout viewport left short but the screen whole (BL-01's case): the stack goes down to the visible bottom", () => {
  const { api, rootEl } = harness({ innerHeight: 752, vv: { height: 812, offsetTop: 0, scale: 1 } });
  api.syncVisibleViewport();
  assert.equal(rootEl.props.get("--vv-bottom"), "812px");
  assert.equal(rootEl.props.get("--vv-lift"), "-60px");
});

test("pinch zoom, a focused field or a browser tab: nothing is measured from it", () => {
  let h = harness({ innerHeight: 852, vv: { height: 400, offsetTop: 200, scale: 2 } });
  h.api.syncVisibleViewport();
  assert.equal(h.rootEl.props.size, 0, "zoom");
  h = harness({ innerHeight: 852, vv: { height: 500, offsetTop: 0, scale: 1 }, focused: true });
  h.api.syncVisibleViewport();
  assert.equal(h.rootEl.props.size, 0, "a field focused before any measure: the stack stays where it was");
  h = harness({ innerHeight: 852, vv: { height: 852, offsetTop: 0, scale: 1 }, standalone: false });
  h.api.syncVisibleViewport();
  assert.equal(h.rootEl.attrs.has("data-vv"), false, "browser tab");
});

test("keyboard: a focused field with the visible area 336 px shorter keeps the last pin; focus with no keyboard does not", () => {
  const vv = { height: 852, offsetTop: 0, scale: 1 };
  const h = harness({ innerHeight: 852, vv });
  h.api.syncVisibleViewport();
  h.focus.on = true; vv.height = 516;
  h.api.syncVisibleViewport();
  assert.equal(h.rootEl.props.get("--vv-bottom"), "852px", "keyboard up: unchanged");
  vv.height = 793;
  h.api.syncVisibleViewport();
  assert.equal(h.rootEl.props.get("--vv-bottom"), "793px", "a field focused by script in the short web view: the bar still moves");
});

test("a resize is measured in the next frame and again once settled: a stale first frame does not stick", () => {
  const vv = { height: 744, offsetTop: 0, scale: 1 };
  const h = harness({ innerHeight: 744, vv });
  h.api.syncVisibleViewport();
  h.win.innerHeight = 844;
  h.api.queueVisibleViewport();
  h.api.queueVisibleViewport();
  assert.equal(h.calls.frames.length, 1, "one frame per burst");
  assert.equal(h.calls.timers.length, 2, "the settle timer restarts with each event");
  h.calls.frames[0]();
  assert.equal(h.rootEl.props.get("--vv-bottom"), "744px", "WebKit's first frame still has the old visual viewport");
  vv.height = 844;
  h.calls.timers[1]();
  assert.equal(h.rootEl.props.get("--vv-bottom"), "844px", "the settled measure corrects it");
});

test("no visualViewport (older engines): innerHeight is the visible bottom", () => {
  const { api } = harness({ innerHeight: 793 });
  assert.deepEqual(api.visibleViewportEdges(793, undefined), { top: 0, bottom: 793, lift: 0 });
});

test("unpin leaves no trace", () => {
  const { api, rootEl } = harness({ innerHeight: 793, vv: { height: 793, offsetTop: 0 } });
  api.syncVisibleViewport();
  api.pinVisibleViewport(rootEl, null);
  assert.equal(rootEl.props.size, 0);
  assert.equal(rootEl.attrs.has("data-vv"), false);
});

test("app.js listens where iOS changes the visible area, and the CSS reads the pin", () => {
  const wiring = app.slice(end, app.indexOf("// The last open sheet closing", end));
  for (const ev of ['vvEl.addEventListener("resize"', 'vvEl.addEventListener("scroll"', '"resize", queueVisibleViewport', '"orientationchange"', '"pageshow"', '"visibilitychange"', '"focusout"'])
    assert.ok(wiring.includes(ev), ev);
  assert.match(index, /:root\[data-vv\] #bottomNavWrap\{ top:0; bottom:auto; transform:translateY\(calc\(var\(--vv-bottom, 100lvh\) - 100%\)\); \}/);
  assert.match(index, /:root\[data-vv\] #appShell\{/);
  assert.match(index, /:root\[data-vv\] \[data-dock\]\{[^}]*--vv-lift/);
});

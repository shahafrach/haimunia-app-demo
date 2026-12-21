// Renders the BOX-LOG PNG icons from assets/app-icon.svg (the S4 mark on cobalt, BL-100) and the
// monochrome icon from icons/app-icon-mono.svg (BL-144).
//
// Not part of the app and not a dependency: it borrows the Playwright +
// Chromium that is already installed on a dev machine or CI image (the root
// node_modules, else scripts/browser-check's; nothing is added to package.json).
//   node scripts/render-icons.mjs
//
// The artwork fills the full square, so the same render serves "any" and
// "maskable": the tile sits inside the 80% safe circle (radius 40%),
// so any OS mask crops only the cobalt background. The apple-touch-icons are opaque,
// one per size iOS asks for (BL-144: 180 iPhone, 167 iPad Pro, 152 iPad, 120 Spotlight and
// older iPhones), each drawn at its own size so none is scaled on the phone.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
let chromium;
for (const base of ["package.json", "scripts/browser-check/package.json"]) {
  try { ({ chromium } = createRequire(new URL(base, root))("playwright")); break; } catch (e) { /* the next */ }
}
const svg = readFileSync(new URL("assets/app-icon.svg", root), "utf8");
const mono = readFileSync(new URL("icons/app-icon-mono.svg", root), "utf8");
const OUT = [
  ["icon-192.png", 192], ["icon-512.png", 512],
  ["icon-192-maskable.png", 192], ["icon-512-maskable.png", 512],
  ["apple-touch-icon.png", 180],
  ...[120, 152, 167, 180].map((s) => [`icons/apple-touch-icon-${s}.png`, s]),
  ...[48, 72, 96, 128, 144, 256, 384, 1024].map((s) => [`icons/icon-${s}.png`, s]),
  ["icons/icon-mono-96.png", 96, mono], ["icons/icon-mono-512.png", 512, mono],
];

mkdirSync(new URL("icons/", root), { recursive: true });
// CHROME_PATH points at a system Chrome where the Playwright browser download is blocked.
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  for (const [file, size, art = svg] of OUT) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${art}`);
    writeFileSync(new URL(file, root), await page.screenshot({ type: "png", omitBackground: art === mono }));
    await page.close();
    console.log("wrote", file);
  }
} finally { await browser.close(); }

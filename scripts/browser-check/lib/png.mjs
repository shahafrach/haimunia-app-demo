// A small PNG reader for screenshots (8-bit RGB or RGBA, non-interlaced: what Playwright writes), so a
// check can look at pixels without a dependency. BL-116: the header avatar and the switches are
// checked by what is painted, in Chromium here and in WebKit in the lab.
import { inflateSync } from "node:zlib";

/** { width, height, px(x, y) -> [r, g, b, a] } */
export function readPng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let pos = 8, width = 0, height = 0, depth = 0, type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; if (data[12]) throw new Error("interlaced PNG"); }
    else if (kind === "IDAT") idat.push(data);
    else if (kind === "IEND") break;
    pos += 12 + len;
  }
  if (depth !== 8 || (type !== 2 && type !== 6)) throw new Error(`PNG depth ${depth} type ${type} not supported`);
  const bpp = type === 6 ? 4 : 3, stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i], a = i >= bpp ? out[dst + i - bpp] : 0, b = y ? out[dst - stride + i] : 0, c = y && i >= bpp ? out[dst - stride + i - bpp] : 0;
      let v = x;
      if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      out[dst + i] = v & 255;
    }
  }
  return { width, height, px: (x, y) => { const o = y * stride + x * bpp; return [out[o], out[o + 1], out[o + 2], bpp === 4 ? out[o + 3] : 255]; } };
}

/** How many distinct colours (16 levels a channel) the image holds: 1 or 2 means a blank shape. */
export function colourCount(img) {
  const seen = new Set();
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const [r, g, b] = img.px(x, y); seen.add((r >> 4) * 256 + (g >> 4) * 16 + (b >> 4)); }
  return seen.size;
}

/** The header avatar paints something inside its circle: its inner half holds more than a flat fill. */
export async function avatarPainted(page) {
  const el = await page.$("#meAvatarBtn:not([hidden])");
  if (!el) return null;
  const box = await el.boundingBox();
  if (!box || box.width < 8) return { ok: false, why: "no box" };
  // Only an avatar a person can see is judged: one scrolled off the screen, or under a sheet or a
  // full-screen step (first run, the update banner's overlay), is not "blank", it is not there.
  const seen = await el.evaluate((b) => {
    const r = b.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return false;
    const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1), y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
    const top = document.elementFromPoint(x, y);
    return !!top && (top === b || b.contains(top));
  });
  if (!seen) return null;
  const clip = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.25, width: box.width * 0.5, height: box.height * 0.5 };
  const img = readPng(await page.screenshot({ clip, animations: "disabled" }));
  const n = colourCount(img);
  return { ok: n >= 6, colours: n };
}

// BL-40: what makes a BOX-LOG run OPEN or SKIP. Pure (no Playwright, no axe), so test/lab-boxlog.test.mjs can feed it.
import fs from "node:fs";
import path from "node:path";
import { OPEN_CONSOLE, OPEN_ROWS } from "../open-rows.mjs";

/** The open rows that own every failure of a run, or null if any failure is not owned by one. */
export function openRowsOf(r, openRows = OPEN_ROWS, openConsole = OPEN_CONSOLE) {
  if (r.steps.some((s) => !s.ok && !s.skipped) || r.forbidden.length || r.unexpectedProbes.length) return null;
  const rows = new Set();
  for (const line of r.console) {
    // An entry may carry a third element, a check on the whole run (BL-64): the line is owned only if it holds.
    const hit = openConsole.find(([re, , when]) => re.test(line) && (typeof when !== "function" || when(r)));
    if (!hit) return null;
    rows.add(hit[1]);
  }
  for (const s of r.screens.filter((x) => !x.ok)) {
    if (s.error) return null;
    const kinds = [];
    if ((s.axe || []).length) kinds.push("axe");
    if ((s.small || []).length) kinds.push("small");
    if (s.sideways) kinds.push("sideways");
    if (s.tabbarBad) kinds.push("tabbar");
    if (s.avatarBad) kinds.push("avatar");
    for (const k of kinds) { if (!openRows[k]) return null; rows.add(openRows[k]); }
  }
  return rows.size ? [...rows].sort() : null;
}

/** BL-11 (Face ID sign-in) has merged when BOX-LOG's client code asks for a passkey. */
export function passkeyShipped(dir) {
  let files = ["app.js", "cloud.js"];
  try { files = files.concat(fs.readdirSync(path.join(dir, "src/community")).map((f) => "src/community/" + f)); } catch (e) { /* no src/community */ }
  return files.some((f) => { try { return /signInWithPasskey|credentials\.get\(/.test(fs.readFileSync(path.join(dir, f), "utf8")); } catch (e) { return false; } });
}

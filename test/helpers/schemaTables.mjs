// Replays supabase/migrations far enough to know which public tables exist
// today and which of their columns name a member. Used by the self-export
// test (BL-134) so a new member table cannot be left out of the export.
//
// A column "names a member" when it is a uuid that references auth.users or
// public.profiles, or carries one of the member column names below (some
// tables, circle_targets for one, reach the member through a composite key).
import fs from "node:fs";
import path from "node:path";

export const MEMBER_COLUMN_NAMES = new Set([
  "user_id", "author_id", "actor_id", "created_by", "reporter_id", "blocker_id", "blocked_id",
  "tagged_by", "tagged_user_id", "redeemed_by", "revoked_by", "handled_by",
]);

function splitTopLevel(body) {
  const parts = [];
  let depth = 0, cur = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

function memberColumn(def) {
  const m = def.match(/^\s*"?(\w+)"?\s+uuid\b([\s\S]*)$/i);
  if (!m) return null;
  if (/references\s+(auth\.users|public\.profiles)\b/i.test(m[2]) || MEMBER_COLUMN_NAMES.has(m[1])) return m[1];
  return null;
}

export function currentPublicTables(dir = new URL("../../supabase/migrations/", import.meta.url)) {
  const root = dir instanceof URL ? dir : new URL(`file://${path.resolve(dir)}/`);
  const files = fs.readdirSync(root).filter((f) => f.endsWith(".sql")).sort();
  const tables = new Map();
  for (const f of files) {
    const sql = fs.readFileSync(new URL(f, root), "utf8").replace(/--[^\n]*/g, "");
    // Statement-level only: "alter publication ... drop table" is not a drop.
    const re = /(?:^|;)\s*(?:create\s+table\s+(if\s+not\s+exists\s+)?(public\.)?"?(\w+)"?\s*\(|drop\s+table\s+(?:if\s+exists\s+)?([\w\s.,"]+?)\s*(?:cascade|restrict)?\s*;|alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?"?(\w+)"?\s+([\s\S]*?);)/gi;
    let m;
    while ((m = re.exec(sql))) {
      if (m[3]) {
        let i = m.index + m[0].length, depth = 1;
        while (depth && i < sql.length) { if (sql[i] === "(") depth++; else if (sql[i] === ")") depth--; i++; }
        re.lastIndex = i;
        const qualified = !!m[2] || !/\./.test(m[0].slice(0, m[0].indexOf(m[3])));
        if (!qualified) continue;
        if (m[1] && tables.has(m[3])) continue;
        const cols = new Set();
        for (const def of splitTopLevel(sql.slice(m.index + m[0].length, i - 1))) { const c = memberColumn(def); if (c) cols.add(c); }
        tables.set(m[3], cols);
      } else if (m[4]) {
        for (const t of m[4].split(",")) tables.delete(t.trim().replace(/^public\./, "").replace(/"/g, ""));
        re.lastIndex = m.index + m[0].length - 1;
      } else if (m[5]) {
        re.lastIndex = m.index + m[0].length - 1;
        const rename = m[6].match(/^rename\s+to\s+"?(\w+)"?\s*$/i);
        if (rename) { if (tables.has(m[5])) { tables.set(rename[1], tables.get(m[5])); tables.delete(m[5]); } continue; }
        const cols = tables.get(m[5]);
        if (!cols) continue;
        for (const c of m[6].matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?("?\w+"?\s+uuid\b[^,;]*)/gi)) { const n = memberColumn(c[1]); if (n) cols.add(n); }
        for (const c of m[6].matchAll(/drop\s+column\s+(?:if\s+exists\s+)?"?(\w+)"?/gi)) cols.delete(c[1]);
      }
    }
  }
  return tables;
}

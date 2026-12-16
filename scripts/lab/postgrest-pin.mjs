// BL-64 (BL-136): the first anonymous read on the lab's and e2e's local stack was refused once with PGRST303
// ("JWT issued at future"). The containers share the runner's one clock, so there is no clock to sync: the
// refusal is PostgREST's own iat check, a bug of older releases, fixed in PostgREST 14.18
// (supabase.com/kb/troubleshooting/postgrest-error-pgrst303-jwt-issued-at-future-dc3630).
//
// So the stack runs a fixed PostgREST: this script asks the registry the Supabase CLI pulls from for the tags
// it has, takes PINNED (the tag the lab ran green with, BL-136) or, if the registry dropped it, the newest at or
// above 14.18, and writes it to <workdir>/supabase/.temp/rest-version, the file
// the CLI reads to choose the PostgREST image (`supabase link` writes the same file). If the registry has no
// such tag, or does not answer, nothing is written, the stack keeps the CLI's own PostgREST, and the lab's
// BL-64 entry in open-rows.mjs still names the one PGRST303 it tolerates. The app is never changed for this.
//
//   node scripts/lab/postgrest-pin.mjs <workdir>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MIN_POSTGREST = [14, 18, 0];
export const PINNED = "v16.8";
const REGISTRY = "https://public.ecr.aws";
const REPO = "supabase/postgrest";

/** "v14.18" / "v14.18.1" / "14.18.0" to [14, 18, 0] / [14, 18, 1]; null for anything else (rc, sha, latest). */
export function parseTag(tag) {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(tag).trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
}
export function cmp(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
/** PINNED when the registry has it, else the newest plain release tag at or above min, else null. */
export function pickTag(tags, min = MIN_POSTGREST, pinned = PINNED) {
  if (pinned && (tags || []).includes(pinned)) return pinned;
  let best = null, bestV = null;
  for (const t of tags || []) {
    const v = parseTag(t);
    if (!v || cmp(v, min) < 0) continue;
    if (!bestV || cmp(v, bestV) > 0) { best = t; bestV = v; }
  }
  return best;
}

async function listTags() {
  const tok = await fetch(`${REGISTRY}/token/?scope=repository:${REPO}:pull`).then((r) => r.json());
  const tags = [];
  let url = `${REGISTRY}/v2/${REPO}/tags/list?n=1000`;
  for (let page = 0; url && page < 20; page++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${tok.token}` } });
    if (!r.ok) throw new Error(`tags/list answered ${r.status}`);
    tags.push(...((await r.json()).tags || []));
    const link = r.headers.get("link");
    const next = link && /<([^>]+)>/.exec(link);
    url = next ? new URL(next[1], REGISTRY).href : null;
  }
  return tags;
}

async function main() {
  const workdir = process.argv[2] || ".";
  let tags = [];
  try { tags = await listTags(); } catch (e) { console.log(`postgrest-pin: the registry did not list tags (${e.message}); keeping the CLI's PostgREST`); return; }
  const tag = pickTag(tags);
  const v14 = tags.filter((t) => /^v?14\./.test(t)).sort((a, b) => cmp(parseTag(a) || [0, 0, 0], parseTag(b) || [0, 0, 0])).slice(-6);
  if (!tag) { console.log(`postgrest-pin: no PostgREST ${MIN_POSTGREST.join(".")}+ in ${REGISTRY}/${REPO} (newest 14.x: ${v14.join(" ") || "none"}); keeping the CLI's PostgREST`); return; }
  const dir = join(workdir, "supabase", ".temp");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "rest-version"), tag.startsWith("v") ? tag : "v" + tag);
  console.log(`postgrest-pin: PostgREST ${tag} for the local stack (rest-version)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) await main();

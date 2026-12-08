// BL-12a (202612080001): the short join code on couple and friends invites. The behaviour is pinned in pgTAP
// (supabase/tests/0167_bl12a_circle_invite_code_test.sql, CI); this pins the migration's shape, and that
// join_circle (last defined in 202611190001) still finds any row by its code, so the limits apply to all codes.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";

const dir = new URL("../supabase/migrations/", import.meta.url);
const sql = fs.readFileSync(new URL("202612080001_bl12a_circle_invite_code.sql", dir), "utf8");

test("the code is the club's: same generator, stored only as the Vault-keyed HMAC", () => {
  assert.match(sql, /v_code := public\.join_code_generate\(\);/);
  assert.match(sql, /v_code_hmac := public\.join_code_hmac\(v_code\);/);
  assert.match(sql, /insert into public\.circle_invites \(club_id, token_hash, code_hash, created_by, expires_at, max_uses\)\n\s*values \(p_club_id, encode\(extensions\.digest\(v_token, 'sha256'\), 'hex'\), v_code_hmac, v_uid,\n\s*now\(\) \+ interval '7 days', v_max\);/,
    "one row: the token's sha256, the code's HMAC, 7 days and the same max uses");
  assert.doesNotMatch(sql, /digest\(v_code/, "never a plain sha256 of the code");
  assert.match(sql, /return jsonb_build_object\('token', v_token, 'code', v_code\);/);
});

test("grants: authenticated only; create_circle_invite keeps its contract as a wrapper", () => {
  assert.match(sql, /revoke all on function public\.create_circle_invite_with_code\(uuid, integer\) from public, anon;\ngrant execute on function public\.create_circle_invite_with_code\(uuid, integer\) to authenticated;/);
  assert.doesNotMatch(sql, /\bgrant [^;]* to [^;]*\b(anon|public)\b/i);
  const wrapper = sql.match(/create or replace function public\.create_circle_invite\(p_club_id uuid, p_max_uses integer default null\)\nreturns text[\s\S]*?end \$\$;/);
  assert.ok(wrapper, "create_circle_invite(uuid, integer) still returns text");
  assert.match(wrapper[0], /return public\.create_circle_invite_with_code\(p_club_id, p_max_uses\) ->> 'token';/);
  assert.equal((sql.match(/insert into public\.circle_invites/g) || []).length, 1, "one invite body");
  assert.equal((sql.match(/>= 20 then\n\s*raise exception 'invite_limit'/g) || []).length, 1, "one daily cap");
});

test("join_circle is not redefined here, and its latest body matches a code on any circle's row, behind the three limits", () => {
  assert.doesNotMatch(sql, /function public\.join_circle/);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const last = files.filter((f) => /create or replace function public\.join_circle\(/.test(fs.readFileSync(new URL(f, dir), "utf8"))).pop();
  assert.equal(last, "202611190001_q45_review_followups.sql");
  const body = fs.readFileSync(new URL(last, dir), "utf8").match(/create or replace function public\.join_circle\(p_token text\)[\s\S]*?\nend \$\$;/)[0];
  assert.match(body, /check_rate_limit\('join_circle', 10, 60\)/, "per account");
  assert.match(body, /transfer_rate_ok\(public\.request_ip_hash\(\), 'join_code', 20, 60\)/, "per address");
  assert.match(body, /a\.attempt_count >= 3000/, "global ceiling");
  assert.match(body, /i\.code_hash in \(v_code_hmac, v_code_sha\)/);
  assert.doesNotMatch(body, /type\s*=\s*'club'/, "no circle-type filter on the code path");
});

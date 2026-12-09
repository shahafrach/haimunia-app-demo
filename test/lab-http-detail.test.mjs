// BL-62 step 1: the lab's "backend answered" line for a 4xx says which bearer went out and what the server said,
// and never carries the token itself (scripts/lab/lib/http-detail.mjs).
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { describeBearer, httpLine } from "../scripts/lab/lib/http-detail.mjs";

const NOW = Date.parse("2026-12-09T06:00:00Z");
const KEY = "sb_publishable_labFixtureKey123";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims) => `${b64({ alg: "ES256", typ: "JWT" })}.${b64(claims)}.c2lnbmF0dXJl`;

test("a user JWT: role, anonymous, exp minus now; the token never appears", () => {
  const token = jwt({ sub: "u1", role: "authenticated", is_anonymous: true, exp: NOW / 1000 - 12 });
  const line = httpLine({ status: 401, method: "GET", path: "/rest/v1/invite_redemptions", authorization: "Bearer " + token, publishableKey: KEY,
    body: '{"code":"PGRST301","details":null,"hint":null,"message":"JWT expired"}', nowMs: NOW });
  assert.equal(line, '401 GET /rest/v1/invite_redemptions | bearer=jwt role=authenticated anonymous exp-now=-12s | body: {"code":"PGRST301","details":null,"hint":null,"message":"JWT expired"}');
  assert.ok(!line.includes(token) && !line.includes(token.split(".")[1]), "no part of the token");
  assert.match(describeBearer("Bearer " + jwt({ role: "authenticated", exp: NOW / 1000 + 500 }), KEY, NOW), /exp-now=\+500s$/);
});

test("the publishable key, another API key, no bearer, and a bearer that is not a JWT", () => {
  assert.equal(describeBearer("Bearer " + KEY, KEY, NOW), "bearer=publishable-key");
  assert.equal(describeBearer("Bearer sb_publishable_somethingElse", KEY, NOW), "bearer=other-api-key");
  assert.equal(describeBearer(undefined, KEY, NOW), "bearer=none");
  assert.equal(describeBearer("Bearer abc.def", KEY, NOW), "bearer=not-a-jwt");
  assert.equal(describeBearer("Bearer a.!!!.c", KEY, NOW), "bearer=not-a-jwt");
});

test("the body is cut at 300 characters and flattened; 5xx and 2xx keep the short line", () => {
  const line = httpLine({ status: 400, method: "POST", path: "/rest/v1/x", authorization: "Bearer " + KEY, publishableKey: KEY, body: "a\n".repeat(400), nowMs: NOW });
  assert.equal(line.split(" | body: ")[1].length, 300);
  assert.equal(httpLine({ status: 503, method: "GET", path: "/rest/v1/x", body: "down" }), "503 GET /rest/v1/x");
  assert.equal(httpLine({ status: 404, method: "GET", path: "/rest/v1/x", publishableKey: KEY, body: "" , nowMs: NOW }), "404 GET /rest/v1/x | bearer=none | body: (empty)");
});

test("device.mjs records every 4xx through httpLine, with the request's Authorization and the stack's publishable key", () => {
  const src = fs.readFileSync(new URL("../scripts/lab/lib/device.mjs", import.meta.url), "utf8");
  assert.match(src, /import \{ httpLine \} from "\.\/http-detail\.mjs";/);
  assert.match(src, /log\.http\.push\(httpLine\(\{ status: resp\.status\(\), method: req\.method\(\), path: u\.pathname, authorization: req\.headers\(\)\["authorization"\],\s*publishableKey: ANON_KEY/);
  assert.match(src, /body: respBody \}\);/, "the body is read once and still handed to the page");
});

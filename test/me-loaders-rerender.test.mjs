// BL-128 (BL-136): opening Me starts four loaders (recovery code, two-step sign-in, push, reminders). Each used to
// rebuild the whole screen on its own answer, even when nothing changed, so a control found on Me could be
// replaced before it was tapped. Arrived data now redraws once per frame, and only when it changed what Me shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (f) => readFileSync(new URL(`../src/community/${f}`, import.meta.url), "utf8");
const body = (s, name) => {
  const at = s.indexOf(`async function ${name}(`);
  assert.ok(at >= 0, name);
  const end = s.indexOf("\n  }\n", at);
  return s.slice(at, end);
};

for (const [file, fn, same] of [
  ["recovery.js", "loadRecoveryStatus", /if \(r\.has === !!data\) return;/],
  ["mfa.js", "loadMfaStatus", /if \(m\.has === \(data\.nextLevel === "aal2"\)\) return;/],
  ["notifications.js", "loadNotifPushStatus", /if \(JSON\.stringify\(state\.notif\.pushSub\) !== was\) scheduleRerender\(\);/],
  ["reminders.js", "loadReminderPrefs", null],
]) {
  test(`${fn} redraws Me once per frame${same ? ", and only on a change" : ""}`, () => {
    const b = body(src(file), fn);
    assert.match(b, /scheduleRerender\(\)/);
    assert.doesNotMatch(b, /[^e]rerender\(\)/, "no synchronous full rebuild for arrived data");
    if (same) assert.match(b, same);
  });
}

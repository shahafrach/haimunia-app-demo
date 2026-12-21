// BL-134 (audit A-03). Every table the schema holds is tied to the line of
// privacy.html that discloses it, or marked as holding no member data with
// the reason. The tables come from replaying supabase/migrations, so a new
// table fails here until the privacy page says what it stores.
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { currentPublicTables } from "./helpers/schemaTables.mjs";

const page = fs.readFileSync(new URL("../privacy.html", import.meta.url), "utf8").replace(/\s+/g, " ");

// table -> a phrase privacy.html must contain
const DISCLOSED = {
  account_activity: "מועד הפעילות האחרונה בחשבון",
  account_deletion_requests: "מחיקת חשבון:",
  analytics_events: "אירועי שימוש:",
  benchmark_results: "אתגר החודש:",
  blocks: "חסימות ופניות",
  bug_reports: "פנייה נמחקת אחרי 12 חודשים",
  circle_invites: "קישורי ההזמנה שיצרתם",
  circle_members: "באילו מעגלים אתם חברים, התפקיד שלכם",
  circle_targets: "יעד שבועי",
  clubs: "במעגל שבבעלותכם נשמרות גם ההגדרות",
  invite_attempts: "ניסיונות ההצטרפות אחרי 30 יום",
  invite_redemptions: "ובאיזו הזמנה הצטרפתם",
  invites: "קישורי ההזמנה שיצרתם",
  member_achievements: "המדליות שקיבלתם",
  member_targets: "והפסקה",
  notification_batches: "התראות:",
  notification_preferences: "התראות:",
  notifications: "התראות:",
  post_training_partners: "\"התאמנו יחד\":",
  private_records: "הגיבוי הפרטי:",
  profiles: "שם תצוגה ואימוג'י",
  push_subscriptions: "כתובת ההרשמה של הדפדפן שלכם",
  rate_limits: "מונה ניסיונות לכל פעולה בחשבון",
  reactions: "פיסט באמפ, אש ומחיאות כפיים",
  recovery_attempts: "ניסיונות השחזור נמחקים אחרי יום",
  recovery_codes: "קוד שחזור:",
  reminder_prefs: "תזכורות:",
  request_idempotency: "מזהה חד-פעמי",
  reset_requests: "בקשת איפוס של קוד שאבד",
  workout_posts: "אימונים ושיאים אישיים (PR) שבחרתם לשתף",
};
// table -> why it holds nothing about a BOX-LOG member
const NOT_MEMBER_DATA = {
  achievement_definitions: "the medal catalogue, the same for everyone",
  app_feedback: "the club app's anonymous feedback box: no user, device or IP column",
  client_error_reports: "the club app's anonymous error reports: no user, device or IP column",
  client_report_key: "the HMAC key for the two anonymous channels",
  club_announcements: "club circles only (the club app); BOX-LOG circles have none",
  club_staff_actions: "club circles only (the club app): the staff audit",
  edge_function_invocations: "request ids for Edge Function replay protection",
  invite_codes: "hashed founder codes, not tied to a member until redeemed (invite_redemptions)",
  job_health_state: "scheduled job health",
  live_check_members: "the daily live check's own test members (BL-142), flagged by the service role; never a real member",
  live_check_rate: "one call counter for the live-check Edge Function, no member column",
  training_log_usage: "the club app's anonymous usage counts",
  transfer_attempts: "the club app's device transfer limits and the anonymous pools (hashed IP)",
  transfer_blobs: "the club app's encrypted device transfer, deleted after 24 hours",
};

test("every table is disclosed on the privacy page or marked as holding no member data", () => {
  const tables = [...currentPublicTables().keys()].sort();
  const missing = tables.filter((t) => !(t in DISCLOSED) && !(t in NOT_MEMBER_DATA));
  assert.deepStrictEqual(missing, [], "say on privacy.html what these store, then add them here");
  const stale = [...Object.keys(DISCLOSED), ...Object.keys(NOT_MEMBER_DATA)].filter((t) => !tables.includes(t));
  assert.deepStrictEqual(stale, [], "these tables are gone");
  for (const t of Object.keys(DISCLOSED)) assert.ok(!(t in NOT_MEMBER_DATA), `${t} is in both lists`);
});

test("each disclosed table's line is on the privacy page", () => {
  for (const [table, phrase] of Object.entries(DISCLOSED)) assert.ok(page.includes(phrase), `${table}: privacy.html lacks "${phrase}"`);
});

test("the page is dated 2026-12-20 and names passkeys, the recovery code hash and the data region", () => {
  assert.match(page, /עודכן לאחרונה: 20 בדצמבר 2026/);
  for (const phrase of ["Face ID", "HMAC", "eu-central-1", "כל מי שנרשם יכול לפתוח מעגל"]) assert.ok(page.includes(phrase), phrase);
});

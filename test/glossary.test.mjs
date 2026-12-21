// The UI glossary (BL-106): one name per concept, short and plain, no guilt.
// It reads every Hebrew string the app can put on screen (string literals in
// app.js, cloud.js and src/**/*.js, and the text of index.html), with code
// comments removed, and fails on a retired name or a guilt phrase.
//
// One name per concept:
//   circle  -> מעגל   (never מועדון or קהילה; the gym-era words)
//   medal   -> מדליה  (never עיטור)
//   workout -> אימון  (never סשן)
//   feed    -> מעגל   ("מה קורה במעגל"; never פיד)
// No guilt: a missed day or week gets no message, and nothing is "in danger".
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

const root = new URL("..", import.meta.url).pathname;

function walk(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith(".js") ? [path.join(dir, e.name)] : []);
}

// Comments out, strings in. Not a parser: block comments, then whole-line and
// trailing "// " comments, then every quoted run that holds a Hebrew letter.
function hebrewStrings(file) {
  let src = fs.readFileSync(path.join(root, file), "utf8");
  if (file.endsWith(".html")) {
    src = src.replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "");
    return src.replace(/<[^>]+>/g, "\n").split("\n").map((s) => s.trim()).filter((s) => /[֐-׿]/.test(s));
  }
  src = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/\s.*$/gm, "");
  const out = [];
  for (const m of src.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) {
    const s = m[1] ?? m[2] ?? m[3] ?? "";
    if (/[֐-׿]/.test(s)) out.push(s);
  }
  return out;
}

const FILES = ["app.js", "cloud.js", "index.html", ...walk("src")];
const ALL = FILES.flatMap((f) => hebrewStrings(f).map((s) => ({ f, s })));

const RETIRED = [
  [/עיטור/, "מדליה"],
  [/מועדון/, "מעגל"],
  [/קהילה|בקהילה|לקהילה|הקהילה/, "מעגל"],
  [/סשן/, "אימון"],
  [/(^|[\s"'(>ב-ל-מ])פיד($|[\s.,"'<)!?])/, "מעגל"],
];
const GUILT = [/פספס/, /החמצ/, /בסכנה/, /לא התאמנת/, /תמשיכו ככה/, /חבל ש/, /אל תשבר/, /אל תוותר/, /אל תפספס/];

test("the glossary scan reads real UI strings (not an empty set)", () => {
  assert.ok(ALL.length > 500, `${ALL.length} Hebrew strings`);
  assert.ok(ALL.some(({ s }) => s.includes("מדליות")), "the medals segment's own name is among them");
});

test("one name per concept: no retired name reaches the screen", () => {
  const hits = [];
  for (const [re, use] of RETIRED) for (const { f, s } of ALL) if (re.test(s)) hits.push(`${f}: "${s.slice(0, 60)}" (use ${use})`);
  assert.deepEqual(hits, []);
});

test("no guilt: nothing scolds a missed day or week", () => {
  const hits = [];
  for (const re of GUILT) for (const { f, s } of ALL) if (re.test(s)) hits.push(`${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
});

test("no daily streak wording (decisions.md: no daily streaks; a missed week resets nothing)", () => {
  // "כמה סטים ברצף" (a superset, in src/terms) means back to back, not a streak.
  const hits = ALL.filter(({ f, s }) => /ימים ברצף|הרצף שלך|רצף אימונים/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
});

// BL-107b: one verb per action, and one form of address.
//   creating a circle -> "יצירת מעגל"   (never "פתיחת מעגל" or "מעגל חדש" as the action)
//   joining           -> "הצטרפות בקוד" (never "הצטרפות עם קישור"; the field takes a code or a link)
//   the member is addressed in the plural throughout (לכם, שלכם, אתכם), never "לך" beside "לכם".
test("one verb for creating a circle and one for joining", () => {
  const hits = ALL.filter(({ s }) => /פתיחת מעגל|לפתיחת מעגל|>מעגל חדש<|\}מעגל חדש<|הצטרפות עם קישור/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
  assert.ok(ALL.some(({ s }) => s.includes("יצירת מעגל")), "the create action is named");
  assert.ok(ALL.some(({ s }) => s.includes("הצטרפות בקוד")), "the join action is named");
});

test("the member is addressed in the plural: no singular לך, שלך or אותך", () => {
  const hits = ALL.filter(({ s }) => /(^|[^א-ת])(לך|שלך|אותך)($|[^א-ת])/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
});

test("no medal is a run: medal names and the circles' achievement titles never say רצופים or ברצף (BL-106)", async () => {
  const { bootApp } = await import("./helpers/boot.mjs");
  const window = await bootApp();
  window.openAchievements();
  // BL-115: the page draws only earned medals and the next three, so the names are read from their definitions.
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const block = app.slice(app.indexOf("const ACHIEVEMENTS = ["), app.indexOf("];", app.indexOf("const ACHIEVEMENTS = [")));
  const names = [...block.matchAll(/name: (`[^`]*`|"[^"]*")/g)].map((m) => m[1]);
  assert.ok(names.length > 5, `${names.length} medal names`);
  assert.ok(names.some((n) => /שבועות ביעד/.test(n)), "the weeks medals are weeks met");
  assert.deepEqual(names.filter((n) => /רצופ|ברצף|רצף/.test(n)), []);
  const meta = fs.readFileSync(path.join(root, "src/community/achievements.js"), "utf8");
  const titles = [...meta.matchAll(/title: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(titles.length > 10, `${titles.length} achievement titles`);
  assert.deepEqual(titles.filter((t) => /רצופ|ברצף/.test(t)), []);
});

// BL-117 wording rules.
test("no percent instead of weights: a share switch never promises 'רק האחוז' (BL-117)", () => {
  const hits = ALL.filter(({ s }) => /רק האחוז|מופיע רק האחוז/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
});

test("one meaning of יחד: the circle hero counts workouts במעגל, 'יחד' is only trained-together (BL-117)", () => {
  const ui = fs.readFileSync(path.join(root, "src/community/circles-ui.js"), "utf8");
  assert.doesNotMatch(ui, /אימונים"\} ביחד השבוע/, "the hero's combined count does not say ביחד");
  assert.match(ui, /"אימונים"\} במעגל השבוע/);
});

test("medals live in יומן only: Me keeps no second 'ההישגים שלי' list (BL-117)", () => {
  const hits = ALL.filter(({ s }) => /ההישגים שלי/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
});

test("a circle is a מעגל: no 'קבוצה קטנה' explainer, and the done screen names the circle (BL-117)", () => {
  const hits = ALL.filter(({ s }) => /קבוצה קטנה/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  assert.match(app, /יופיע במעגל \\u2068/, "one circle: 'יופיע במעגל ⁨X⁩'");
});

test("the WOD library says WOD, never אימונים beside it (BL-117)", () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  assert.doesNotMatch(app, /ספריית האימונים|חיפוש בכל האימונים/);
});

test("the backup warning has no em dash and points to the export it sits above (BL-117)", () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const at = app.indexOf("const staleBackupNote");
  const note = app.slice(at, app.indexOf("\n    : \"\";", at));
  assert.doesNotMatch(note, /—/);
  const data = app.slice(app.indexOf('id="meData"'), app.indexOf('title: "ייצוא גיבוי"'));
  assert.match(data, /staleBackupNote\}/, "the warning comes before the export row it points down to");
});

// BL-118: no em dash as punctuation in anything the app can put on screen. Every string literal
// (Hebrew or not: a medal is named "Rx: Fran", a toast "Fran: 5:20"), comments removed, in app.js,
// cloud.js, src/**/*.js and index.html's text. A lone "—" standing for an empty value (with its
// sr-only words beside it) is a placeholder, not punctuation, so only a dash beside a space counts.
function allStrings(file) {
  let src = fs.readFileSync(path.join(root, file), "utf8");
  if (file.endsWith(".html")) return hebrewStrings(file);
  src = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/\s.*$/gm, "");
  return [...src.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
}

test("no em dash in user-facing strings: a comma, a colon or a full stop instead (BL-118)", () => {
  const hits = [];
  for (const f of FILES) for (const s of allStrings(f)) {
    for (const line of s.split("\n")) if (/\s—|—\s/.test(line)) hits.push(`${f}: "${line.trim().slice(0, 70)}"`);
  }
  assert.deepEqual(hits, []);
  assert.ok(FILES.flatMap(allStrings).length > 2000, "the scan reads real strings");
});

test("one backup page: the status first, the file, the switch and the deletes under מתקדם, the server copy under אודות (BL-118, WP-D)", () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const cloud = fs.readFileSync(path.join(root, "cloud.js"), "utf8");
  assert.match(app, /id: "backup",[^\n]*html: p\.cloud \+ p\.advanced\(/, "the status line leads; the rest is under מתקדם (WP-D, I-23)");
  assert.match(app, /<details class="s4-adv" id="meAdvanced"[^\n]*\$\{data\}[^\n]*\$\{clear\}/, "מתקדם holds the file and the deletes");
  const about = app.slice(app.indexOf("const about = s4Group"), app.indexOf("const clear ="));
  assert.match(about, /renderSelfExportRow/, "the right of access is a quiet row under אודות");
  const panel = cloud.slice(cloud.indexOf("window.renderBackupSettingsPanel = function"), cloud.indexOf("window.renderBackupDeleteHtml"));
  assert.doesNotMatch(panel, /self-export|קובץ גיבוי להורדה|אין כאן קובץ/, "no third export-like action and no note telling them apart");
  const clear = app.slice(app.indexOf('id="meClear"'), app.indexOf("return { display, cloud, data"));
  assert.match(clear, /renderBackupDeleteHtml/, "both deletes sit together");
  assert.match(cloud, /<button class="s4-danger danger" data-community-action="backup-delete">/, "in one destructive style");
});

// BL-120 wording rules.
test("ק״ג is written with a gershayim (״), never a plain or escaped quote (BL-120)", () => {
  const hits = [];
  for (const f of FILES) {
    // Code only: a comment may quote what a member types.
    const src = fs.readFileSync(path.join(root, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/<!--[\s\S]*?-->/g, "");
    for (const m of src.matchAll(/ק\\?["']ג|ק׳ג/g)) hits.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(hits, []);
});

test("no developer words on screen: no JSON, no 'קוד פתיחה', no '#invite=' placeholder (BL-120)", () => {
  const hits = ALL.filter(({ s }) => /JSON|קוד פתיחה|קוד הפתיחה/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
  for (const f of FILES) assert.doesNotMatch(fs.readFileSync(path.join(root, f), "utf8"), /placeholder="https:\/\/…#invite=/, f);
});

test("recovery copy promises only the real paths: no hour-wait reset (request-reset answers 410) (BL-120)", () => {
  const hits = ALL.filter(({ s }) => /אחרי שעה|המתנה של שעה|אחרי המתנה/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
  const ui = fs.readFileSync(path.join(root, "src/community/circles-ui.js"), "utf8");
  const explainer = ui.slice(ui.indexOf("function signupExplainerHtml"), ui.indexOf("function renderCircleGate"));
  assert.doesNotMatch(explainer, /דו-שלבי/, "the sign-up explainer has no two-step line");
});

test("the estimate is named in plain Hebrew on the lift page and the records list, and 5RM is '5 חזרות' (BL-120)", () => {
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  assert.match(app, /const EST_LABEL = "מקסימום משוער לחזרה אחת"/);
  const page = app.slice(app.indexOf("function renderRepMaxRow"), app.indexOf("// The יומן header"));
  assert.doesNotMatch(page, /1RM משוער|\}RM</, "the lift page says it in Hebrew");
  assert.doesNotMatch(app, /const said = `\. /, "the screen-reader line has no leading '. '");
});

// BL-122/123 wording rules.
//   the next set      -> "עוד סט"   (never "סט נוסף" or "הוספת סט" outside the ladder's own round label)
//   rest between sets -> "מנוחה"    (never "טיימר"; "הפסקה" is the circle pause, a different thing)
//   the weekly target -> "יעד שבועי", the personal one too (never "מטרה")
test("one name for the next set, the rest and the target (BL-122/123)", () => {
  const hits = ALL.filter(({ s }) => /סט נוסף|טיימר|מטרה שבועית|מטרת אימונים/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const rest = app.slice(app.indexOf("// ---- BL-122: the rest timer"), app.indexOf("// ---- BL-122: the day's note"));
  assert.ok(rest.length > 500, "the rest timer block is found");
  assert.doesNotMatch(rest.replace(/^\s*\/\/.*$/gm, ""), /הפסקה/, "rest is מנוחה, not the circle's הפסקה");
  // WP-B: on Home's card the next set is "שמירת סט N" (the full log keeps "עוד סט").
  assert.ok(ALL.some(({ s }) => s.includes("שמירת סט")), "the next-set action is named");
  assert.ok(ALL.some(({ s }) => s.includes("קביעת יעד שבועי")), "the personal target is a יעד שבועי");
});

test("a return after a week without is a quiet 'חזרה טובה', never a count of weeks missed (BL-123)", () => {
  const hits = ALL.filter(({ s }) => /חזרה טובה[^<`]{0,20}(\d|\$\{)|(\d|\})[^>`]{0,20}חזרה טובה/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
  assert.deepEqual(ALL.filter(({ s }) => /שבועות בלי אימון|שבוע בלי אימון/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`), []);
});

// BL-145: one clear Hebrew voice. The glossary, extended (docs/copy/inventory.md holds the full table):
//   the 1RM estimate   -> "מקסימום משוער"                  ("1RM" only as the glossary's secondary term)
//   a round            -> "סבב"                            (never סיבוב, except a rope's turn)
//   optional           -> "לא חובה"                        (never אופציונלי)
//   in progress        -> "טוענים…", "שומרים…", "משתפים…", "שולחים…" (the plural, like מכינים…)
//   the member is addressed in the plural: no singular past (עשית, עזבת, רשמת…), no את/ה, no "יש להזין".
// The circle surfaces (BL-150 is rewording them) join this list once BL-150 lands; until then they are
// read by the rules above this block only. Sign-in (כניסה), reaction (עידוד) and the private log (היומן)
// are decided in inventory.md and wait for the same pass.
const BL145_CIRCLE_FILES = /^src\/community\/(circles|circles-ui|circles-core|circles-sheets|sharing|sharing-core|posts|reactions)\.js$|^src\/entry-menu\.js$/;
const BL145_RETIRED = [
  [/1RM [א-ת]|[א-ת][\s־-]+1RM/, "מקסימום משוער"],
  [/סיבוב(?!י חבל)/, "סבב"],
  [/אופציונלי/, "לא חובה"],
  [/(^|[^א-ת])(טוען|שומר|משתף|שולח)…/, "טוענים… / שומרים… / משתפים… / שולחים…"],
  [/(^|[^א-ת])(עשית|עזבת|יצרת|רשמת|שלחת|הוזמנת|משלך)($|[^א-ת])|את\/ה|יש להזין|יש לבחור|יש לנסות/, "פנייה ברבים"],
  [/מסוקייל|סקילס|עובד שירות|iPhone|iPad/, "עברית"],
];
test("BL-145: every retired word is gone from the screen", () => {
  const hits = [];
  for (const [re, use] of BL145_RETIRED) for (const { f, s } of ALL) if (!BL145_CIRCLE_FILES.test(f) && !/מעגל/.test(s) && re.test(s.replace(/<[^>]+>/g, " "))) hits.push(`${f}: "${s.slice(0, 60)}" (use ${use})`);
  assert.deepEqual(hits, []);
  assert.ok(ALL.some(({ s }) => s.includes("מקסימום משוער")), "the estimate is named");
});

test("BL-145: an exclamation mark only celebrates a real record", () => {
  const hits = ALL.filter(({ f, s }) => !BL145_CIRCLE_FILES.test(f) && /!/.test(s.replace(/<[^>]+>|\$\{[^}]*\}|!==?|!\w|!\(/g, "")) && !/שיא/.test(s)).map(({ f, s }) => `${f}: "${s.slice(0, 60)}"`);
  assert.deepEqual(hits, []);
});

test("BL-145: an error that names a failure also says what to do", () => {
  // A bare "X נכשל" / "X נכשלה" as a whole string leaves the member with nothing to do.
  // The backup row's status word "הגיבוי נכשל" stands beside its own "נסו שוב" button (syncErrorHtml).
  const hits = ALL.filter(({ f, s }) => !BL145_CIRCLE_FILES.test(f) && /^[^.]*(נכשל|נכשלה|לא הושלם)$/.test(s.trim()) && s !== "הגיבוי נכשל").map(({ f, s }) => `${f}: "${s}"`);
  assert.deepEqual(hits, []);
});

// S5 design directions: builds a.html, b.html, c.html and ill.html from one set of screens.
// Run from anywhere: node brand/s5/build.mjs. Node only, so it runs on Windows too.
// The illustrations are inlined from ill/*.svg; every page is CSP-clean (no inline style or script).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ILL = ["barbell", "pullup", "kettlebell", "dumbbell", "box", "rings", "rope", "rower"];
const ILL_HE = { barbell: "מוט עם משקולות", pullup: "מתח", kettlebell: "קטלבל", dumbbell: "משקולת יד", box: "קופסת קפיצה", rings: "טבעות", rope: "חבל טיפוס", rower: "חתירה" };
const svg = (name, cls = "") => fs.readFileSync(path.join(here, "ill", name + ".svg"), "utf8").trim()
  .replace('class="ill"', `class="ill${cls ? " " + cls : ""}"`);

const ico = {
  today: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/><circle cx="12" cy="15" r="1.6"/></svg>',
  journal: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>',
  circles: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="12" r="5.5"/><circle cx="15" cy="12" r="5.5"/></svg>',
  repeat: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 4l3 3-3 3"/><path d="M4 12V10a3 3 0 0 1 3-3h13"/><path d="M7 20l-3-3 3-3"/><path d="M20 12v2a3 3 0 0 1-3 3H4"/></svg>',
  gear: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>',
  chev: '<svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6l-6 6 6 6"/></svg>',
  down: '<svg class="ico ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  check: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  target: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".8"/></svg>',
  share: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>',
};

const tabs = (cur) => `<nav class="tabs" aria-label="ניווט ראשי">
  <a class="tab" href="#s-home"${cur === "home" ? ' aria-current="page"' : ""}>${ico.today}<span>היום</span></a>
  <a class="tab" href="#s-journal"${cur === "journal" ? ' aria-current="page"' : ""}>${ico.journal}<span>יומן</span></a>
  <a class="tab" href="#s-circles"${cur === "circles" ? ' aria-current="page"' : ""}>${ico.circles}<span>מעגלים</span></a>
  <a class="tab tab-me" href="#me" aria-label="אני"><span class="me-dot" aria-hidden="true">💪</span><span class="tab-me-label">אני</span></a>
</nav>`;

const avatar = '<a class="avatar" href="#me" aria-label="אני, הפרופיל וההגדרות"><span aria-hidden="true">💪</span></a>';
const members = '<span class="dots" aria-hidden="true"><i class="m m1">💪</i><i class="m m2">🦊</i><i class="m m3">🐢</i><i class="m m4">🪨</i></span>';

/* ---------------- Heroes: the one place the three directions differ in markup ---------------- */
const hero = {
  A(screen) {
    const conf = {
      home: { phase: "evening", when: "יום רביעי, 16 בדצמבר · 18:40", title: "ערב טוב, שחף", sub: "2 אימונים השבוע. עוד אחד ליעד.", art: ["barbell"] },
      journal: { phase: "morning", when: "יום רביעי · 07:10", title: "יומן", sub: "16 אימונים · 3 שיאים החודש", art: ["kettlebell", "dumbbell"] },
      circles: { phase: "noon", when: "יום רביעי · 12:30", title: "חבורת הבוקס", sub: "4 חברים · יעד 3 בשבוע לכל אחד", art: ["pullup"] },
      empty: { phase: "night", when: "יום רביעי · 22:50", title: "מעגלים", sub: "עוד בלי מעגל", art: ["rings"] },
    }[screen];
    const art = conf.art.map((a, i) => `<div class="sky-art sky-art-${i + 1}">${svg(a)}</div>`).join("");
    return `<header class="sky" data-phase="${conf.phase}">
  <div class="sky-row"><p class="when">${conf.when}</p>${avatar}</div>
  <span class="orb" aria-hidden="true"></span><span class="stars" aria-hidden="true"></span>
  <div class="sky-text"><h1>${conf.title}</h1><p class="sky-sub">${conf.sub}</p>${screen === "circles" ? `<button class="sky-btn" type="button" aria-label="הגדרות המעגל">${ico.gear}</button>` : ""}</div>
  ${art}
  <div class="horizon" aria-hidden="true"></div>
</header>`;
  },
  B(screen) {
    const conf = {
      home: { kicker: "יום רביעי, 16 בדצמבר", title: ["ערב טוב,", "שחף"], stat: ["2/3", "אימונים השבוע"], art: "barbell" },
      journal: { kicker: "16 אימונים · 2 מעגלים", title: ["היומן", "של שחף"], stat: ["3", "שיאים החודש"], art: "kettlebell" },
      circles: { kicker: "4 חברים · יעד 3 בשבוע", title: ["חבורת", "הבוקס"], stat: ["9", "אימונים יחד השבוע"], art: "pullup" },
      empty: { kicker: "מעגלים", title: ["יחד זה", "קל יותר"], stat: ["0", "מעגלים עדיין"], art: "rings" },
    }[screen];
    return `<header class="poster">
  <div class="poster-row"><p class="kicker">${conf.kicker}</p>${screen === "circles" ? `<button class="poster-btn" type="button" aria-label="הגדרות המעגל">${ico.gear}</button>` : ""}${avatar}</div>
  <h1><span>${conf.title[0]}</span> <span class="hl">${conf.title[1]}</span></h1>
  <p class="poster-stat"><b class="num">${conf.stat[0]}</b><span>${conf.stat[1]}</span></p>
  <div class="poster-art">${svg(conf.art)}</div>
  <div class="tape" aria-hidden="true"></div>
</header>`;
  },
  C(screen) {
    const conf = {
      home: { when: "יום רביעי, 16 בדצמבר", title: "ערב טוב, שחף" },
      journal: { when: "ב-2 מעגלים · 16 אימונים", title: "שחף", profile: true },
      circles: { when: "4 חברים · יעד 3 בשבוע לכל אחד", title: "חבורת הבוקס", circle: true },
      empty: { when: "עוד בלי מעגל", title: "מעגלים" },
    }[screen];
    return `<header class="plain">
  <div class="plain-text"><p class="when">${conf.when}</p><h1>${conf.title}${conf.circle ? ` <span class="caret">${ico.down}</span>` : ""}</h1></div>
  ${conf.circle ? `<button class="plain-btn" type="button" aria-label="הגדרות המעגל">${ico.gear}</button>` : avatar}
</header>`;
  },
};

/* ---------------- Shared bodies ---------------- */
const days = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
const weekStrip = () => `<ol class="days" aria-label="הימים השבוע">${days.map((d, i) => {
  const st = i < 2 ? "done" : i === 3 ? "today" : i === 2 ? "rest" : "";
  const label = `יום ${d}${st === "done" ? ", אימון" : st === "rest" ? ", מנוחה" : st === "today" ? ", היום" : ""}`;
  const marks = [["m2", "m3"], ["m4"], ["m2"], ["m3", "m4"], [], [], []][i];
  return `<li class="day ${st}" aria-label="${label}"><span class="d" aria-hidden="true">${d}</span><span class="mk" aria-hidden="true">${marks.map((m) => `<i class="m ${m}"></i>`).join("")}</span></li>`;
}).join("")}</ol>`;

const weekCard = (dir) => `<section class="card week" aria-labelledby="wk-h-${dir}">
  <div class="card-head"><h2 id="wk-h-${dir}">השבוע <b class="num">2</b> מתוך <b class="num">3</b></h2><span class="circle-tag">${members}חבורת הבוקס</span></div>
  ${weekStrip()}
</section>`;

const logCard = (dir) => `<section class="card log" aria-labelledby="log-h-${dir}">
  <h2 id="log-h-${dir}">מה עושים היום?</h2>
  <div class="seg" role="group" aria-label="סוג האימון"><button type="button" aria-pressed="true">כוח</button><button type="button" aria-pressed="false">WOD</button><button type="button" aria-pressed="false">ריצה</button></div>
  <button class="repeat" type="button">${ico.repeat}<span class="repeat-text"><span class="repeat-k">שוב כמו בפעם הקודמת</span><b>Back Squat</b><span class="num">3×5 · 100 ק״ג</span></span><span class="repeat-go">רישום</span></button>
  <div class="chips">
    <button class="chip k-sun" type="button"><b>Bench Press</b><span class="num">3×5 · 70</span>${dir === "A" ? `<span class="wm" aria-hidden="true">${svg("barbell")}</span>` : ""}</button>
    <button class="chip k-sage" type="button"><b>Deadlift</b><span class="num">1×5 · 140</span>${dir === "A" ? `<span class="wm" aria-hidden="true">${svg("barbell")}</span>` : ""}</button>
    <button class="chip k-sky" type="button"><b>Overhead Press</b><span class="num">3×5 · 50</span>${dir === "A" ? `<span class="wm" aria-hidden="true">${svg("dumbbell")}</span>` : ""}</button>
    <button class="chip chip-other" type="button"><b>תרגיל אחר</b><span>חיפוש ברשימה</span></button>
  </div>
</section>`;

const todayEmpty = (dir) => `<section class="today-list" aria-labelledby="td-h-${dir}">
  <h2 id="td-h-${dir}" class="sec">היום</h2>
  <div class="card soft empty-row">${dir === "C" ? `<span class="spot spot-sm" aria-hidden="true">${svg("box")}</span>` : ""}<p>עוד לא נרשם כלום היום.</p><button class="btn ghost" type="button">היום יום מנוחה</button></div>
</section>`;

const nextCard = (dir) => `<section class="card next" aria-labelledby="nx-h-${dir}">
  ${dir === "A" ? `<span class="wm wm-big" aria-hidden="true">${svg("rope")}</span>` : ""}
  ${dir === "C" ? `<span class="spot" aria-hidden="true">${svg("rope")}</span>` : ""}
  <p class="eyebrow">הבא בתור · אתגר דצמבר</p>
  <h2 id="nx-h-${dir}">Fran</h2>
  <p class="muted">21-15-9. בפעם הקודמת: <span class="num">4:38</span>. רון ומאיה כבר רשמו.</p>
  <button class="btn secondary" type="button">רישום התוצאה</button>
</section>`;

const recapCard = (dir) => `<section class="card recap" aria-labelledby="rc-h-${dir}">
  <div class="recap-art" aria-hidden="true">${svg("rower")}</div>
  <p class="eyebrow">סיכום החודש</p>
  <h2 id="rc-h-${dir}">נובמבר שלכם</h2>
  <dl class="stats3"><div><dt>אימונים</dt><dd class="num">12</dd></div><div><dt>שיאים</dt><dd class="num">3</dd></div><div><dt>שבועות ביעד</dt><dd class="num">4</dd></div></dl>
  <button class="btn ghost" type="button">לסיכום המלא</button>
</section>`;

const calendar = () => {
  const trained = new Set([2, 4, 6, 7, 9, 14, 16]); // December 2026 starts on a Tuesday (ג)
  let cells = '<span class="cal-pad"></span><span class="cal-pad"></span>';
  for (let d = 1; d <= 31; d++) {
    const cls = [trained.has(d) ? "on" : "", d === 16 ? "today" : "", d > 16 ? "future" : ""].join(" ").trim();
    cells += `<span class="cal-d ${cls}"${trained.has(d) ? ' aria-label="' + d + ', אימון"' : ""}>${d}</span>`;
  }
  return `<section class="card cal" aria-labelledby="cal-h">
  <div class="card-head"><h2 id="cal-h">דצמבר 2026</h2><span class="muted"><b class="num">7</b> ימי אימון</span></div>
  <div class="cal-grid" aria-hidden="true">${days.map((d) => `<span class="cal-w">${d}</span>`).join("")}${cells}</div>
</section>`;
};

const dayList = () => `<section class="daylist" aria-labelledby="dl-h">
  <h2 id="dl-h" class="sec">יום רביעי · <span class="num">16.12</span></h2>
  <div class="card list">
    <button class="row" type="button"><span class="row-t"><b>Back Squat</b><span class="num">3×5 · 102.5 ק״ג</span></span><span class="badge pr">שיא</span>${ico.chev}</button>
    <button class="row" type="button"><span class="row-t"><b>Bench Press</b><span class="num">3×5 · 70 ק״ג</span></span>${ico.chev}</button>
  </div>
</section>`;

const journalBody = (dir) => `<div class="profile">${dir === "C" ? "" : `<span class="pf-emoji" aria-hidden="true">💪</span><span><b>שחף</b><span class="muted">ב-2 מעגלים · 16 אימונים</span></span>`}</div>
<div class="seg seg-j" role="group" aria-label="מקטעי היומן"><button type="button" aria-pressed="true">ימים</button><button type="button" aria-pressed="false">שיאים</button><button type="button" aria-pressed="false">מדליות</button><button type="button" aria-pressed="false">WOD</button></div>`;

const ourWeek = () => {
  const cols = [["💪", "🐢", "🦊"], ["💪", "🪨", "🦊"], ["moon", "moon"], ["💪", "🐢", "🦊"], [], [], []];
  const tint = { "💪": "m1", "🦊": "m2", "🐢": "m3", "🪨": "m4" };
  return `<section class="card ourweek" aria-labelledby="ow-h">
  <p class="eyebrow">השבוע שלנו · 13-19 בדצמבר</p>
  <h2 id="ow-h"><b class="num">9</b> אימונים ביחד השבוע</h2>
  <ol class="ow-cols" aria-label="מי התאמן בכל יום">${cols.map((c, i) => `<li class="ow-col${i === 3 ? " today" : ""}" aria-label="יום ${days[i]}: ${c.filter((x) => x !== "moon").length} אימונים"><span class="ow-d" aria-hidden="true">${i === 3 ? "היום" : days[i]}</span><span class="ow-stack" aria-hidden="true">${c.map((x) => x === "moon" ? '<i class="ow-av moon">☾</i>' : `<i class="ow-av ${tint[x]}">${x}</i>`).join("")}</span></li>`).join("")}</ol>
  <dl class="stats3"><div><dt>היעד השבועי שלי</dt><dd class="num">2/3</dd></div><div><dt>שבועות ביעד, סך הכול</dt><dd class="num">14</dd></div><div><dt>אימונים יחד</dt><dd class="num">2</dd></div></dl>
</section>`;
};

const feed = () => `<section class="feed" aria-labelledby="fd-h">
  <h2 id="fd-h" class="sec">מה קורה במעגל</h2>
  <article class="card post">
    <div class="post-head"><span class="av m2" aria-hidden="true">🦊</span><span><b>מאיה</b><span class="muted">לפני שעה</span></span><span class="badge pr">שיא אישי</span></div>
    <p class="post-main"><b>Deadlift</b> <span class="num">3×3 · 110 ק״ג</span></p>
    <div class="reacts" role="group" aria-label="תגובות"><button type="button" aria-pressed="true" aria-label="כוח, 3">💪 <span class="num">3</span></button><button type="button" aria-pressed="false" aria-label="אש, 1">🔥 <span class="num">1</span></button><button type="button" aria-pressed="false" aria-label="מחיאות כפיים">👏</button></div>
  </article>
</section>`;

/* ---------------- Screens ---------------- */
const screens = {
  home: (dir) => `<section class="screen s-home" id="s-home" aria-label="היום">
<div class="scroll">${hero[dir]("home")}
<div class="grid"><div class="col">${dir === "A" ? "" : weekCard(dir)}${logCard(dir)}</div><div class="col">${dir === "A" ? weekCard(dir) : ""}${todayEmpty(dir)}${nextCard(dir)}</div></div>
</div>${tabs("home")}</section>`,

  done: (dir) => `<section class="screen s-done" id="s-done" aria-label="נשמר, שיא אישי חדש">
<div class="scroll">
<div class="donebox">
  <div class="done-art" aria-hidden="true">${svg("barbell", "done-bar")}<span class="burst"></span></div>
  <p class="done-ok">${ico.check}<span>נשמר</span></p>
  <h1>שיא אישי חדש!</h1>
  <p class="done-lift"><b>Back Squat</b> <span class="num">3×5 · 102.5 ק״ג</span></p>
  <div class="pr-num"><span class="pr-label">1RM משוער</span><span class="pr-value"><b class="num">119.6</b> ק״ג</span><span class="pr-delta"><span class="num">+2.5%</span> מהשיא הקודם (<span class="num">116.7</span>)</span></div>
  <p class="goal">${ico.target}<span>היעד השבועי הושג. <b class="num">15</b> שבועות ביעד, סך הכול.</span></p>
  <div class="audience"><p class="eyebrow">יופיע אצל</p><div class="aud-chips"><button type="button" aria-pressed="true">${ico.check}חבורת הבוקס</button><button type="button" aria-pressed="true">${ico.check}בית</button></div></div>
  <div class="done-actions"><button class="btn primary" type="button">${ico.share}וואטסאפ</button><button class="btn secondary" type="button">סיום</button></div>
  <button class="btn ghost undo" type="button">ביטול הרישום</button>
</div>
</div></section>`,

  journal: (dir) => `<section class="screen s-journal" id="s-journal" aria-label="יומן">
<div class="scroll">${hero[dir]("journal")}
<div class="grid"><div class="col">${journalBody(dir)}${recapCard(dir)}${calendar()}</div><div class="col">${dayList()}</div></div>
</div>${tabs("journal")}</section>`,

  circles: (dir) => `<section class="screen s-circles" id="s-circles" aria-label="מעגלים">
<div class="scroll">${hero[dir]("circles")}
<div class="grid"><div class="col">${ourWeek()}</div><div class="col">${nextCard(dir + "c").replace("הבא בתור · ", "")}${feed()}</div></div>
</div>${tabs("circles")}</section>`,

  empty: (dir) => `<section class="screen s-empty" id="s-empty" aria-label="מעגלים, עוד בלי מעגל">
<div class="scroll">${hero[dir]("empty")}
<div class="grid"><div class="col">
<section class="card emptystate" aria-labelledby="es-h-${dir}">
  ${dir === "A" ? "" : `<div class="es-art" aria-hidden="true">${svg(dir === "B" ? "pullup" : "rings")}</div>`}
  <h2 id="es-h-${dir}">יחד זה קל יותר</h2>
  <p class="muted">מעגל הוא זוג או כמה חברים, בלי טבלאות. אימונים ושיאים נשלחים רק למעגלים שבחרתם.</p>
  <div class="es-actions"><button class="btn primary" type="button">פתיחת מעגל</button><button class="btn secondary" type="button">הצטרפות בקוד</button></div>
</section></div><div class="col">
<section class="card week solo" aria-labelledby="so-h-${dir}">
  <div class="card-head"><h2 id="so-h-${dir}">השבוע שלי <b class="num">1</b> מתוך <b class="num">3</b></h2></div>
  ${weekStrip().replace(/<i class="m m\d"><\/i>/g, "")}
</section></div></div>
</div>${tabs("circles")}</section>`,
};

const NAMES = { A: "כיוון A · שמיים חיים", B: "כיוון B · פוסטר של חדר כושר", C: "כיוון C · שקט עם איורים" };
const page = (dir) => `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>BOX-LOG S5 · ${NAMES[dir]}</title>
<link rel="stylesheet" href="../../tokens.css">
<link rel="stylesheet" href="ill.css">
<link rel="stylesheet" href="base.css">
<link rel="stylesheet" href="${dir.toLowerCase()}.css">
<script src="proto.js" defer></script>
</head>
<body class="dir-${dir.toLowerCase()}">
<h1 class="sr-only">${NAMES[dir]}</h1>
${["home", "done", "journal", "circles", "empty"].map((s) => screens[s](dir)).join("\n")}
</body>
</html>
`;

for (const d of ["A", "B", "C"]) fs.writeFileSync(path.join(here, d.toLowerCase() + ".html"), page(d));

fs.writeFileSync(path.join(here, "ill.html"), `<!doctype html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>BOX-LOG S5 · סט האיורים</title>
<link rel="stylesheet" href="../../tokens.css"><link rel="stylesheet" href="ill.css"><link rel="stylesheet" href="base.css">
<script src="proto.js" defer></script></head>
<body class="gallery-page">
<h1>סט האיורים · S5</h1>
<p class="muted">שמונה איורים מקוריים, צבע רק דרך טוקנים. בהיר מימין, כהה משמאל.</p>
<div class="gallery">${["light", "dark"].map((t) => `<div class="gal-theme" data-theme-box="${t}">${ILL.map((n) => `<figure class="gal-item">${svg(n)}<figcaption>${ILL_HE[n]} <span class="num">${fs.statSync(path.join(here, "ill", n + ".svg")).size} B</span></figcaption></figure>`).join("")}</div>`).join("")}</div>
</body></html>
`);
console.log("built a.html b.html c.html ill.html");

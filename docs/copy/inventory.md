# BL-145: one clear Hebrew voice

Every member-facing string went through one edit. This file is the record: the glossary first, then every change, grouped by screen (before → after), then the legal pages and what stayed on purpose. `test/glossary.test.mjs` enforces the glossary; a retired word anywhere on screen fails the build.

## The rules

1. Short and plain.
2. One word per concept, everywhere (the glossary below).
3. The member is addressed in the plural, always.
4. No em dashes.
5. No English where Hebrew exists. Movement names and format names (WOD, AMRAP, EMOM, Rx) may appear as the secondary term.
6. Numbers and units the same way everywhere: ק״ג, ס״מ, דק׳, שנ׳, ×.
7. The iOS tone: calm. An exclamation mark only for a real record.
8. No duplicate text on one screen.
9. An error says what happened and what to do.
10. A button is a verb (in Hebrew UI, the verbal noun: שמירה, מחיקה, טעינת עוד).

## Glossary

| Concept | The one word | Never |
|---|---|---|
| A group of friends | מעגל | מועדון, קהילה, פיד |
| A workout | אימון | סשן |
| A library workout | WOD | אימון (inside the WOD library) |
| Login name | שם כניסה | שם משתמש |
| Sign-in (decided, waits for BL-150) | כניסה, יציאה מהחשבון | התחברות, התנתקות ("חיבור" is the network) |
| A reaction (decided, waits for BL-150) | עידוד (list: "מי עודד") | תגובה, מי הגיב (there are no text comments) |
| The 1RM estimate | מקסימום משוער | 1RM משוער, הערכת 1RM, מקס ("1RM" stays only as the term in the glossary sheet) |
| A round | סבב | סיבוב (a rope's turn stays "סיבובי חבל") |
| Optional | לא חובה | אופציונלי |
| In progress | טוענים…, שומרים…, משתפים…, שולחים…, מכינים… | טוען…, שומר…, משתף…, שולח… |
| The private log (decided, waits for BL-150) | היומן | היסטוריה פרטית, היסטוריית האימונים |
| Heaviest | הכי כבד | הכבד ביותר |
| Weight field | משקל (ק״ג) | משקל · ק״ג |
| Link validity | תקף שבוע, לשימוש אחד | תקף 7 ימים, פועל פעם אחת |
| Medal | מדליה | עיטור |
| Next set / rest / target | עוד סט, מנוחה, יעד שבועי | סט נוסף, טיימר, מטרה |
| Glossary sheet | מילון מונחים | כל המונחים |
| WhatsApp, iPhone | וואטסאפ, אייפון, אייפד | WhatsApp, iPhone, iPad (Safari and Chrome keep their names) |

## Changes by screen

### היום ורישום סט

| Before | After | Rule | File |
|---|---|---|---|
| מה עשינו היום? | מה עשיתם היום? | פנייה ברבים | app.js |
| עבודה מעולה! | עבודה טובה | טון רגוע, בלי סימן קריאה | app.js |
| ‹ הסט הזה מעריך 1RM של | ‹ מקסימום משוער לפי הסט הזה: | מילה אחת לכל מושג (מקסימום משוער) | app.js |
| 1RM משוער חדש | מקסימום משוער חדש | מילה אחת לכל מושג | app.js |
| (1RM משוער) | (מקסימום משוער) | מילה אחת לכל מושג | app.js |
| משקל · ק״ג | משקל (ק״ג) | מספרים ויחידות אחידים | app.js, src/set-entry.js |

### חגיגת שיא ומדליה

| Before | After | Rule | File |
|---|---|---|---|
| כל הכבוד! | כל הכבוד | טון רגוע, בלי סימן קריאה | app.js |
| כל הכבוד! | כל הכבוד | טון רגוע, בלי סימן קריאה | index.html |
| מעולה! | המשך | כפתור הוא פועל, טון רגוע, בלי סימן קריאה | index.html |
| שיא אישי מסוקיילד! | שיא אישי במשקל מותאם! | עברית במקום אנגלית (מותאם) | app.js |

### כוח: אחוזים ופלטות

| Before | After | Rule | File |
|---|---|---|---|
| משקלי עבודה: אחוז מ־1RM משוער ( | משקלי עבודה: אחוז מהמקסימום המשוער ( | מילה אחת לכל מושג | app.js |
| מחושב מ־1RM משוער (… ק״ג), הערכה מהסטים שרשמתם, לא מקס שנבדק. | מחושב מהמקסימום המשוער (… ק״ג), לפי הסטים שרשמתם, לא ממקסימום שנבדק. | מילה אחת לכל מושג, קצר ופשוט | app.js |

### שיאים ודף תרגיל

| Before | After | Rule | File |
|---|---|---|---|
| לא מקס שנבדק. | לא ממקסימום שנבדק. | מילה אחת לכל מושג | src/records.js |
| מתוך החזרה האחת הכבדה ביותר שרשמתם. | מתוך החזרה האחת הכי כבדה שרשמתם. | מילה אחת לכל מושג (הכי כבד) | src/records.js |
| הסט הכבד ביותר | הסט הכי כבד | מילה אחת לכל מושג (הכי כבד) | src/set-entry.js |

### סיכום שבועי

| Before | After | Rule | File |
|---|---|---|---|
| הערכת 1RM ב- | מקסימום משוער ב- | מילה אחת לכל מושג | src/progress.js |
| שבוע חדש מתחיל. אימון קטן אחד מספיק כדי להתחיל. | שבוע חדש. אימון אחד מספיק כדי להתחיל. | קצר ופשוט (בלי מתחיל ולהתחיל במשפט אחד) | src/progress.js |

### WOD: רישום

| Before | After | Rule | File |
|---|---|---|---|
| ↺ עשית את זה | ↺ עשיתם את זה | פנייה ברבים | app.js |
| לדוגמה עם דנה (אופציונלי) … שם הפרטנר (אופציונלי) | לדוגמה: דנה (לא חובה) … שם הפרטנר (לא חובה) | מילה אחת לכל מושג (לא חובה) | app.js |
| כמה סיבובים הספקתם | כמה סבבים הספקתם | מילה אחת לכל מושג (סבב) | app.js, index.html, cloud.js |

### WOD: בנייה

| Before | After | Rule | File |
|---|---|---|---|
| תרגילים (סדר הסיבוב לפי סדר הבחירה) | תרגילים (סדר הסבב לפי סדר הבחירה) | מילה אחת לכל מושג (סבב) | app.js |
| תרגילים (אופציונלי) | תרגילים (לא חובה) | מילה אחת לכל מושג (לא חובה) | app.js, index.html |
| מגבלת זמן (אופציונלי, 0 = ללא) | מגבלת זמן (לא חובה, 0 = בלי) | מילה אחת לכל מושג (לא חובה) | app.js |
| יש לבחור פורמט למעלה כדי להמשיך | בחרו פורמט למעלה כדי להמשיך | פנייה ברבים | app.js |
| יש לבחור לפחות תרגיל אחד לסיבוב | בחרו לפחות תרגיל אחד לסבב | פנייה ברבים, מילה אחת לכל מושג (סבב) | app.js |
| + הוספת תרגיל/סקילס חדש | + הוספת תרגיל חדש | עברית במקום אנגלית, מילה אחת לכל מושג | app.js |
| אימון חדש | WOD חדש | מילה אחת לכל מושג (WOD בספרייה) | index.html |
| יצירת אימון | יצירת WOD | מילה אחת לכל מושג (WOD בספרייה) | index.html |

### WOD: ספרייה

| Before | After | Rule | File |
|---|---|---|---|
| חיפוש אימון … חיפוש אימון | חיפוש WOD … חיפוש WOD | מילה אחת לכל מושג (WOD בספרייה) | index.html |
| בחירת אימון | בחירת WOD | מילה אחת לכל מושג (WOD בספרייה) | app.js |
| + בניית "…" כאימון חדש | + יצירת WOD בשם "…" | מילה אחת לכל מושג, כפתור הוא פועל | app.js |
| + יצירת אימון< | + יצירת WOD< | מילה אחת לכל מושג | app.js |
| לא נמצא אימון | לא נמצא WOD | מילה אחת לכל מושג | app.js |
| מחיקת אימון | מחיקת WOD | מילה אחת לכל מושג | app.js |
| . האימון המותאם אישית יימחק לצמיתות. | . ה-WOD שיצרתם יימחק לצמיתות. | מילה אחת לכל מושג, קצר ופשוט | app.js |

### מילון מונחים

| Before | After | Rule | File |
|---|---|---|---|
| וסופרים כמה סיבובים שלמים הספקתם | וסופרים כמה סבבים שלמים הספקתם | מילה אחת לכל מושג (סבב) | cloud.js |
| מספר החזרות בכל סיבוב | מספר החזרות בכל סבב | מילה אחת לכל מושג (סבב) | cloud.js |

### פתיחה ראשונה

| Before | After | Rule | File |
|---|---|---|---|
| טוען את היומן שלכם… | טוענים את היומן… | מילה אחת לכל מושג (טוענים…) | index.html |

### אני

| Before | After | Rule | File |
|---|---|---|---|
| מתי התחלתי להתאמן | תאריך התחלה | מילה אחת לכל מושג (כמו בעמוד המדליות) | app.js |

### אני: פנייה

| Before | After | Rule | File |
|---|---|---|---|
| הפנייה נשלחה. תודה! | הפנייה נשלחה. תודה. | טון רגוע, בלי סימן קריאה | app.js |

### מה חדש

| Before | After | Rule | File |
|---|---|---|---|
| "מעגלים! זוג או כמה חברים | "מעגלים: זוג או כמה חברים | טון רגוע, בלי סימן קריאה | app.js |

### טעינה

| Before | After | Rule | File |
|---|---|---|---|
| טוען… | טוענים… | מילה אחת לכל מושג (טוענים…) | app.js, notifications.js |
| משתף… | משתפים… | מילה אחת לכל מושג (משתפים…) | achievements.js |
| שולח… | שולחים… | מילה אחת לכל מושג (שולחים…) | notifications.js |

### אני: גיבוי

| Before | After | Rule | File |
|---|---|---|---|
| אין אליו שם משתמש או סיסמה | אין אליו שם כניסה או סיסמה | מילה אחת לכל מושג (שם כניסה) | cloud.js |

### כניסה וחשבון

| Before | After | Rule | File |
|---|---|---|---|
| או עם שם משתמש וסיסמה: | או עם שם כניסה וסיסמה: | מילה אחת לכל מושג (שם כניסה) | passkey.js |
| יש להזין את הקוד ליצירת מעגל | הקלידו את הקוד ליצירת מעגל | פנייה ברבים | auth.js |
| יותר מדי ניסיונות. יש לנסות שוב מאוחר יותר | יותר מדי ניסיונות. נסו שוב מאוחר יותר. | פנייה ברבים | auth.js |
| יש להזין שם לכניסה | הקלידו שם לכניסה | פנייה ברבים | auth.js |
| יש להזין סיסמה | הקלידו סיסמה | פנייה ברבים | auth.js, passkey.js, recovery.js |
| השמירה נכשלה, נסו שוב | השמירה נכשלה. נסו שוב. | שגיאה: מה קרה ומה לעשות | auth.js |
| אימות האבטחה נכשל, נסו שוב | אימות האבטחה נכשל. נסו שוב. | שגיאה: מה קרה ומה לעשות | auth.js |
| אימות החשבון נכשל, אפשר לנסות שוב | אימות החשבון נכשל. נסו שוב. | שגיאה: מה קרה ומה לעשות | auth.js |
| אין חיבור כרגע, נסו שוב בעוד רגע | אין חיבור כרגע. נסו שוב בעוד רגע. | שגיאה: מה קרה ומה לעשות | auth.js |
| שמירת הפרופיל נכשלה | שמירת הפרופיל נכשלה. נסו שוב. | שגיאה: מה קרה ומה לעשות | auth.js |

### אבטחת חשבון

| Before | After | Rule | File |
|---|---|---|---|
| מקלידים קוד מאפליקציית אימות בטלפון. אופציונלי. | מקלידים קוד מאפליקציית אימות בטלפון. לא חובה. | מילה אחת לכל מושג (לא חובה) | mfa.js |

### שגיאות שרת

| Before | After | Rule | File |
|---|---|---|---|
| בקשת המחיקה נכשלה | בקשת המחיקה נכשלה. נסו שוב. | שגיאה: מה קרה ומה לעשות | cloud.js |

### מעגלים: שיתוף

| Before | After | Rule | File |
|---|---|---|---|
| לא ניתן לשתף. נסו שוב. | השיתוף נכשל. נסו שוב. | שגיאה: מה קרה ומה לעשות | achievements.js |

### מדליות

| Before | After | Rule | File |
|---|---|---|---|
| רשמת אימון ראשון ביומן. | רשמתם אימון ראשון ביומן. | פנייה ברבים | achievements.js |
| רשמת אימון ראשון כ-Rx. | רשמתם אימון ראשון כ-Rx. | פנייה ברבים | achievements.js |
| שלחת עידוד ראשון לחבר/ה. | שלחתם עידוד ראשון לחבר/ה. | פנייה ברבים | achievements.js |

### התראות

| Before | After | Rule | File |
|---|---|---|---|
| כדי לקבל התראות דחיפה ב-iPhone/iPad יש קודם להוסיף | כדי לקבל התראות דחיפה באייפון או באייפד, קודם מוסיפים | עברית במקום אנגלית (אייפון, כמו בהסבר ההרשאות) | notifications.js |
| אין עובד שירות פעיל במכשיר הזה. נסו לסגור ולפתוח את האפליקציה. | ההתראות עוד לא מוכנות במכשיר הזה. סגרו ופתחו את האפליקציה ונסו שוב. | קצר ופשוט (בלי מונח של מפתחים) | notifications.js |
| לא ניתן היה לשלוח התראת בדיקה. נסו שוב. | התראת הבדיקה לא נשלחה. נסו שוב. | שגיאה: מה קרה ומה לעשות | notifications.js |
| לא ניתן היה לשלוח התראת בדיקה. | התראת הבדיקה לא נשלחה. נסו שוב. | שגיאה: מה קרה ומה לעשות | notifications.js |
| לא ניתן לשמור העדפה זו | ההעדפה לא נשמרה. נסו שוב. | שגיאה: מה קרה ומה לעשות | notifications.js |
| לא ניתן לסמן כנקרא | הסימון כנקרא נכשל. נסו שוב. | שגיאה: מה קרה ומה לעשות | notifications.js |

### תזכורות

| Before | After | Rule | File |
|---|---|---|---|
| לא ניתן לשמור את התזמון | התזמון לא נשמר. נסו שוב. | שגיאה: מה קרה ומה לעשות | reminders.js |

### חסימות

| Before | After | Rule | File |
|---|---|---|---|
| לא ניתן היה לחסום. נסו שוב | החסימה נכשלה. נסו שוב. | שגיאה: מה קרה ומה לעשות | privacy.js |
| ביטול החסימה נכשל. נסו שוב | ביטול החסימה נכשל. נסו שוב. | שגיאה: מה קרה ומה לעשות | privacy.js |

## Legal pages (wording only, the meaning is unchanged)

| Page | Before | After | Why |
|---|---|---|---|
| privacy.html | יעד שבועי והשהיה. | יעד שבועי והפסקה. | הפסקה, המילה שהאפליקציה מציגה |
| privacy.html | של שם המשתמש או של כתובת ה-IP | של שם הכניסה או של כתובת ה-IP | שם הכניסה |
| privacy.html | (תצוגה, טיימר מנוחה, יעדים, הודעות שסגרתם) | (תצוגה, זמן המנוחה, יעדים, הודעות שסגרתם) | מנוחה במקום טיימר, כמו באפליקציה |
| privacy.html | "לגבות את האימונים לענן?" | "לגבות את האימונים?" | הציטוט תואם את הכרטיס כפי שהוא מופיע |
| privacy.html | חשבון גיבוי נפתח בלי שם משתמש וסיסמה. | חשבון גיבוי נפתח בלי שם כניסה וסיסמה. | שם הכניסה |
| privacy.html | אף אחד — גם לא אנחנו — לא יוכל | אף אחד, גם לא אנחנו, לא יוכל | בלי מקף ארוך |
| privacy.html | הגדירו שם משתמש וסיסמה בהגדרות. | הגדירו שם כניסה וסיסמה בהגדרות. | שם הכניסה |
| privacy.html | ולו אימון אחד — הוא | ולו אימון אחד, הוא | בלי מקף ארוך |
| terms.html | אתם שומרים על שם המשתמש והסיסמה. | אתם שומרים על שם הכניסה והסיסמה. | שם הכניסה |
| terms.html | את שחזור החשבון במסך האבטחה. | את שחזור החשבון במסך אבטחת החשבון. | שם המסך כפי שהוא באפליקציה |
| terms.html | (זוג: עד 2) | (מעגל זוגי: שניים) | שם סוג המעגל כפי שהוא באפליקציה |

The "last updated" dates stay: no term changed.

## Waiting for BL-150 (circle surfaces)

BL-150 is rewording the circle screens for members with no circle, so this edit leaves every circle string as it is: circles*.js, posts.js, reactions.js, sharing*.js, entry-menu.js and the circle errors in cloud.js. The words decided above (כניסה, עידוד, היומן, תקף שבוע, לא חובה, the plural address in circle errors, טוענים…) apply there in one pass after BL-150 merges, together with the sign-in screens they share (mfa.js, recovery.js, the gate), so no screen mixes two words for one thing. test/glossary.test.mjs then drops its BL145_CIRCLE_FILES exception.

## Kept on purpose

- "יאללה, נתחיל" (welcome sheet) and "הבנתי, קדימה" (the explainer): the first-run sequence gives each step its own label so no two primaries repeat (test/first-run-sequence.test.mjs).
- "בטלו" on the undo toast: undo is its own action, apart from "ביטול" (cancel) in dialogs, and every undo already uses it.
- "שיא חדש!", "שיא אישי חדש!", "שיא אישי במשקל מותאם!", "שיא חדש! לשתף עם המעגלים?": real records keep their exclamation mark.
- "פרטנר", "פוסט", "בנצ'מרק", "פורמט", "קוד QR": Hebrew loanwords members use; no plainer Hebrew word exists for them in the gym.
- The backup row's status word "הגיבוי נכשל" stands beside its own "נסו שוב" button.
- Push notification texts live in database functions (migrations 202611080001, 202612100001). They already follow the rules (plural, no em dash, calm); the one drift, "הגיב/ה לפוסט שלכם" instead of עידוד, needs a migration and is left for a session that may add one (only one open branch adds a migration at a time).
- The invite message keeps "הקישור תקף 7 ימים:", built from SHARING_INVITE_DAYS.

## RTL and mixed strings

Mixed strings (numbers, ק״ג, English movement names, WOD names) go through bidiText / bidiUnit or FSI/PDI (\u2068 … \u2069). Checked in Chromium in the three styles (sky, poster, calm) at 320 px with the large text setting: Home, ימים, שיאים, WOD, the circle and Me. No mixed string overflowed its box or left the screen.

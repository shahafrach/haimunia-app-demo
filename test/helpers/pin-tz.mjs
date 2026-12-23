// N5 (P3-11): the tests run on Israel time, like the app's members and its week (decisions.md: "The week
// starts Sunday, Asia/Jerusalem, for everyone"). CI runners are UTC, so without this a test that works out
// "today" or "this week" from the local clock disagreed with the app's Jerusalem week every Saturday from
// 22:00 UTC (21:00 in summer) to midnight. `npm test` loads this before every file (package.json --import),
// and helpers/pin-now.mjs imports it too, so `node --test <file>` gets it as well. Node applies a TZ set at
// run time to Date and Intl at once. TEST_TZ picks another zone on purpose; a TZ from the shell does not.
process.env.TZ = process.env.TEST_TZ || "Asia/Jerusalem";

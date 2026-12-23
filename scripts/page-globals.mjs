// Q-85: the demo app's own page globals that browser-check and e2e scripts name inside page.evaluate callbacks.
// test/no-undef.test.mjs fails if a name here is no longer declared in a script index.html loads, so a check
// cannot keep calling a function the app removed. Add a name here only when a check starts using it.
export const PAGE_GLOBALS = [
  "applyFieldValue", "closeNotifications", "closeTermSheet", "closeWelcomeModal", "closeWodBuilder", "dbSetSetting",
  "entries", "loadFirstOpenDate", "loadLastSeenVersion", "markFreshSignIn", "openAchievements", "openHeaderNotifications",
  "openNotifications", "openRecap", "openWelcomeModal", "passkeyEnroll", "render", "rerender", "state", "selectedWodId", "switchAppTab", "unseenReleaseNotes", "WOD_LIBRARY", "wodSubTab",
  // BL-142, scripts/live-check: the session, the WOD save path and the reminder setting the live check drives.
  "APP_VERSION", "allWods", "client", "loadReminderPrefs", "saveReminder", "saveWod", "wodById",
  "wodEntries", "wodMinutes", "wodRx",
  // N3, big-log-speed: seeds two years of sets from the built-in movements.
  "MOVEMENTS",
];

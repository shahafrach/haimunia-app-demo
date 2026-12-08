// BL-05: names one app script uses from another (classic scripts share one global scope), by the file that declares
// them at its top level. Same guard as haimunia-club Q-84. test/no-undef.test.mjs fails if a name here is no longer
// declared at the top level of that file, so deleting a declaration cannot hide behind this list. Add a name here
// only when you add it to the file that declares it. Six names are declared in two files (bidiText, bidiUnit,
// bidiUnitHtml in app.js and cloud.js; esc, cssSel, cleanStr in cloud.js and src/constants.js); each is listed once.
export const SHARED = {
  "app.js": [
    "APP_VERSION", "ICONS", "formatWodBest", "movementById", "queueSyncRecord", "wodById",
  ],
  "cloud.js": [
    "A", "LOGIN_RECOVERY_NOTE", "askConfirm", "avatarHtml", "bidiText", "client", "communityRpc", "configured",
    "deferCommunityDelete", "effortHtml", "ensureAnalyticsConfigured", "failText", "field", "flushCommunityOutbox",
    "flushOutbox", "isOfflineError", "pullPrivateRecords", "refreshOutboxState", "relativeTime", "renderOutboxBanner",
    "rerender", "resetTermMarkBudget", "scoreTypeHtml", "sectionHead", "selfExportButtonHtml", "setFieldErrors",
    "setMessage", "sheetCloseBtnHtml", "shortHebDate", "state", "termMark", "termMarksSwitchOn", "termMarksVisible",
    "track", "trackWriteFailure",
  ],
  "src/constants.js": [
    "BAR_OPTIONS", "CATEGORY_COLORS", "CATEGORY_LABELS", "FIELD_MAX", "LIMITS", "MOVEMENTS", "MOVEMENT_CATEGORIES",
    "PLATE_DEFS", "SAFE", "STANDARD_REPS", "WOD_LIBRARY", "WOD_MOVEMENT_TAGS", "WOD_MOVE_CATEGORIES",
    "WOD_MOVE_CATEGORIES_WITH_WEIGHT", "WOD_SCORE_TYPES", "bag", "catColor", "catLabel", "cleanISODate", "cleanId",
    "cleanMultilineStr", "cleanNum", "cleanStr", "cleanTs", "cssSel", "esc", "isBackupRecordType", "uid",
  ],
  "src/db.js": [
    "dbAddCustomWod", "dbAddMeasureType", "dbAddMovement", "dbAddWodMovementTag", "dbClear", "dbClearBodyweight",
    "dbClearCustomWods", "dbClearMeasureTypes", "dbClearMeasurements", "dbClearMovements", "dbClearSettings",
    "dbClearSyncOutbox", "dbClearWodEntries", "dbClearWodMovementTags", "dbDelete", "dbDeleteBodyweight",
    "dbDeleteCustomWod", "dbDeleteMeasureType", "dbDeleteMeasurement", "dbDeleteMovementRecord", "dbDeleteWodEntry",
    "dbGetAllSettings", "dbGetSetting", "dbLoadAll", "dbLoadBodyweight", "dbLoadCustomWods", "dbLoadMeasureTypes",
    "dbLoadMeasurements", "dbLoadMovements", "dbLoadWodEntries", "dbLoadWodMovementTags", "dbPut", "dbPutBodyweight",
    "dbPutMeasurement", "dbPutSyncOutboxRow", "dbPutWodEntry", "dbSetSetting",
  ],
  "src/format.js": [
    "estimate1RM", "fmtDate", "formatDuration", "localISODate", "parseLocaleNumber", "todayISO",
  ],
  "src/sanitize.js": [
    "sanitizeBodyweight", "sanitizeCustomWod", "sanitizeEntry", "sanitizeList", "sanitizeMeasureType",
    "sanitizeMeasurement", "sanitizeMovement", "sanitizeWodEntry", "sanitizeWodMovementTag",
  ],
  "src/community/achievements.js": [
    "dismissAchievementUnlock", "loadMyAchievements", "onAchievementUnlocked", "publishAchievement",
    "renderAchievementUnlockCelebration", "renderMyAchievements", "shareAchievementUnlock", "shareEarnedAchievement",
  ],
  "src/community/auth.js": [
    "BACKUP_OPTOUT_KEY", "CLUB_NAME_HINT_TEXT", "CLUB_NAME_LABEL", "CREDENTIALS_INTRO_TEXT", "LOGIN_IDENTIFIER_LABEL",
    "LOGIN_NAME_LABEL", "PASSWORD_RULE_TEXT", "USERNAME_RULE_TEXT", "anonSignInAttempted", "backupOptedOut",
    "enableSyncIfAllowed", "ensureAnonymousSession", "liveValidateCredentialField", "loadProfile", "loadRedemption",
    "login", "maybeAutoStartBackup", "migrateLocalData", "passwordRuleError", "recoveryVerifyAttempted", "redeemCode",
    "redeemFirstOwnerToken", "refreshSession", "renderJoinProgress", "retryJoinFunnelLoad", "saveProfile",
    "setCredentials", "startSignup", "usernameRuleError", "verifyRecovery", "withCaptcha",
  ],
  "src/community/circles-sheets.js": [
    "handleCirclesAction", "openCircleSheetFor", "openMedalShareSheet", "renderCircleShareBar", "renderCircleSheet",
  ],
  "src/community/circles-ui.js": [
    "EMOJI_CHOICES", "FOUNDER_EXPLAIN_TEXT", "circlePickListHtml", "gateCard", "uiDraft", "uiMessageHtml",
  ],
  "src/community/circles.js": [
    "applySharePick", "benchmarkIsCurrent", "canInvite", "captureInviteFromUrl", "circleById", "circleIsOwner",
    "circleMemberCount", "circlesAfterSession", "closeSheet", "confirmTag", "copyFounderLink", "copyInvite",
    "createCircle", "createFounderLink", "createInvite", "currentCircle", "declineTag", "dismissShareBar",
    "ensureSectionLoaded", "feedState", "inviteFlowPending", "isPausedNow", "joinFromForm", "leaveCircle", "loadFeed",
    "loadMyCircles", "loadWeek", "logBenchmark", "openFounderSheet", "openShareSheet", "pickBenchmark",
    "postTextToCircles", "reactToPost", "reactionStateFor", "removeMember", "resetCirclesState", "saveCircleSettings",
    "savePause", "saveWeeklyTarget", "setCurrentCircle", "setSection", "setShareSetting", "shareAchievementToCircles",
    "shareFounderLink", "shareInvite", "sharePrToCircles", "toggleSharePick",
  ],
  "src/community/mfa.js": [
    "loadMfaStatus", "mfaAction", "mfaChallengeHtml", "mfaChallengeShowing", "mfaCheck", "mfaPanelHtml", "mfaResetUi",
  ],
  "src/community/notifications.js": [
    "closeNotifCenter", "communityDisplayMode", "communityHandlePushDeepLink", "communityPlatformBucket",
    "disableNotifPush", "endSessionAndForgetPush", "fetchNotifPage", "forgetDevicePushLocally", "loadMoreNotifs",
    "loadNotifPrefs", "loadNotifPushStatus", "loadNotifUnread", "markAllNotifsRead", "notifPushEnabled",
    "notifShowOlder", "openNotif", "openNotifCenter", "removeDevicePushSubscription", "renderNotifPrefsPanel",
    "renderNotificationBell", "renderNotificationCenter", "runPushSelfTest", "setNotifPref",
  ],
  "src/community/posts.js": [
    "POST_BODY_MAX", "WORKOUT_SHARE_OUTBOX_ACTION", "cleanPostBody", "closeTrainingPartners", "dismissPrPrompt",
    "findFeedPost", "loadTrainingPartners", "onPrCreated", "openTrainingPartners", "postAuthorName",
    "postDeleteViaMenu", "postMenuKeydown", "postSaveCaption", "postStartCaptionEdit", "removeOwnTrainingPartnerTag",
    "renderPostCard", "renderPostCardSkeleton", "renderPrSharePrompt", "saveTrainingPartners", "sharePrPrompt",
    "togglePostMenu", "togglePrCircle", "toggleTrainingPartnerPick", "workoutShareOutboxHandler",
    "writeWorkoutSharePost",
  ],
  "src/community/privacy.js": [
    "block", "isBlockedUser", "loadBlockedIds", "renderBlockedMembersPanel", "unblock",
  ],
  "src/community/reactions.js": [
    "closeReactors", "openReactors", "renderReactorsSheet",
  ],
  "src/community/recovery.js": [
    "RECOVERY_CODE_RE", "loadRecoveryStatus", "normalizeRecoveryCode", "recoveryAction", "recoveryFormHtml",
    "recoveryIssueAndShow", "recoveryPanelHtml", "recoveryShowHtml", "recoveryShowing", "restoreRecoveryDrafts",
  ],
  "src/community/reminders.js": [
    "reminderAction",
  ],
  "src/community/share-prompt.js": [
    "offerSharePrompt", "renderSharePromptPrefPanel", "resetSharePromptQueue", "setSharePromptsEnabled",
    "sharePromptClosed",
  ],
  "src/community/sharing.js": [
    "SHARE_ICONS", "closeSharingSheet", "handleSharingAction", "renderSharingSheet", "sharingAfterCircleJoined",
    "sharingAfterWeekLoaded", "sharingHoldInviteForInApp", "sharingInAppGateHtml", "sharingInAppHeld",
    "sharingInviteText", "sharingMaybeOfferLastWeek", "sharingPrCardButtonHtml", "sharingPreparePrCard",
    "sharingReset", "sharingWeekButtonHtml",
  ],
};

// Names a file publishes as a property of the global object (window.X = ..., or through an alias such as
// global.X = ... or circlesRoot.X = ... inside an IIFE). The test checks that the file still assigns each one.
export const PUBLISHED = {
  "src/shared/safe-helpers.js": ["brandChampionTitle", "brandName"],
  "src/progress.js": ["BoxLogProgress"],
  "src/theme.js": ["BoxLogTheme"],
  "src/community/circles-core.js": ["CirclesCore"],
  "src/community/circles-ui.js": ["renderCommunityApp", "renderHomeApp", "renderMeApp"],
  "cloud.js": ["afterRenderCommunity", "cloudStorageStatusText", "handleCommunityClick"],
};

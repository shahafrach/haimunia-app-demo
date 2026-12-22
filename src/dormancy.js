// The backup a member cannot get back. Cloud backup runs under an ANONYMOUS account, reachable
// only through this browser's refresh token: clear site data or lose the phone and the copy is
// unreachable, and since 202609070001 it is kept indefinitely. This decides the warning that
// offers a login or a download. It says "you cannot get back in", never "scheduled for deletion"
// (false since that migration).
window.HaimuniaDormancy = (function () {
  "use strict";

  // Past an evening's trial, well before a phone is replaced.
  var WARN_AFTER_DAYS = 14;

  // A recent download answers the risk until it goes stale.
  var STALE_EXPORT_DAYS = 30;

  // Levels, in escalating order:
  //   "none"   - not applicable, or nothing at stake. Render nothing.
  //   "soft"   - the existing convenience framing is right. New account, or
  //              a fresh downloaded copy exists.
  //   "urgent" - real data, aged account, no recent copy, no way back in.
  //              Say so plainly and offer the download.
  function assess(input) {
    var i = input || {};
    var no = function (reason) { return { level: "none", reason: reason }; };

    // Nothing is in the cloud, so there is nothing to be locked out of.
    if (!i.configured) return no("cloud not configured");
    if (i.optedOut) return no("backup off");
    if (!i.signedIn) return no("no session");

    // Credentials or recovery: reachable, so go quiet the moment it succeeds.
    if (!i.isAnonymous) return no("account has credentials");
    if (i.hasRecovery) return no("recovery method verified");

    // Nothing to lose.
    var entryCount = Number(i.entryCount) || 0;
    if (entryCount < 1) return no("no training data at risk");

    var ageDays = Number(i.accountAgeDays);
    if (!isFinite(ageDays)) ageDays = 0;
    if (ageDays < WARN_AFTER_DAYS) {
      return { level: "soft", reason: "account younger than " + WARN_AFTER_DAYS + " days", entryCount: entryCount };
    }

    // null/undefined: never exported (not recent); 0 is today (recent).
    var since = i.daysSinceExport;
    if (since !== null && since !== undefined && isFinite(Number(since)) && Number(since) <= STALE_EXPORT_DAYS) {
      return { level: "soft", reason: "copy downloaded " + Number(since) + " days ago", entryCount: entryCount };
    }

    return {
      level: "urgent",
      reason: "anonymous account, " + entryCount + " records, no copy",
      entryCount: entryCount,
      daysSinceExport: (since === null || since === undefined) ? null : Number(since)
    };
  }

  return {
    assess: assess,
    WARN_AFTER_DAYS: WARN_AFTER_DAYS,
    STALE_EXPORT_DAYS: STALE_EXPORT_DAYS
  };
})();

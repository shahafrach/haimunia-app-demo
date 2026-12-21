// @ts-check
"use strict";
// ---- Circles: data and actions --------------------------------------------
// The client side of the Circles RPCs (docs/circles/rpcs.md): circles, invites, day posts, feed, week,
// reactions, trained together, benchmark, target and share settings. Classic <script>, no IIFE, before
// cloud.js, shared scope read inside function bodies only. Pure rules: circles-core.js. No SQL here.

  const CIRCLES = window.CirclesCore;
  const CIRCLE_CURRENT_KEY = "haimunia-demo:currentCircle";
  const CIRCLE_SKIPS_KEY = "haimunia-demo:circleShareSkips";
  const CIRCLE_FEED_PAGE = 30;

  // ---- Reading the URL -----------------------------------------------------
  // The invite token is in the fragment (after #). It is read once at boot,
  // removed from the address bar before anything renders, held in memory only,
  // and never logged, tracked or sent anywhere except join_circle's argument.
  // A token in a query string is NOT read: a query string reaches servers and
  // their logs, which is the whole reason the token is after the #.
  function captureInviteFromUrl() {
    let token = null;
    try {
      const loc = window.location;
      token = CIRCLES.parseInviteHash(String((loc && loc.hash) || ""));
      // Inside WhatsApp, Instagram or Facebook the invite is held and the URL is
      // left exactly as it arrived: the fragment is what carries the token into
      // Safari or Chrome (sharing.js shows the steps).
      if (token && sharingHoldInviteForInApp(token)) return;
      const hadHash = !!(loc && loc.hash && loc.hash.length > 1);
      const search = String((loc && loc.search) || "");
      const legacy = /(^|[?&])invite=/.test(search);
      if (hadHash || legacy) {
        const url = new URL(loc.href);
        if (legacy) url.searchParams.delete("invite");
        if (token || (hadHash && /^#(invite|join|j)=/i.test(loc.hash))) url.hash = "";
        window.history.replaceState(null, "", url.pathname + (url.search || "") + (url.hash || ""));
      }
    } catch (e) { token = null; }
    // app.js opens the Circle tab when this is set (communityInviteFlowPending).
    if (token) state.circles.join.token = token;
  }

  // ---- Small lookups ---------------------------------------------------------
  function circleById(id) { return state.circles.list.find((c) => c.id === id) || null; }
  function currentCircle() { return circleById(state.circles.currentId) || state.circles.list[0] || null; }
  function circleIsOwner(c) { return !!(c && c.role === "owner"); }
  function circleMemberCount(id) { const m = state.circles.members[id]; return Array.isArray(m) ? m.length : null; }
  function circleName(id) { const c = circleById(id); return c ? c.name : ""; }
  function inCircles() { return state.circles.list.length > 0; }
  function setCurrentCircle(id) {
    if (!circleById(id)) return;
    state.circles.currentId = id;
    try { localStorage.setItem(CIRCLE_CURRENT_KEY, id); } catch (e) { /* private mode: the first circle is current */ }
    // The cards look their post up in state.posts.held, which always holds the
    // circle on screen.
    const f = state.circles.feed[id];
    if (f && f.loaded) syncHeldPosts(id); else state.posts.held = [];
  }
  function circlesBusy(key, on) { if (on) state.circles.busy[key] = true; else delete state.circles.busy[key]; }

  // ---- The last circle list this device saw (BL-07, club Q-79) ------------------
  // Home shows it while the session and the list are still loading, so a member opens the app to their circles,
  // never to "no circle yet". A hint only: this session's own load replaces it, and it belongs to one member
  // (cleared at sign-out, ignored for anyone else). Names and emoji of the member's own circles, nothing more.
  const HOME_CIRCLES_HINT_KEY = "haimunia-demo:homeCirclesHint";
  function saveHomeCirclesHint() {
    if (!state.user) return;
    const list = state.circles.list.map((c) => ({ id: c.id, name: c.name, emoji: c.emoji, type: c.type, role: c.role }));
    try { localStorage.setItem(HOME_CIRCLES_HINT_KEY, JSON.stringify({ u: state.user.id, list })); } catch (e) { /* a hint only */ }
  }
  function readHomeCirclesHint() {
    let hint = null;
    try { hint = JSON.parse(localStorage.getItem(HOME_CIRCLES_HINT_KEY) || "null"); } catch (e) { hint = null; }
    if (!hint || !Array.isArray(hint.list) || typeof hint.u !== "string") return null;
    if (state.user && state.user.id !== hint.u) return null;
    return hint.list.filter((c) => c && typeof c.id === "string");
  }
  function clearHomeCirclesHint() {
    try { localStorage.removeItem(HOME_CIRCLES_HINT_KEY); } catch (e) { /* nothing stored */ }
  }

  // ---- My circles ------------------------------------------------------------
  const CLUB_COLUMNS = "id,name,type,emoji,mode,benchmark_enabled,invite_policy,welcome_line,benchmark,benchmark_month,created_by";
  async function loadMyCircles() {
    if (!client || !state.user) return;
    // BL-62: only with the member's own session (auth.js memberRead).
    const uid = state.user.id;
    state.circles.loading = true;
    const res = await memberRead(() => client.from("circle_members")
      .select("club_id,role,joined_at,share_defaults,clubs(" + CLUB_COLUMNS + ")")
      .eq("user_id", uid).order("joined_at", { ascending: true }));
    if (!res || !state.user || state.user.id !== uid) { state.circles.loading = false; return; }
    const { data, error } = res;
    state.circles.loading = false;
    // A failed read must not turn "I am in three circles" into "I am in none":
    // the gate below would then send a member who is fine to the join screen.
    state.circles.loadError = !!error;
    if (error) return;
    const rows = Array.isArray(data) ? data : [];
    // The Haimunia club (type 'club') lives in the club app, not here: BOX-LOG shows couples and friends
    // only, so a member of both never sees the club with the friends UI (docs/club/research.md, C).
    state.circles.list = rows.filter((r) => r && r.clubs && r.clubs.type !== "club").map((r) => ({
      id: r.club_id, role: r.role, joined_at: r.joined_at, share_defaults: r.share_defaults || {},
      name: r.clubs.name, type: r.clubs.type, emoji: r.clubs.emoji, mode: r.clubs.mode,
      benchmark_enabled: !!r.clubs.benchmark_enabled, invite_policy: r.clubs.invite_policy,
      welcome_line: r.clubs.welcome_line || "", benchmark: r.clubs.benchmark || null,
      benchmark_month: r.clubs.benchmark_month || null, created_by: r.clubs.created_by,
    }));
    state.circles.loaded = true;
    saveHomeCirclesHint();
    let stored = "";
    try { stored = localStorage.getItem(CIRCLE_CURRENT_KEY) || ""; } catch (e) { stored = ""; }
    if (!circleById(state.circles.currentId)) state.circles.currentId = circleById(stored) ? stored : (state.circles.list[0] ? state.circles.list[0].id : "");
  }

  // The one call the session-ready paths make: circles first, then any invite
  // that was waiting for a session, then the member's own numbers.
  async function circlesAfterSession() {
    if (!client || !state.user) return;
    await loadMyCircles();
    if (state.circles.join.token && !state.circles.join.busy) await joinCircleWithToken(state.circles.join.token);
    if (inCircles()) { loadMyTarget(); loadPendingTags(); }
    rerender();
    // First open on a Sunday: last week's card, once.
    sharingMaybeOfferLastWeek();
  }

  // ---- Joining ---------------------------------------------------------------
  async function joinCircleWithToken(token) {
    const j = state.circles.join;
    if (!client || !state.user || !token || j.busy) return;
    j.busy = true;
    j.error = "";
    rerender();
    let status = "error";
    let clubId = null;
    try {
      const joined = await withStepLimit(client.rpc("join_circle", { p_token: token }), "join");
      const { data, error } = joined || {};
      if (isStepTimeout(joined)) status = "timeout";
      else if (!error && data && typeof data === "object") { status = String(data.status || "error"); clubId = data.club_id || null; }
      else if (error && isOfflineError(error)) status = "offline";
    } catch (e) { status = "offline"; }
    j.busy = false;
    j.redeemRateLimited = false;
    j.redeemTimedOut = false;
    // Not a circle invite: it may be the owner's first-circle link.
    if (status === "invalid" && typeof redeemFirstOwnerToken === "function" && await redeemFirstOwnerToken(token)) {
      j.token = "";
      j.error = "";
      setMessage("הקישור אושר, אפשר להשלים חשבון ולפתוח מעגל");
      rerender();
      return;
    }
    if (status === "invalid" && j.redeemRateLimited) status = "rate_limited";
    if (status === "invalid" && j.redeemTimedOut) status = "timeout";
    if (status === "joined" || status === "already_member") {
      j.token = "";
      j.error = "";
      if (state.circles.sheet && state.circles.sheet.kind === "join") state.circles.sheet = null;
      const firstCircle = !inCircles();
      await loadMyCircles();
      if (clubId && circleById(clubId)) setCurrentCircle(clubId);
      // A fresh anonymous account just got a bare profile from join_circle.
      if (typeof loadProfile === "function") await loadProfile();
      state.circles.section = "feed";
      loadMyTarget();
      loadPendingTags();
      j.draft = "";
      // BL-120: a new member's account step names the circle itself (renderCircleGate), so no second line.
      if (!(state.user && state.user.is_anonymous && status === "joined")) setMessage(status === "joined" ? "הצטרפתם למעגל" : CIRCLES.joinStatusText("already_member"));
      sharingAfterCircleJoined(firstCircle && status === "joined");
      return;
    }
    if (status === "timeout") {
      // BL-03: the token is kept, so "נסו שוב" is the same join again.
      j.error = SIGNIN_TIMEOUT_TEXT;
    } else if (status === "offline") {
      j.error = "אין חיבור כרגע. הקישור נשמר בדף הזה, אפשר לנסות שוב כשהחיבור חוזר.";
    } else if (status === "rate_limited") {
      // The token is kept: the attempt, not the link, was the problem.
      j.error = CIRCLES.joinStatusText("rate_limited");
    } else if (status === "error") {
      j.error = CIRCLES.joinStatusText("error");
    } else {
      // invalid / circle_full / too_many_circles: this token cannot work, so it
      // is dropped and the member is told which kind of "no" it was.
      // BL-120: the link stays in the field (a link opened from a message is written out), so the
      // member sees what was tried and can correct it instead of pasting again.
      if (!j.draft) j.draft = CIRCLES.inviteUrl(location.origin + location.pathname, token);
      j.token = "";
      j.error = CIRCLES.joinStatusText(status);
    }
    rerender();
  }
  // A pasted link or token, from the join form.
  async function joinFromForm(form) {
    const raw = String(form.elements.link.value || "");
    state.circles.join.draft = raw;
    const token = CIRCLES.extractInviteToken(raw);
    if (!token) return setFieldErrors("circleJoin", { link: "הדביקו את קישור ההזמנה כמו שקיבלתם אותו" });
    setFieldErrors("circleJoin", {});
    state.circles.join.token = token;
    // BL-120: the pasted link stays in the field until the join succeeds, so an error never empties it.
    await joinCircleWithToken(token);
  }
  function inviteFlowPending() { return !!((state.circles.join.token || sharingInAppHeld()) && !inCircles()); }
  function discardPendingInvite() { state.circles.join.token = ""; state.circles.join.error = ""; rerender(); }

  // ---- Creating and running a circle ----------------------------------------
  async function createCircle(form) {
    if (!client || !state.user || state.circles.busy.create) return;
    const type = String(form.elements.type.value || "");
    const name = cleanStr(form.elements.name.value, 80).trim();
    const emoji = cleanStr(form.elements.emoji.value, 16).trim();
    const errors = {};
    if (type !== "couple" && type !== "friends") errors.type = "בחרו סוג מעגל";
    if (!name) errors.name = "למעגל צריך שם";
    else if (name.length > 40) errors.name = "שם המעגל ארוך מדי (עד 40 תווים)";
    if (Object.keys(errors).length) return setFieldErrors("circleCreate", errors);
    circlesBusy("create", true);
    const { data, error } = await client.rpc("create_circle", { p_type: type, p_name: name, p_emoji: emoji || null });
    circlesBusy("create", false);
    if (error || !data) return setFieldErrors("circleCreate", { name: CIRCLES.circleErrorText(error, "יצירת המעגל נכשלה") });
    setFieldErrors("circleCreate", {});
    state.circles.sheet = null;
    const firstCircle = !inCircles();
    // BL-107b: the create sheet's weekly target (a failure keeps the default).
    const target = form.elements.target ? Math.floor(Number(form.elements.target.value)) : 0;
    if (target >= 1 && target <= 21) { try { await client.rpc("set_weekly_target", { p_club_id: String(data), p_target: target }); } catch (e) { /* the default 3 stands */ } }
    await loadMyCircles();
    setCurrentCircle(String(data));
    state.circles.section = "feed";
    loadMyTarget();
    setMessage("המעגל נוצר");
    sharingAfterCircleJoined(firstCircle);
  }

  async function saveCircleSettings(form) {
    const c = circleById(state.circles.sheet && state.circles.sheet.clubId);
    if (!c || !circleIsOwner(c) || state.circles.busy.settings) return;
    const name = cleanStr(form.elements.name.value, 80).trim();
    const emoji = cleanStr(form.elements.emoji.value, 16).trim();
    const welcome = cleanStr(form.elements.welcome_line.value, 200).trim();
    const errors = {};
    if (!name) errors.name = "למעגל צריך שם";
    else if (name.length > 40) errors.name = "שם המעגל ארוך מדי (עד 40 תווים)";
    if (welcome.length > 200) errors.welcome_line = "שורת הפתיחה ארוכה מדי (עד 200 תווים)";
    if (Object.keys(errors).length) return setFieldErrors("circleSettings", errors);
    const settings = {
      name: name,
      mode: form.elements.mode.value === "weekly_competition" ? "weekly_competition" : "together",
      benchmark_enabled: !!form.elements.benchmark_enabled.checked,
      invite_policy: form.elements.invite_policy.value === "any_member" ? "any_member" : "owner",
      welcome_line: welcome,
    };
    if (emoji) settings.emoji = emoji;
    circlesBusy("settings", true);
    const { error } = await client.rpc("update_circle", { p_club_id: c.id, p_settings: settings });
    circlesBusy("settings", false);
    if (error) return setFieldErrors("circleSettings", { name: CIRCLES.circleErrorText(error, "שמירת ההגדרות נכשלה") });
    setFieldErrors("circleSettings", {});
    state.circles.sheet = null;
    await loadMyCircles();
    setMessage("ההגדרות נשמרו");
  }

  // The benchmark of the month is the owner's pick from the eight named
  // benchmarks. Picking again in a new month re-stamps the month (server side).
  async function pickBenchmark(clubId, benchmarkId) {
    const c = circleById(clubId);
    if (!c || !circleIsOwner(c) || state.circles.busy.pick) return;
    const value = benchmarkId && CIRCLES.BENCHMARK_IDS.indexOf(benchmarkId) >= 0 ? benchmarkId : null;
    circlesBusy("pick", true);
    const { error } = await client.rpc("update_circle", { p_club_id: clubId, p_settings: { benchmark: value } });
    circlesBusy("pick", false);
    if (error) return setMessage(CIRCLES.circleErrorText(error, "בחירת הבנצ'מרק נכשלה"));
    await loadMyCircles();
    delete state.circles.benchmark[clubId];
    loadBenchmark(clubId);
    setMessage(value ? "הבנצ'מרק של החודש נבחר" : "הבנצ'מרק הוסר");
  }

  // ---- Invites ---------------------------------------------------------------
  // A full circle (couple 2, friends 20, circle_member_cap) makes no invite: the server says circle_full.
  const CIRCLE_CAP = { couple: 2, friends: 20 };
  function circleFull(c) { const m = state.circles.members[c.id]; return Array.isArray(m) && m.length >= (CIRCLE_CAP[c.type] || Infinity); }
  function canInvite(c) { return !!c && (circleIsOwner(c) || c.invite_policy === "any_member") && !circleFull(c); }
  function inviteLinkFor(token) {
    const base = window.location.origin + window.location.pathname;
    return CIRCLES.inviteUrl(base, token);
  }
  function inviteShortLinkFor(code) {
    const base = window.location.origin + window.location.pathname;
    return CIRCLES.inviteShortUrl(base, code);
  }
  // holder: the open gear sheet (the default), or a circle screen's own invite (screenInviteFor).
  async function createInvite(form, holder) {
    const sheet = holder || state.circles.sheet;
    const c = circleById(sheet && sheet.clubId);
    if (!c || !canInvite(c) || state.circles.busy.invite) return;
    const args = { p_club_id: c.id };
    const raw = form && form.elements && form.elements.max_uses ? String(form.elements.max_uses.value || "").trim() : "";
    if (raw) {
      const n = Math.floor(Number(raw));
      if (!isFinite(n) || n < 1 || n > 20) return setFieldErrors("circleInvite", { max_uses: "מספר בין 1 ל-20" });
      args.p_max_uses = n;
    }
    setFieldErrors("circleInvite", {});
    circlesBusy("invite", true);
    sheet.error = "";
    rerender();
    // BL-12b: the invite carries a short code (202612080001). The link is the short one, #j=CODE,
    // which a member can also type; the token is the fallback when no code came back.
    const { data, error } = await client.rpc("create_circle_invite_with_code", args);
    circlesBusy("invite", false);
    const token = data && typeof data === "object" ? String(data.token || "") : "";
    const code = data && typeof data === "object" ? String(data.code || "") : "";
    if (error || (!token && !code)) { sheet.error = CIRCLES.circleErrorText(error, "יצירת ההזמנה נכשלה"); return rerender(); }
    // The raw token and code exist exactly once, here. They are kept only in this open
    // sheet and are gone when the sheet closes.
    sheet.code = code;
    sheet.link = code ? inviteShortLinkFor(code) : inviteLinkFor(token);
    sheet.uses = args.p_max_uses || null;
    // BL-107b: the gear shows the code at once. It is kept in memory for this session (never stored),
    // so reopening the gear shows the same code instead of spending another invite of the day's 20.
    INVITE_CACHE[c.id] = { code: sheet.code, link: sheet.link, uses: sheet.uses };
    rerender();
  }
  const INVITE_CACHE = {};
  // BL-116: a circle with only me in it shows its invite on its own screen. The holder is this
  // session's, per circle; the code itself is INVITE_CACHE's, the same one the gear shows.
  const SCREEN_INVITE = {};
  function screenInviteFor(c) {
    if (!c || !canInvite(c)) return null;
    const h = SCREEN_INVITE[c.id] || (SCREEN_INVITE[c.id] = { kind: "screen", clubId: c.id, link: "", code: "", copied: false, error: "" });
    const hit = INVITE_CACHE[c.id];
    if (hit && hit.link !== h.link) { h.code = hit.code; h.link = hit.link; h.uses = hit.uses; h.copied = false; }
    return h;
  }
  window.screenInviteFor = screenInviteFor;
  /** The first time the roster says I am alone in a circle, its invite is made (once a session). */
  function prepareScreenInvite(clubId) {
    const c = circleById(clubId);
    const h = screenInviteFor(c);
    if (!h || h.link || h.tried || state.circles.busy.invite) return;
    h.tried = true;
    createInvite(null, h);
  }
  /** The gear's invite: this session's code for the circle, or a new one made now. */
  function prepareGearInvite(sheet) {
    const c = circleById(sheet && sheet.clubId);
    if (!c || !canInvite(c)) return;
    const hit = INVITE_CACHE[c.id];
    if (hit) { sheet.code = hit.code; sheet.link = hit.link; sheet.uses = hit.uses; return; }
    createInvite(null);
  }
  // Web Share needs a tap of its own: it cannot be called after the network
  // round trip above and still count as part of that tap. Copy is the fallback
  // for browsers without it (and for a refused or cancelled share).
  // The message with the link: who invites to what, and the code for an installed app on an iPhone,
  // where a link opened in Safari never reaches the app (BL-12b).
  function inviteMessage(sheet) {
    const text = sharingInviteText(circleById(sheet.clubId));
    const code = CIRCLES.formatJoinCode(sheet.code);
    return code ? text + "\nהקוד להצטרפות באפליקציה: " + code : text;
  }
  async function shareInvite(holder) {
    const sheet = holder || state.circles.sheet;
    if (!sheet || !sheet.link) return;
    const c = circleById(sheet.clubId);
    const text = inviteMessage(sheet);
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: brandName(), text: text, url: sheet.link });
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return;
        /* any other failure: fall through to copy */
      }
    }
    await copyInvite(sheet);
  }
  async function copyInvite(holder) {
    const sheet = holder || state.circles.sheet;
    if (!sheet || !sheet.link) return;
    let ok = false;
    try {
      // The message and the link, so a paste into WhatsApp says who invited to what and for how long.
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(inviteMessage(sheet) + "\n" + sheet.link); ok = true; }
    } catch (e) { ok = false; }
    sheet.copied = ok;
    sheet.error = ok ? "" : "ההעתקה לא הצליחה. אפשר להקליד את הקוד בטלפון השני, במסך ההצטרפות.";
    rerender();
  }

  // ---- The founder link ("start your own circle") -----------------------------------
  // Any member can send a friend a link that lets them sign up and make a circle
  // of their own (create_founder_invite, docs/ops/FOUNDER_LINK.md). It joins the
  // friend to nothing, and nothing the friend does reaches the sender. The link
  // exists only in the open sheet, like a circle invite.
  function openFounderSheet() {
    state.circles.sheet = { kind: "founder", link: "", copied: false, error: "" };
    rerender();
  }
  async function createFounderLink() {
    const sheet = state.circles.sheet;
    if (!sheet || sheet.kind !== "founder" || !client || !state.user || state.circles.busy.founder) return;
    circlesBusy("founder", true);
    sheet.error = "";
    rerender();
    let data = null;
    let error = null;
    try { ({ data, error } = await client.rpc("create_founder_invite")); } catch (e) { error = e; }
    circlesBusy("founder", false);
    if (error || !data) {
      sheet.error = error && isOfflineError(error) ? "אין חיבור כרגע. אפשר לנסות שוב כשהחיבור חוזר." : CIRCLES.founderErrorText(error);
      return rerender();
    }
    // The server returns the whole URL, token after #. It is shown once.
    sheet.link = String(data);
    rerender();
  }
  function founderShareText() {
    const name = state.profile && state.profile.display_name ? String(state.profile.display_name).trim() : "";
    return (name ? name + " שולח/ת לכם" : "קישור") + " להתחלת מעגל משלך ב-" + brandName() + ". הקישור תקף 7 ימים ופותח רק מעגל שלכם.";
  }
  // Web Share needs a tap of its own, so it is a button on the sheet that shows
  // the link; copy is the fallback for browsers without it and for a refusal.
  async function shareFounderLink() {
    const sheet = state.circles.sheet;
    if (!sheet || sheet.kind !== "founder" || !sheet.link) return;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: brandName(), text: founderShareText(), url: sheet.link });
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return;
      }
    }
    await copyFounderLink();
  }
  async function copyFounderLink() {
    const sheet = state.circles.sheet;
    if (!sheet || sheet.kind !== "founder" || !sheet.link) return;
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(founderShareText() + "\n" + sheet.link); ok = true; }
    } catch (e) { ok = false; }
    sheet.copied = ok;
    sheet.error = ok ? "" : "ההעתקה לא הצליחה. אפשר ללחוץ על הקישור, לסמן אותו ולהעתיק ידנית.";
    rerender();
  }

  // ---- Leaving and removing ----------------------------------------------------
  async function leaveCircle(clubId) {
    const c = circleById(clubId);
    if (!c || state.circles.busy.leave) return;
    circlesBusy("leave", true);
    const { error } = await client.rpc("leave_circle", { p_club_id: clubId });
    circlesBusy("leave", false);
    if (error) return setMessage(CIRCLES.circleErrorText(error, "העזיבה נכשלה"));
    forgetCircle(clubId);
    state.circles.sheet = null;
    await loadMyCircles();
    setMessage("עזבת את המעגל");
  }
  async function removeMember(clubId, userId) {
    const c = circleById(clubId);
    if (!c || !circleIsOwner(c) || !userId) return;
    const { error } = await client.rpc("remove_member", { p_club_id: clubId, p_user_id: userId });
    if (error) return setMessage(CIRCLES.circleErrorText(error, "ההסרה נכשלה"));
    delete state.circles.members[clubId];
    delete state.circles.week[clubId];
    delete state.circles.feed[clubId];
    delete membersTried[clubId];
    await loadMembers(clubId);
    setMessage("החבר/ה הוסר/ה מהמעגל");
  }
  function forgetCircle(clubId) {
    delete state.circles.members[clubId];
    delete state.circles.feed[clubId];
    delete state.circles.week[clubId];
    delete state.circles.benchmark[clubId];
    if (state.circles.currentId === clubId) state.circles.currentId = "";
  }

  async function loadMembers(clubId) {
    if (!client || !state.user || !clubId) return;
    const { data, error } = await client.from("circle_members")
      .select("user_id,role,joined_at,profiles(display_name,emoji)").eq("club_id", clubId).order("joined_at", { ascending: true });
    if (error) return;
    state.circles.members[clubId] = (data || []).map((r) => ({
      user_id: r.user_id, role: r.role, joined_at: r.joined_at,
      display_name: (r.profiles && r.profiles.display_name) || "", emoji: (r.profiles && r.profiles.emoji) || "🙂",
    }));
    if (state.circles.members[clubId].length === 1) prepareScreenInvite(clubId);
    rerender();
  }

  // ---- The feed --------------------------------------------------------------
  function feedState(clubId) {
    if (!state.circles.feed[clubId]) state.circles.feed[clubId] = { rows: [], done: false, loading: false, error: false, loaded: false };
    return state.circles.feed[clubId];
  }
  async function loadFeed(clubId, more) {
    if (!client || !state.user || !clubId) return;
    const f = feedState(clubId);
    if (f.loading || (more && f.done)) return;
    f.loading = true;
    f.error = false;
    rerender();
    const cursor = more && f.rows.length ? f.rows[f.rows.length - 1].published_at : null;
    const { data, error } = await client.rpc("circle_feed", { p_club_id: clubId, p_cursor: cursor, p_limit: CIRCLE_FEED_PAGE });
    f.loading = false;
    if (error) { f.error = true; return rerender(); }
    const page = Array.isArray(data) ? data : [];
    f.rows = more ? f.rows.concat(page) : page;
    f.done = page.length < CIRCLE_FEED_PAGE;
    f.loaded = true;
    seedReactionsFromRows(page);
    // Home loads every circle's first page (BL-81); only the circle on screen owns the cards.
    const onScreen = currentCircle();
    if (!onScreen || onScreen.id === clubId) syncHeldPosts(clubId);
    else {
      // Its "trained together" lines on Home need the partners of its workouts too.
      const ids = page.filter((r) => r.post_type === "POST_WORKOUT").map((r) => r.post_id);
      if (ids.length && typeof loadTrainingPartners === "function") loadTrainingPartners(ids).then(() => rerender());
    }
    rerender();
  }
  // The cards read state.posts.held (findFeedPost); it always holds the posts
  // of the circle on screen, in the order they are drawn.
  function syncHeldPosts(clubId) {
    const f = feedState(clubId);
    state.posts.held = CIRCLES.feedOrder(f.rows).map((r) => Object.assign(CIRCLES.feedPost(r), { club_id: clubId }));
    const ids = state.posts.held.filter((p) => p.post_type === "POST_WORKOUT").map((p) => p.id);
    if (ids.length && typeof loadTrainingPartners === "function") loadTrainingPartners(ids).then(() => rerender());
  }
  function seedReactionsFromRows(rows) {
    for (const r of rows) {
      const prev = state.engagement.reactions[r.post_id];
      state.engagement.reactions[r.post_id] = {
        loaded: !!(prev && prev.loaded), list: (prev && prev.list) || [],
        counts: Object.assign({}, r.reaction_counts || {}),
        mine: Array.isArray(r.my_reactions) ? r.my_reactions.slice() : [],
      };
    }
  }

  // ---- The week ---------------------------------------------------------------
  async function loadWeek(clubId) {
    if (!client || !state.user || !clubId) return;
    const w = state.circles.week[clubId] || (state.circles.week[clubId] = { rows: [], loading: false, error: false, loaded: false });
    if (w.loading) return;
    w.loading = true;
    w.error = false;
    rerender();
    const { data, error } = await client.rpc("circle_week", { p_club_id: clubId });
    w.loading = false;
    if (error) { w.error = true; return rerender(); }
    w.rows = Array.isArray(data) ? data : [];
    w.loaded = true;
    rerender();
    // Saves this week's snapshot and draws the card before the share tap.
    sharingAfterWeekLoaded(clubId);
  }

  // ---- The member's own target and pause (Me) ---------------------------------
  async function loadMyTarget() {
    if (!client || !state.user) return;
    // The target is per circle; the pause is one per person.
    const [t, p] = await Promise.all([
      client.from("circle_targets").select("club_id,weekly_target").eq("user_id", state.user.id),
      client.from("member_targets").select("paused_until").eq("user_id", state.user.id).maybeSingle(),
    ]);
    if (t.error || p.error) return;
    const targets = {};
    (t.data || []).forEach((r) => { targets[String(r.club_id)] = Number(r.weekly_target); });
    state.circles.mine.targets = targets;
    state.circles.mine.pausedUntil = p.data && p.data.paused_until ? String(p.data.paused_until) : null;
    state.circles.mine.loaded = true;
    rerender();
  }
  async function saveWeeklyTarget(clubId, value) {
    const n = Math.floor(Number(value));
    if (!client || !state.user || !circleById(clubId) || !isFinite(n) || n < 1 || n > 21) return;
    const targets = state.circles.mine.targets;
    const before = targets[clubId];
    targets[clubId] = n;
    rerender();
    const { error } = await client.rpc("set_weekly_target", { p_club_id: clubId, p_target: n });
    if (error) { if (before == null) delete targets[clubId]; else targets[clubId] = before; rerender(); return setMessage(CIRCLES.circleErrorText(error, "שמירת היעד נכשלה")); }
    setMessage("היעד השבועי נשמר");
    clearWeekCache();
  }
  function clearWeekCache() { state.circles.week = {}; }
  function pauseUntilDate(days) {
    const d = new Date(Date.now() + days * 86400000);
    return CIRCLES.jerusalemDay(d);
  }
  function isPausedNow() {
    const until = state.circles.mine.pausedUntil;
    return !!until && until >= CIRCLES.jerusalemDay(new Date());
  }
  async function savePause(days) {
    if (!client || !state.user) return;
    // "בלי הפסקה" while not paused is already the state: nothing to send.
    if (!days && !isPausedNow()) return;
    const until = days ? pauseUntilDate(days) : null;
    const { error } = await client.rpc("set_pause", { p_until: until });
    if (error) return setMessage(CIRCLES.circleErrorText(error, "שמירת ההפסקה נכשלה"));
    // The length chosen, for the segment's selected state (this session; the server keeps the date only).
    state.circles.mine.pauseChoice = until ? { until: until, days: days } : null;
    await loadMyTarget();
    clearWeekCache();
    setMessage(until ? "ההפסקה נשמרה. המעגל רואה שאת/ה בהפסקה" : "חזרתם מההפסקה");
  }

  // ---- What I share, per circle -------------------------------------------------
  async function setShareSetting(clubId, key, value) {
    const c = circleById(clubId);
    if (!c || CIRCLES.SHARE_KEYS.indexOf(key) < 0) return;
    const before = Object.assign({}, c.share_defaults);
    c.share_defaults = Object.assign({}, c.share_defaults, { [key]: !!value });
    rerender();
    const { error } = await client.rpc("set_share_defaults", { p_club_id: clubId, p_defaults: { [key]: !!value } });
    if (error) { c.share_defaults = before; rerender(); return setMessage(CIRCLES.circleErrorText(error, "השמירה נכשלה")); }
  }

  // ---- Logging is sharing -------------------------------------------------------
  // The member's workout day goes to the circles whose settings say so, the
  // moment it is saved. See circles-core.js workoutPostRow for exactly what a
  // circle may receive; this function only decides WHICH circles and writes.
  function loadSkips() {
    try { const v = JSON.parse(localStorage.getItem(CIRCLE_SKIPS_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; }
  }
  function skipsFor(day) { const v = loadSkips()[day]; return Array.isArray(v) ? v : []; }
  function setSkip(day, clubId, skipped) {
    const all = loadSkips();
    const cur = new Set(Array.isArray(all[day]) ? all[day] : []);
    if (skipped) cur.add(clubId); else cur.delete(clubId);
    if (cur.size) all[day] = Array.from(cur); else delete all[day];
    // Keep the newest 60 days; the rest were never going to matter again.
    const days = Object.keys(all).sort();
    for (const d of days.slice(0, Math.max(0, days.length - 60))) delete all[d];
    try { localStorage.setItem(CIRCLE_SKIPS_KEY, JSON.stringify(all)); } catch (e) { /* the skip lasts this session only */ }
  }

  // Which circles already hold a post for this day (mine, in circles I am in).
  async function postedCircleIds(day) {
    const { data, error } = await client.from("workout_posts").select("id,club_id,body")
      .eq("author_id", state.user.id).eq("source_record_id", "day:" + day).is("deleted_at", null);
    if (error) return null;
    return (data || []).map((r) => ({ id: r.id, club_id: r.club_id, body: r.body || "" }));
  }

  // opts.restore: an explicit re-tick, which may bring back a day post the member removed (BL-109).
  async function writeDayRows(rows, opts) {
    let queued = false;
    let failed = null;
    for (const row of rows) {
      const res = await writeWorkoutSharePost(row, opts);
      if (res.queued) queued = true;
      if (res.error) failed = res.error;
    }
    return { queued, error: failed };
  }

  // Called by app.js after a save. opts.refreshOnly: an edit, only the circles that hold the day.
  /** Day and circle pairs this device already shared ("YYYY-MM-DD|club"), so a later set is not a new share. */
  const sharedDays = new Set();
  async function postWorkoutToCircles(type, id, opts) {
    if (!client || !state.user || !state.profile || !inCircles()) return;
    const item = typeof window.communityDayItemFor === "function" ? window.communityDayItemFor(type, id) : null;
    if (!item) return;
    const refreshOnly = !!(opts && opts.refreshOnly);
    let targets;
    if (refreshOnly) {
      const posted = await postedCircleIds(item.day);
      if (!posted || !posted.length) return;
      const ids = new Set(posted.map((p) => p.club_id));
      targets = state.circles.list.filter((c) => ids.has(c.id));
    } else {
      targets = CIRCLES.defaultWorkoutCircles(state.circles.list, skipsFor(item.day));
    }
    const rows = targets.map((c) => CIRCLES.workoutPostRow(item, c, CIRCLES.effectiveDefaults(c), state.user.id)).filter(Boolean);
    if (!rows.length) return;
    // BL-122: a day is logged set by set. The circles that already hold this day get the update, but
    // only a circle this device has not shared the day to yet counts as a share (event and bar). Kept
    // in memory, not read from the server: an extra round trip before the write would widen the race
    // with the done screen's chips, which remove the day from a circle.
    const fresh = rows.filter((r) => !sharedDays.has(item.day + "|" + r.club_id));
    const result = await writeDayRows(rows);
    if (result.error) {
      setMessage(failText("שיתוף האימון נכשל", result.error));
      return;
    }
    if (refreshOnly) return;
    for (const r of rows) sharedDays.add(item.day + "|" + r.club_id);
    if (!fresh.length) return;
    const sent = fresh.map((r) => circleName(r.club_id)).filter(Boolean);
    track(A.WORKOUT_SHARED, { source_type: type, circles: fresh.length });
    // BL-103: the done screen is up for this save and already says where it goes.
    if (opts && opts.quiet) return;
    showShareBar({ day: item.day, title: item.lines.length === 1 ? item.lines[0].title : "האימון", names: sent, queued: result.queued });
  }
  window.postWorkoutToCircles = postWorkoutToCircles;
  // The ids of the member's circles, for the rest of the app and for tests.
  window.communityCircleIds = function () { return state.circles.list.map((c) => c.id); };
  // Re-read the member's circles after something changed elsewhere.
  window.circlesReload = async function () { await loadMyCircles(); rerender(); };

  // A deleted set changes the day: the circles that hold it get the shorter
  // summary, or lose the post when nothing is left.
  // Returns the ids of the circles whose day post it removed (BL-151: the undo puts exactly those back).
  async function refreshWorkoutDayInCircles(day) {
    if (!client || !state.user || !inCircles()) return [];
    const summary = typeof window.communityDaySummary === "function" ? window.communityDaySummary(day) : null;
    const posted = await postedCircleIds(day);
    if (!posted || !posted.length) return [];
    if (!summary || !summary.lines.length) {
      const removed = [];
      for (const p of posted) {
        const { error } = await client.rpc("post_delete", { post_id: p.id });
        if (!error) removed.push(p.club_id);
      }
      return removed;
    }
    const ids = new Set(posted.map((p) => p.club_id));
    const rows = state.circles.list.filter((c) => ids.has(c.id))
      .map((c) => CIRCLES.workoutPostRow(summary, c, CIRCLES.effectiveDefaults(c), state.user.id)).filter(Boolean);
    if (rows.length) await writeDayRows(rows);
    return [];
  }
  window.refreshWorkoutDayInCircles = refreshWorkoutDayInCircles;
  // BL-151 (QA P2-3): the undo of a delete. The circles that still hold the day get the fuller
  // summary; the circles whose post the delete removed (removedIds) get it back, through the owner's
  // own restore (day_post_restore, an explicit act like BL-109's re-tick). No other circle is touched.
  async function restoreWorkoutDayInCircles(day, removedIds) {
    if (!client || !state.user || !inCircles()) return;
    await refreshWorkoutDayInCircles(day);
    const ids = new Set(Array.isArray(removedIds) ? removedIds : []);
    if (!ids.size) return;
    const summary = typeof window.communityDaySummary === "function" ? window.communityDaySummary(day) : null;
    if (!summary || !summary.lines.length) return;
    const rows = state.circles.list.filter((c) => ids.has(c.id))
      .map((c) => CIRCLES.workoutPostRow(summary, c, CIRCLES.effectiveDefaults(c), state.user.id)).filter(Boolean);
    if (!rows.length) return;
    const result = await writeDayRows(rows, { restore: true });
    if (result.error) setMessage(failText("שיתוף האימון נכשל", result.error));
  }
  window.restoreWorkoutDayInCircles = restoreWorkoutDayInCircles;

  // The confirmation bar after a save, and the per-workout control.
  let shareBarTimer = null;
  function showShareBar(info) {
    state.circles.shareBar = info;
    if (shareBarTimer) clearTimeout(shareBarTimer);
    shareBarTimer = setTimeout(() => { shareBarTimer = null; if (state.circles.shareBar === info) { state.circles.shareBar = null; rerender(); } }, 12000);
    rerender();
  }
  function dismissShareBar() { state.circles.shareBar = null; rerender(); }

  // The circles-for-this-workout sheet: opened from the bar, or from a day's
  // share icon in Calendar and Progress.
  async function openShareSheet(day) {
    if (!day || !inCircles()) return;
    state.circles.shareBar = null;
    const sheet = { kind: "share", day: day, picked: null, loading: true, saving: false, error: "", posted: [], body: "", bodyStart: "" };
    state.circles.sheet = sheet;
    rerender();
    const posted = client && state.user ? await postedCircleIds(day) : null;
    if (state.circles.sheet !== sheet) return;
    sheet.loading = false;
    sheet.posted = posted || [];
    // BL-31: the line already on the day fills the field.
    const had = sheet.posted.find((p) => p.body);
    sheet.body = sheet.bodyStart = had ? had.body : "";
    const have = new Set(sheet.posted.map((p) => p.club_id));
    // Ticked: where the day already is, or where the member's settings would send it.
    const auto = new Set(CIRCLES.defaultWorkoutCircles(state.circles.list, skipsFor(day)).map((c) => c.id));
    sheet.picked = state.circles.list.filter((c) => (posted ? have.has(c.id) : auto.has(c.id))).map((c) => c.id);
    rerender();
  }
  function toggleSharePick(clubId) {
    const s = state.circles.sheet;
    if (!s || s.kind !== "share" || !s.picked) return;
    const at = s.picked.indexOf(clubId);
    if (at >= 0) s.picked.splice(at, 1); else s.picked.push(clubId);
    rerender();
  }
  const SHARE_LINE_MAX = 140;
  window.communityShareLineMax = SHARE_LINE_MAX;
  async function applySharePick() {
    const s = state.circles.sheet;
    if (!s || s.kind !== "share" || s.saving || !s.picked) return;
    const summary = typeof window.communityDaySummary === "function" ? window.communityDaySummary(s.day) : null;
    if (!summary || !summary.lines.length) { s.error = "לא נמצא אימון ביום הזה במכשיר"; return rerender(); }
    s.saving = true;
    s.error = "";
    rerender();
    const have = new Map(s.posted.map((p) => [p.club_id, p.id]));
    const want = new Set(s.picked);
    const adds = state.circles.list.filter((c) => want.has(c.id));
    // A circle the member ticks by hand gets the workout even where its
    // defaults would not: they asked for this one. Weights still follow
    // show_weights, which is never overridden.
    const rows = adds.map((c) => CIRCLES.workoutPostRow(summary, c, Object.assign({}, CIRCLES.effectiveDefaults(c), { share_workouts: true }), state.user.id)).filter(Boolean);
    // BL-31: the line rides on each picked circle's day post; emptied removes it.
    const line = cleanPostBody(s.body).slice(0, SHARE_LINE_MAX);
    if (line || line !== cleanPostBody(s.bodyStart)) for (const r of rows) r.body = line || null;
    let problem = null;
    const written = await writeDayRows(rows, { restore: true });
    if (written.error) problem = written.error;
    for (const c of state.circles.list) {
      if (want.has(c.id)) { setSkip(s.day, c.id, false); continue; }
      setSkip(s.day, c.id, true);
      const postId = have.get(c.id);
      if (postId) {
        const { error } = await client.rpc("post_delete", { post_id: postId });
        if (error) problem = error;
      }
    }
    s.saving = false;
    if (problem) { s.error = failText("השינוי לא הושלם", problem); return rerender(); }
    state.circles.sheet = null;
    setMessage(written.queued ? "האימון יישלח למעגלים כשהחיבור יחזור" : "השיתוף עודכן");
    for (const c of state.circles.list) delete state.circles.feed[c.id];
    clearWeekCache();
  }
  window.openCircleShareSheet = openShareSheet;

  // ---- The done screen's circle pick (BL-103): postWorkoutToCircles()'s rule.
  // Circles ticked by hand here stay ticked for the day, even where the circle's settings would not send it.
  const doneForced = {};
  // Circles ticked by hand where the DAY could not be written (a day post the member removed
  // earlier stays removed: the chip never restores it, BL-109 decision (b); or the write failed): the
  // record still goes there. A failed day write must not take the record's tick with it
  // (03-privacy: friends unticked for the squat, ticked again for the deadlift, nothing sent).
  const doneRecordOnly = {};
  const DAY_REMOVED_TEXT = (name) => "האימון של היום הוסר מ\u2068" + name + "\u2069 קודם ולא יחזור מכאן. שיא יגיע לשם. להחזרת האימון: סמל השיתוף של היום ביומן.";
  // withPr: a record rides on the same chips, so a circle that takes records starts ticked too
  // (the old PR prompt's default), unless the member moved it out for this day.
  window.communityDoneCircles = function (day, withPr) {
    if (!client || !state.user || !inCircles() || !day) return [];
    const skips = skipsFor(day);
    const auto = new Set(CIRCLES.defaultWorkoutCircles(state.circles.list, skips).map((c) => c.id));
    if (withPr) for (const c of state.circles.list) if (!skips.includes(c.id) && CIRCLES.effectiveDefaults(c).share_prs) auto.add(c.id);
    for (const id of doneForced[day] || []) if (!skips.includes(id) || (withPr && doneRecordOnly[day] && doneRecordOnly[day].has(id))) auto.add(id);
    const forced = doneForced[day] || new Set();
    return state.circles.list.map((c) => ({ id: c.id, name: c.name, emoji: c.emoji || "", on: auto.has(c.id),
      // A record goes where the circle takes records, or where the member ticked it by hand.
      takesPr: CIRCLES.effectiveDefaults(c).share_prs || forced.has(c.id),
      // BL-109: ticked, but the day was removed from this circle earlier: only the record goes there.
      recordOnly: !!(doneRecordOnly[day] && doneRecordOnly[day].has(c.id)) }));
  };
  // isOn: what the chip showed before the tap.
  window.communityDoneToggle = async function (day, clubId, isOn) {
    const c = circleById(clubId);
    if (!client || !state.user || !c || !day) return;
    const on = typeof isOn === "boolean" ? isOn : CIRCLES.defaultWorkoutCircles(state.circles.list, skipsFor(day)).some((x) => x.id === clubId);
    const forced = doneForced[day] || (doneForced[day] = new Set());
    const recordOnly = doneRecordOnly[day] || (doneRecordOnly[day] = new Set());
    recordOnly.delete(clubId);
    if (on) {
      forced.delete(clubId);
      setSkip(day, clubId, true);
      const posted = await postedCircleIds(day);
      const mine = (posted || []).find((x) => x.club_id === clubId);
      if (mine) { const { error } = await client.rpc("post_delete", { post_id: mine.id }); if (error) { setSkip(day, clubId, false); setMessage(failText("השינוי לא הושלם", error)); } }
    } else {
      forced.add(clubId);
      setSkip(day, clubId, false);
      const summary = typeof window.communityDaySummary === "function" ? window.communityDaySummary(day) : null;
      const row = summary && summary.lines.length ? CIRCLES.workoutPostRow(summary, c, Object.assign({}, CIRCLES.effectiveDefaults(c), { share_workouts: true }), state.user.id) : null;
      // BL-109, decision (b): the chip never restores a day the member removed from this circle. A
      // tick here means "show this record", not "bring the whole day back" (03-privacy: friends
      // unticked for the squat must not see the squat when ticked for the deadlift). The share sheet
      // restores; this sends the record only, and says so.
      if (row) {
        const res = await writeDayRows([row]);
        if (res.error) {
          setSkip(day, clubId, true);
          recordOnly.add(clubId);
          if (String(res.error.code || "") === "42501") setMessage(DAY_REMOVED_TEXT(c.name));
          else setMessage(failText("השינוי לא הושלם", res.error));
        }
      }
    }
    delete state.circles.feed[clubId];
  };

  // ---- A PR to the circles that take PRs ----------------------------------------
  // pr_share is one call per circle. p_weight is present only where the member
  // chose to show weights in that circle (circles-core.js prShareArgs).
  async function sharePrToCircles(record, clubIds, note) {
    const results = { sent: 0, queued: 0, failed: 0, error: null };
    // BL-151 (QA P1-1): the one door to pr_share. A set deleted or undone since it was held is not a record.
    const rid = record && String(record.record_id || record.id || "");
    if (typeof window.haimuniaRecordAlive === "function" && !window.haimuniaRecordAlive(rid)) return results;
    for (const id of clubIds) {
      const c = circleById(id);
      const args = c ? CIRCLES.prShareArgs(record, c, note) : null;
      if (!args) continue;
      const { queued, data, error } = await communityRpc("pr_share", args);
      if (error || (!queued && !data)) { results.failed++; results.error = error || results.error; continue; }
      if (queued) results.queued++; else { results.sent++; emitPostCreated(data, "POST_PR"); }
    }
    return results;
  }
  // The product bus hears about every post that landed (a queued one has no id
  // yet, so it is not announced until it does).
  function emitPostCreated(postId, postType) {
    if (!postId || !window.HaimuniaEvents || !window.PRODUCT_EVENTS || !window.PRODUCT_EVENTS.POST_CREATED) return;
    try { window.HaimuniaEvents.emit(window.PRODUCT_EVENTS.POST_CREATED, { post_id: postId, post_type: postType }); } catch (e) { /* the bus is optional */ }
  }
  async function shareAchievementToCircles(memberAchievementId, clubIds, caption) {
    const results = { sent: 0, queued: 0, failed: 0, error: null };
    for (const id of clubIds) {
      if (!circleById(id)) continue;
      const { queued, data, error } = await communityRpc("ach_share", { p_club_id: id, member_achievement_id: memberAchievementId, caption: caption || "" });
      if (error || (!queued && !data)) { results.failed++; results.error = error || results.error; continue; }
      if (queued) results.queued++; else { results.sent++; emitPostCreated(data, "POST_ACHIEVEMENT"); }
    }
    return results;
  }
  async function postTextToCircles(clubIds, body) {
    const results = { sent: 0, queued: 0, failed: 0, error: null };
    for (const id of clubIds) {
      if (!circleById(id)) continue;
      const { queued, data, error } = await communityRpc("post_create", { p_club_id: id, body: body });
      if (error || (!queued && !data)) { results.failed++; results.error = error || results.error; continue; }
      if (queued) results.queued++; else { results.sent++; emitPostCreated(data, "POST_TEXT"); }
    }
    return results;
  }

  // ---- Reactions: three kinds ------------------------------------------------------
  // Optimistic: the pill flips at once. A second tap while the first is in flight is the undo: the
  // calls settle to the member's last wish, and a failure puts back what the server holds, out loud.
  const circleReactionBusy = {};
  const reactionWish = {};
  function setReactionMine(postId, kind, on) {
    const r = reactionStateFor(postId);
    const had = r.mine.indexOf(kind) >= 0;
    if (had === on) return;
    r.counts[kind] = Math.max(0, Number(r.counts[kind] || 0) + (on ? 1 : -1));
    r.mine = on ? r.mine.concat(kind) : r.mine.filter((k) => k !== kind);
    state.engagement.reactions[postId] = r;
  }
  async function reactToPost(postId, kind) {
    if (!state.user || !postId || CIRCLES.REACTION_KINDS.indexOf(kind) < 0) return;
    const key = postId + ":" + kind;
    const want = reactionStateFor(postId).mine.indexOf(kind) < 0;
    setReactionMine(postId, kind, want);
    reactionWish[key] = want;
    state.engagement.reactionError = null;
    rerender();
    if (circleReactionBusy[key]) return;
    circleReactionBusy[key] = true;
    let held = !want;
    while (reactionWish[key] !== held) {
      const { queued, error } = await communityRpc("toggle_reaction", { p_post_id: postId, p_kind: kind });
      if (error) {
        setReactionMine(postId, kind, held);
        state.engagement.reactionError = postId;
        setMessage(error.message === "rate_limited" ? "יותר מדי לחיצות, נסו שוב בעוד כמה דקות" : "לא ניתן היה להגיב כרגע");
        break;
      }
      held = !held;
      if (queued) await refreshOutboxState();
      else if (held && window.HaimuniaEvents && window.PRODUCT_EVENTS && window.PRODUCT_EVENTS.REACTION_CREATED) {
        try { window.HaimuniaEvents.emit(window.PRODUCT_EVENTS.REACTION_CREATED, { post_id: postId }); } catch (e) { /* the bus is optional */ }
      }
    }
    circleReactionBusy[key] = false;
    rerender();
  }

  // ---- Trained together --------------------------------------------------------------
  // Tagging (post_tag_training_partners, in posts.js) creates a PENDING tag. The
  // tagged member sees it here and confirms, or says it was not so.
  async function loadPendingTags() {
    if (!client || !state.user) return;
    const { data, error } = await client.from("post_training_partners")
      .select("post_id,club_id,tagged_by,created_at").eq("tagged_user_id", state.user.id).is("confirmed_at", null).order("created_at", { ascending: false }).limit(20);
    if (error) return;
    const tags = data || [];
    if (!tags.length) { state.circles.pendingTags = []; return rerender(); }
    const byIds = Array.from(new Set(tags.map((t) => t.tagged_by).filter(Boolean)));
    const postIds = tags.map((t) => t.post_id);
    const [people, posts] = await Promise.all([
      byIds.length ? client.from("profiles").select("id,display_name,emoji").in("id", byIds) : Promise.resolve({ data: [] }),
      client.from("workout_posts").select("id,occurred_on,title").in("id", postIds),
    ]);
    const nameOf = new Map((people.data || []).map((p) => [p.id, p]));
    const postOf = new Map((posts.data || []).map((p) => [p.id, p]));
    state.circles.pendingTags = tags.map((t) => ({
      post_id: t.post_id, club_id: t.club_id,
      by: (nameOf.get(t.tagged_by) || {}).display_name || "חבר/ה",
      emoji: (nameOf.get(t.tagged_by) || {}).emoji || "🙂",
      day: (postOf.get(t.post_id) || {}).occurred_on || "",
    }));
    rerender();
  }
  async function confirmTag(postId) {
    if (!postId || state.circles.busy["tag:" + postId]) return;
    circlesBusy("tag:" + postId, true);
    const { error } = await client.rpc("confirm_trained_together", { p_post_id: postId });
    circlesBusy("tag:" + postId, false);
    if (error) return setMessage(CIRCLES.circleErrorText(error, "האישור נכשל"));
    state.circles.pendingTags = state.circles.pendingTags.filter((t) => t.post_id !== postId);
    clearWeekCache();
    setMessage("האימון המשותף נספר לשבוע שלכם");
  }
  async function declineTag(postId) {
    if (!postId) return;
    const { error } = await client.rpc("post_training_partner_remove", { p_post_id: postId });
    if (error) return setMessage(CIRCLES.circleErrorText(error, "ההסרה נכשלה"));
    state.circles.pendingTags = state.circles.pendingTags.filter((t) => t.post_id !== postId);
    rerender();
  }

  // ---- Benchmark of the month ----------------------------------------------------------
  function benchmarkIsCurrent(c) {
    return !!(c && c.benchmark_enabled && c.benchmark && c.benchmark_month === CIRCLES.benchmarkMonth(new Date()));
  }
  async function loadBenchmark(clubId) {
    const c = circleById(clubId);
    if (!client || !state.user || !c) return;
    const b = state.circles.benchmark[clubId] || (state.circles.benchmark[clubId] = { rows: [], loading: false, error: false, loaded: false });
    if (!benchmarkIsCurrent(c)) { b.rows = []; b.loaded = true; return rerender(); }
    if (b.loading) return;
    b.loading = true;
    b.error = false;
    rerender();
    // The database decides what comes back: others' rows only if mine exists.
    const { data, error } = await client.from("benchmark_results")
      .select("user_id,result,rx_or_scaled,created_at,profiles(display_name,emoji)")
      .eq("club_id", clubId).eq("benchmark", c.benchmark).eq("month", c.benchmark_month).order("created_at", { ascending: true });
    b.loading = false;
    if (error) { b.error = true; return rerender(); }
    b.rows = (data || []).map((r) => ({
      user_id: r.user_id, result: r.result, rx_or_scaled: r.rx_or_scaled,
      name: (r.profiles && r.profiles.display_name) || "חבר/ה", emoji: (r.profiles && r.profiles.emoji) || "🙂",
    }));
    b.loaded = true;
    rerender();
  }
  async function logBenchmark(form) {
    const c = currentCircle();
    if (!c || !benchmarkIsCurrent(c) || !state.user || state.circles.busy.bench) return;
    const result = cleanStr(form.elements.result.value, 40).trim();
    const level = form.elements.level.value === "scaled" ? "scaled" : "rx";
    if (!result) return setFieldErrors("circleBenchmark", { result: "כתבו את התוצאה (זמן, סבבים או משקל)" });
    setFieldErrors("circleBenchmark", {});
    circlesBusy("bench", true);
    const { error } = await client.from("benchmark_results").upsert({
      club_id: c.id, user_id: state.user.id, benchmark: c.benchmark, month: c.benchmark_month, result: result, rx_or_scaled: level,
    }, { onConflict: "club_id,user_id,benchmark,month" });
    circlesBusy("bench", false);
    if (error) return setFieldErrors("circleBenchmark", { result: "השמירה נכשלה. אולי הבנצ'מרק של החודש התחלף." });
    await loadBenchmark(c.id);
    setMessage("התוצאה נשמרה. עכשיו אפשר לראות את התוצאות של האחרים");
  }

  // ---- Sheets ---------------------------------------------------------------------------
  function openSheet(sheet) { state.circles.sheet = sheet; rerender(); }
  function closeSheet() { state.circles.sheet = null; rerender(); }
  function setSection(name) {
    state.circles.section = name;
    const c = currentCircle();
    if (c) { ensureSectionLoaded(c.id); if (name === "feed" && feedState(c.id).loaded) syncHeldPosts(c.id); }
    rerender();
  }
  // Loads what the section on screen needs, once. A failed load is not
  // retried by a render (that would be a loop); the retry button is.
  const membersTried = {};
  function ensureSectionLoaded(clubId, opts) {
    if (!clubId || !client || !state.user) return;
    // מעגלים (BL-105): the feed (with "השבוע שלנו"), the week and the month's challenge.
    const f = state.circles.feed[clubId];
    const w = state.circles.week[clubId];
    const b = state.circles.benchmark[clubId];
    if (!(f && (f.loaded || f.loading || f.error))) loadFeed(clubId);
    if (!(w && (w.loaded || w.loading || w.error))) loadWeek(clubId);
    if (benchmarkIsCurrent(circleById(clubId)) && !(b && (b.loaded || b.loading || b.error))) loadBenchmark(clubId);
    // The member count in the header and the roster come from the same read.
    // Picking a circle reads its roster again (BL-10R): a partner who joined after this phone first
    // read it was missing from "השבוע שלנו" until a reload (e2e 03-privacy, noa-couple-feed).
    if (opts && opts.freshMembers) { membersTried[clubId] = true; loadMembers(clubId); }
    else if (!state.circles.members[clubId] && !membersTried[clubId]) { membersTried[clubId] = true; loadMembers(clubId); }
  }
  function reactionStateFor(postId) {
    const r = state.engagement.reactions[postId];
    if (r) return { loaded: !!r.loaded, list: r.list || [], counts: Object.assign({}, r.counts || {}), mine: Array.isArray(r.mine) ? r.mine.slice() : [] };
    // Nothing has been tapped or loaded for this post yet: what circle_feed (or
    // whoever handed the post to the screen) said about it.
    const post = typeof findFeedPost === "function" ? findFeedPost(postId) : null;
    return { loaded: false, list: [], counts: Object.assign({}, (post && post.reaction_counts) || {}), mine: post && Array.isArray(post.my_reactions) ? post.my_reactions.slice() : [] };
  }

  // Drops everything a signed-out device must not keep about the last member.
  function resetCirclesState() {
    const c = state.circles;
    c.loaded = false; c.loading = false; c.loadError = false; c.list = []; c.currentId = "";
    c.section = "feed"; c.members = {}; c.feed = {}; c.week = {}; c.benchmark = {};
    c.mine = { targets: {}, pausedUntil: null, loaded: false };
    c.pendingTags = []; c.sheet = null; c.shareBar = null; c.busy = {};
    c.join.busy = false; c.join.error = "";
  }

// ---------- IndexedDB ----------
// A name of its own: an earlier sibling app once shared this origin (history: git log).
const DB_NAME = "haimunia-demo-db", STORE = "entries", MOVSTORE = "movements", WODSTORE = "wodEntries", CUSTOMWODSTORE = "customWods", BWSTORE = "bodyweight", SETTINGSTORE = "settings", MEASTYPESTORE = "measureTypes", MEASSTORE = "measurements", OUTBOXSTORE = "syncOutbox", WODTAGSTORE = "wodMovementTags",
      // The community write queue, an ordered event queue (src/outbox.js).
      COMMOUTBOXSTORE = "communityOutbox",
      // BL-63: delete wins. One tombstone per locally deleted record, keyed
      // `${recordType}:${id}`, written in the SAME transaction as the delete
      // itself, so no reader (this tab or another on the same origin) ever
      // sees the record gone without its tombstone. See dbTombstone() below.
      DELSTORE = "deletions";
let _dbPromise = null;
// Live bug hunt (2026-09-11): an idle connection in another tab blocked a schema bump forever
// ("טוען את היומן שלך…"). Every connection closes when a newer version wants in (onversionchange);
// onblocked is a defensive log.
function openDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    // v10 adds communityOutbox, v11 deletions (BL-63). onupgradeneeded is
    // guarded per store, so an existing database gains the new store and
    // keeps every other one.
    const req = indexedDB.open(DB_NAME, 11);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(MOVSTORE)) db.createObjectStore(MOVSTORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(WODSTORE)) db.createObjectStore(WODSTORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(CUSTOMWODSTORE)) db.createObjectStore(CUSTOMWODSTORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(BWSTORE)) db.createObjectStore(BWSTORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(SETTINGSTORE)) db.createObjectStore(SETTINGSTORE, { keyPath: "key" });
      if (!db.objectStoreNames.contains(MEASTYPESTORE)) db.createObjectStore(MEASTYPESTORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(MEASSTORE)) db.createObjectStore(MEASSTORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(OUTBOXSTORE)) db.createObjectStore(OUTBOXSTORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(WODTAGSTORE)) db.createObjectStore(WODTAGSTORE, { keyPath: "name" });
      if (!db.objectStoreNames.contains(COMMOUTBOXSTORE)) db.createObjectStore(COMMOUTBOXSTORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(DELSTORE)) db.createObjectStore(DELSTORE, { keyPath: "key" });
    };
    req.onblocked = () => { try { console.warn("IndexedDB open blocked by another open connection (see src/db.js openDB)"); } catch (e) {} };
    req.onsuccess = () => {
      const db = req.result;
      // Step aside for a newer version opened elsewhere (another tab, or a
      // future reload of this same tab after a deploy) instead of holding
      // this connection open and blocking it indefinitely.
      db.onversionchange = () => { db.close(); _dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { _dbPromise = null; reject(req.error); };
  });
  return _dbPromise;
}
async function dbClearStore(name) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, "readwrite");
    tx.objectStore(name).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
// Settings live in IndexedDB alongside everything else. userName is the only
// PII in the app and previously sat in localStorage, which "clear all data"
// never touched.
async function dbGetSetting(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(SETTINGSTORE, "readonly").objectStore(SETTINGSTORE).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error);
  });
}
// BL-124: the boot reads about a dozen settings before the first render. One transaction with
// one get() per key, instead of a transaction each. Resolves a Map of key -> value (null when
// absent, the same as dbGetSetting).
async function dbGetSettings(keys) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SETTINGSTORE, "readonly");
    const store = tx.objectStore(SETTINGSTORE);
    const out = new Map();
    for (const key of keys) {
      const req = store.get(key);
      req.onsuccess = () => out.set(key, req.result ? req.result.value : null);
    }
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
async function dbSetSetting(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SETTINGSTORE, "readwrite");
    tx.objectStore(SETTINGSTORE).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
function dbClearSettings() { return dbClearStore(SETTINGSTORE); }
// Live bug hunt, round 9 (2026-09-11): buildBackupPayload() needs every
// sessionNote:<date> row to include real training notes in a backup - there
// was no way to read them in bulk, only one date at a time via
// dbGetSetting(). Returns the raw {key, value} rows; the caller filters for
// the prefix it wants.
async function dbGetAllSettings() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(SETTINGSTORE, "readonly").objectStore(SETTINGSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbLoadMovements() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MOVSTORE, "readonly");
    const req = tx.objectStore(MOVSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbAddMovement(m) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MOVSTORE, "readwrite");
    tx.objectStore(MOVSTORE).put(m);
    tx.oncomplete = () => { queueSyncRecord("movement", m); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
function dbClearMovements() { return dbClearStore(MOVSTORE); }
async function dbLoadWodMovementTags() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(WODTAGSTORE, "readonly").objectStore(WODTAGSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbAddWodMovementTag(t) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(WODTAGSTORE, "readwrite");
    tx.objectStore(WODTAGSTORE).put(t);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
function dbClearWodMovementTags() { return dbClearStore(WODTAGSTORE); }
async function dbLoadWodEntries() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(WODSTORE, "readonly");
    const req = tx.objectStore(WODSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbPutWodEntry(entry) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(WODSTORE, "readwrite");
    tx.objectStore(WODSTORE).put(entry);
    tx.oncomplete = () => { queueSyncRecord("wod_entry", entry); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
async function dbDeleteWodEntry(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([WODSTORE, DELSTORE], "readwrite");
    tx.objectStore(WODSTORE).delete(id);
    dbTombstone(tx, "wod_entry", id);
    tx.oncomplete = () => { queueSyncRecord("wod_entry", { id }, true); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
function dbClearWodEntries() { return dbClearStore(WODSTORE); }
async function dbLoadCustomWods() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CUSTOMWODSTORE, "readonly");
    const req = tx.objectStore(CUSTOMWODSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbAddCustomWod(w) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CUSTOMWODSTORE, "readwrite");
    tx.objectStore(CUSTOMWODSTORE).put(w);
    tx.oncomplete = () => { queueSyncRecord("custom_wod", w); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
function dbClearCustomWods() { return dbClearStore(CUSTOMWODSTORE); }
async function dbLoadBodyweight() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BWSTORE, "readonly");
    const req = tx.objectStore(BWSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbPutBodyweight(entry) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BWSTORE, "readwrite");
    tx.objectStore(BWSTORE).put(entry);
    tx.oncomplete = () => { queueSyncRecord("bodyweight", entry); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
async function dbDeleteBodyweight(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([BWSTORE, DELSTORE], "readwrite");
    tx.objectStore(BWSTORE).delete(id);
    dbTombstone(tx, "bodyweight", id);
    tx.oncomplete = () => { queueSyncRecord("bodyweight", { id }, true); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
function dbClearBodyweight() { return dbClearStore(BWSTORE); }
async function dbLoadMeasureTypes() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(MEASTYPESTORE, "readonly").objectStore(MEASTYPESTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbAddMeasureType(t) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEASTYPESTORE, "readwrite");
    tx.objectStore(MEASTYPESTORE).put(t);
    tx.oncomplete = () => { queueSyncRecord("measure_type", t); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
async function dbDeleteMeasureType(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([MEASTYPESTORE, DELSTORE], "readwrite");
    tx.objectStore(MEASTYPESTORE).delete(id);
    dbTombstone(tx, "measure_type", id);
    tx.oncomplete = () => { queueSyncRecord("measure_type", { id }, true); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
function dbClearMeasureTypes() { return dbClearStore(MEASTYPESTORE); }
async function dbLoadMeasurements() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(MEASSTORE, "readonly").objectStore(MEASSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbPutMeasurement(m) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEASSTORE, "readwrite");
    tx.objectStore(MEASSTORE).put(m);
    tx.oncomplete = () => { queueSyncRecord("measurement", m); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
async function dbDeleteMeasurement(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([MEASSTORE, DELSTORE], "readwrite");
    tx.objectStore(MEASSTORE).delete(id);
    dbTombstone(tx, "measurement", id);
    tx.oncomplete = () => { queueSyncRecord("measurement", { id }, true); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
function dbClearMeasurements() { return dbClearStore(MEASSTORE); }
async function dbLoadAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbPut(entry) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(entry);
    tx.oncomplete = () => { queueSyncRecord("strength_entry", entry); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
async function dbDelete(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE, DELSTORE], "readwrite");
    tx.objectStore(STORE).delete(id);
    dbTombstone(tx, "strength_entry", id);
    tx.oncomplete = () => { queueSyncRecord("strength_entry", { id }, true); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}
function dbClear() { return dbClearStore(STORE); }
async function dbPutSyncOutboxRow(row) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OUTBOXSTORE, "readwrite");
    tx.objectStore(OUTBOXSTORE).put(row);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
async function dbLoadSyncOutbox() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(OUTBOXSTORE, "readonly").objectStore(OUTBOXSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbDeleteSyncOutbox(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OUTBOXSTORE, "readwrite");
    tx.objectStore(OUTBOXSTORE).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
// "מחיקת כל הנתונים" clears the outbox too, or deleted records would sync back (history: git log).
function dbClearSyncOutbox() { return dbClearStore(OUTBOXSTORE); }
// The community write queue (src/outbox.js). Same three-call shape as the
// private_records outbox above, against its own store.
async function dbPutCommunityOutboxRow(row) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(COMMOUTBOXSTORE, "readwrite");
    tx.objectStore(COMMOUTBOXSTORE).put(row);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
async function dbLoadCommunityOutbox() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(COMMOUTBOXSTORE, "readonly").objectStore(COMMOUTBOXSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function dbDeleteCommunityOutbox(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(COMMOUTBOXSTORE, "readwrite");
    tx.objectStore(COMMOUTBOXSTORE).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
async function dbDeleteMovementRecord(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([MOVSTORE, DELSTORE], "readwrite");
    tx.objectStore(MOVSTORE).delete(id);
    dbTombstone(tx, "movement", id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
async function dbDeleteCustomWod(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([CUSTOMWODSTORE, DELSTORE], "readwrite");
    tx.objectStore(CUSTOMWODSTORE).delete(id);
    dbTombstone(tx, "custom_wod", id);
    tx.oncomplete = () => { queueSyncRecord("custom_wod", { id }, true); resolve(); };
    tx.onerror = () => reject(tx.error);
  });
}

// tech P2-3: a page of pulled rows in ONE transaction, with no outbox echo. Each write is
// { type, id, record } or a delete { type, id, deletedAt } that keeps its tombstone (BL-143).
const REMOTE_STORES = { movement: MOVSTORE, custom_wod: CUSTOMWODSTORE, strength_entry: STORE, wod_entry: WODSTORE, bodyweight: BWSTORE, measure_type: MEASTYPESTORE, measurement: MEASSTORE };
async function dbApplyRemoteBatch(writes) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...new Set(writes.map((w) => REMOTE_STORES[w.type]))].concat(DELSTORE), "readwrite");
    for (const w of writes) {
      const store = tx.objectStore(REMOTE_STORES[w.type]);
      if (w.record) store.put(w.record);
      else { store.delete(w.id); tx.objectStore(DELSTORE).put({ key: deletionKey(w.type, w.id), type: w.type, id: w.id, deletedAt: isFinite(w.deletedAt) ? w.deletedAt : Date.now() }); }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
// tech P1-1: the live log (records, tombstones, the log's settings) moves to the settings row
// parkAs, and the log parked under restoreFrom, if any, takes its place. One transaction, so a log
// is never half moved. Outbox rows with no owner are stamped with the parked log's owner.
const LOG_STORES = [STORE, MOVSTORE, WODSTORE, CUSTOMWODSTORE, BWSTORE, MEASTYPESTORE, MEASSTORE, DELSTORE, WODTAGSTORE];
async function dbSwapLog(owner, parkAs, restoreFrom, isLogSetting) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(LOG_STORES.concat(SETTINGSTORE, OUTBOXSTORE), "readwrite");
    const set = tx.objectStore(SETTINGSTORE), box = tx.objectStore(OUTBOXSTORE);
    const parked = { stores: {}, settings: [] };
    for (const name of LOG_STORES) {
      const s = tx.objectStore(name);
      s.getAll().onsuccess = (e) => { parked.stores[name] = e.target.result; s.clear(); };
    }
    box.getAll().onsuccess = (e) => { for (const r of e.target.result) if (!r.userId) box.put({ ...r, userId: owner }); };
    set.getAll().onsuccess = (e) => {
      let back = null;
      for (const row of e.target.result) {
        if (row.key === restoreFrom) back = row.value;
        else if (isLogSetting(row.key)) { parked.settings.push(row); set.delete(row.key); }
      }
      if (back) {
        for (const name of LOG_STORES) for (const r of back.stores[name] || []) tx.objectStore(name).put(r);
        for (const row of back.settings || []) set.put(row);
        set.delete(restoreFrom);
      }
      set.put({ key: parkAs, value: parked });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

// ---------- Tombstones (BL-63: delete wins) ----------
// A record deleted on this device keeps a tombstone { key, type, id,
// deletedAt } for 90 days. Edit open, edit save and applyRemotePrivateRecord
// (app.js) refuse an undeleted copy whose last change is not newer than it, so
// a stale copy (another tab's memory, an older server row on pull) never
// recreates the record. Undo-delete removes the tombstone before it re-puts.
const DELETION_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
function deletionKey(type, id) { return `${type}:${id}`; }
// Called inside the delete's own transaction, never on its own.
function dbTombstone(tx, type, id) {
  tx.objectStore(DELSTORE).put({ key: deletionKey(type, id), type, id, deletedAt: Date.now() });
}
async function dbGetDeletion(type, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(DELSTORE, "readonly").objectStore(DELSTORE).get(deletionKey(type, id));
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function dbRemoveDeletion(type, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DELSTORE, "readwrite");
    tx.objectStore(DELSTORE).delete(deletionKey(type, id));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function dbLoadDeletions() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(DELSTORE, "readonly").objectStore(DELSTORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
// BL-143: a delete pulled from the server keeps the time it was made, not the time it arrived, so an
// edit made in between (on another device) still wins as it does on the server.
async function dbStampDeletion(type, id, deletedAt) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DELSTORE, "readwrite");
    tx.objectStore(DELSTORE).put({ key: deletionKey(type, id), type, id, deletedAt });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
// Drops tombstones older than 90 days. Returns how many it removed.
async function dbPruneDeletions(now = Date.now()) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DELSTORE, "readwrite");
    const store = tx.objectStore(DELSTORE);
    let removed = 0;
    const req = store.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      const t = c.value && c.value.deletedAt;
      if (!(typeof t === "number" && isFinite(t)) || now - t > DELETION_KEEP_MS) { c.delete(); removed++; }
      c.continue();
    };
    tx.oncomplete = () => resolve(removed);
    tx.onerror = () => reject(tx.error);
  });
}
function dbClearDeletions() { return dbClearStore(DELSTORE); }

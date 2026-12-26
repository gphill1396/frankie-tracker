/**
 * Pup Log API. Paste this into the Google Sheet's Extensions > Apps Script,
 * then Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 *
 * The website talks to this script with POST requests whose body is JSON:
 *   { action, pin, ...payload }
 * Every request must carry the PIN stored on the Settings tab.
 */

// 2: edits can name just the fields that changed, so two phones never overwrite each other's.
var API_VERSION = 2;

var LOG_SHEET = 'Log';
var DOGS_SHEET = 'Dogs';
var SETTINGS_SHEET = 'Settings';
var COMMENTS_SHEET = 'Comments';
var TYPES_SHEET = 'Types';
var PHOTO_FOLDER = 'Pup Log photos';

var COLS = ['id', 'timestamp', 'dog', 'type', 'detail', 'consistency', 'location', 'amount',
  'level', 'duration_min', 'flags', 'notes', 'logged_by', 'created_at', 'updated_at', 'photo'];
var DATE_COLS = { timestamp: true, created_at: true, updated_at: true };
var NUM_COLS = { consistency: true, duration_min: true };

var DOG_COLS = ['name', 'birthday', 'breed', 'sex', 'color', 'weight_lbs', 'food', 'meal_amount',
  'meals_per_day', 'potty_interval_min', 'meds', 'vet', 'notes', 'photo'];
var COMMENT_COLS = ['id', 'entry_id', 'timestamp', 'author', 'text'];
var TYPE_COLS = ['label', 'emoji', 'category'];

var TYPES = ['pee', 'poop', 'accident', 'vomit', 'meal', 'water', 'treat', 'activity', 'sleep', 'wake',
  'care', 'meds', 'weight', 'temp', 'hazard', 'note', 'custom'];

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (!p.action) return out_({ ok: true, app: 'Pup Log API', hint: 'Use POST from the website.' });
  return handle_(p);
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return out_({ ok: false, error: 'bad_json' });
  }
  return handle_(body);
}

function handle_(req) {
  try {
    var ss = SpreadsheetApp.getActive();
    var settings = readSettings_(ss);
    if (!settings.pin || String(req.pin || '') !== String(settings.pin)) {
      return out_({ ok: false, error: 'bad_pin' });
    }
    var result;
    switch (req.action) {
      case 'bootstrap':
        result = {
          dogs: readDogs_(ss),
          people: peopleList_(settings),
          entries: readEntries_(ss),
          comments: readComments_(ss),
          types: readTypes_(ss),
          sheetUrl: ss.getUrl()
        };
        break;
      case 'list':
        result = { entries: readEntries_(ss), comments: readComments_(ss) };
        break;
      case 'add':
        result = withLock_(function () { return { entries: addEntries_(ss, req.entries || []) }; });
        break;
      case 'update':
        result = withLock_(function () { return { entry: updateEntry_(ss, req.entry, req.fields, req.op) }; });
        break;
      case 'delete':
        result = withLock_(function () { return { deleted: deleteEntry_(ss, req.id) }; });
        break;
      case 'addComment':
        result = withLock_(function () { return { comment: addComment_(ss, req.comment) }; });
        break;
      case 'deleteComment':
        result = withLock_(function () { return { deleted: deleteComment_(ss, req.id) }; });
        break;
      case 'uploadPhoto':
        result = { id: uploadPhoto_(req.data, req.name) };
        break;
      case 'saveDog':
        result = withLock_(function () { return { dogs: saveDog_(ss, req.dog, req.originalName, req.fields) }; });
        break;
      case 'savePeople':
        result = withLock_(function () { return { people: savePeople_(ss, req.people, req.base) }; });
        break;
      case 'saveTypes':
        result = withLock_(function () { return { types: saveTypes_(ss, req.types || [], req.base) }; });
        break;
      default:
        return out_({ ok: false, error: 'unknown_action' });
    }
    result.ok = true;
    result.api = API_VERSION;
    result.serverTime = new Date().toISOString();
    return out_(result);
  } catch (err) {
    return out_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------- helpers ---------- */

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    try {
      // Sheets holds writes back until the script ends. Without this, the next phone in line can
      // read the Log before this write lands, pick the same empty row, and one entry is lost.
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
}

function sheet_(ss, name, header) {
  var sh = ss.getSheetByName(name);
  if (!sh && header) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(2, 1, sh.getMaxRows() - 1, header.length).setNumberFormat('@');
  }
  if (!sh) throw new Error('Missing tab: ' + name);
  if (header) ensureHeader_(sh, header);
  return sh;
}

/* Small things to remember between requests (kept with the script, not in the Sheet). */
function recall_(key, fallback) {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(key)) || fallback; } catch (e) { return fallback; }
}
function remember_(key, value) { PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(value)); }

/** A phone that never heard back sends its entry again. If someone deleted it in between, it must stay deleted. */
function noteDeleted_(id) {
  if (!id) return;
  var ids = recall_('DELETED_IDS', []).filter(function (x) { return x !== String(id); });
  ids.push(String(id));
  remember_('DELETED_IDS', ids.slice(-180));
}
function wasDeleted_(id) { return recall_('DELETED_IDS', []).indexOf(String(id)) >= 0; }

/** An entry logged under a dog's old name, before that phone heard about the new one, belongs to the renamed dog. */
function currentDog_(ss, name) {
  var map = recall_('DOG_RENAMES', {});
  if (!name || !map[name]) return name;
  var names = readDogs_(ss).map(function (d) { return d.name; });
  for (var i = 0; i < 10 && names.indexOf(name) < 0 && map[name]; i++) name = map[name];
  return name;
}

/** Adds header columns that are missing (for example after an upgrade adds a column). */
function ensureHeader_(sh, header) {
  var width = Math.max(sh.getLastColumn(), 1);
  var have = sh.getRange(1, 1, 1, width).getValues()[0].map(String);
  for (var i = 0; i < header.length; i++) {
    if (i >= have.length || have[i] === '') {
      if (i >= sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), i - sh.getMaxColumns() + 1);
      sh.getRange(1, i + 1).setValue(header[i]);
    }
  }
}

function readSettings_(ss) {
  var sh = sheet_(ss, SETTINGS_SHEET);
  var last = sh.getLastRow();
  var out = {};
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, 2).getValues().forEach(function (r) {
    if (r[0] !== '') out[String(r[0]).trim()] = String(r[1]).trim();
  });
  return out;
}

function peopleList_(settings) {
  return String(settings.people || 'Grant,Cass').split(',').map(function (s) { return s.trim(); }).filter(String);
}

/**
 * Applies one phone's change to a short list without undoing the other phone's.
 * base = the list that phone was looking at, next = what it wants, current = what's in the Sheet now.
 */
function mergeList_(current, base, next, keyOf) {
  if (!base) return next;
  var has = function (list, k) { return list.some(function (x) { return keyOf(x) === k; }); };
  // This phone's order first, minus what the other phone removed; then what the other phone added.
  return next.filter(function (x) { return !has(base, keyOf(x)) || has(current, keyOf(x)); })
    .concat(current.filter(function (x) { return !has(base, keyOf(x)) && !has(next, keyOf(x)); }));
}

function savePeople_(ss, people, base) {
  var list = mergeList_(peopleList_(readSettings_(ss)), base, people || [], function (s) { return String(s).trim(); })
    .map(function (s) { return safeText_(String(s).trim()); }).filter(String);
  if (!list.length) throw new Error('Need at least one person');
  var sh = sheet_(ss, SETTINGS_SHEET);
  var keys = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 1).getValues();
  for (var i = 0; i < keys.length; i++) {
    if (String(keys[i][0]).trim() === 'people') {
      sh.getRange(i + 1, 2).setValue(list.join(','));
      return list;
    }
  }
  sh.appendRow(['people', list.join(','), 'Who can be picked as the person logging an entry']);
  return list;
}

function readRows_(sh, width) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, width).getValues();
}

function readDogs_(ss) {
  var sh = sheet_(ss, DOGS_SHEET, DOG_COLS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  return sh.getRange(2, 1, last - 1, header.length).getDisplayValues()
    .filter(function (r) { return r[0] !== ''; })
    .map(function (r) {
      var d = {};
      header.forEach(function (h, i) { if (h) d[h] = r[i]; });
      return d;
    });
}

function saveDog_(ss, dog, originalName, fields) {
  if (!dog || !dog.name) throw new Error('Dog needs a name');
  var sh = sheet_(ss, DOGS_SHEET, DOG_COLS);
  var row = DOG_COLS.map(function (c) { return safeText_(dog[c] == null ? '' : String(dog[c])); });
  var last = sh.getLastRow();
  var names = last >= 2 ? sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  var taken = names.indexOf(String(dog.name));
  var idx = originalName ? names.indexOf(String(originalName)) : -1;
  // The rename did work, but the phone never heard back and tried again.
  if (originalName && idx < 0 && taken >= 0 && recall_('DOG_RENAMES', {})[originalName] === dog.name) idx = taken;
  if (taken >= 0 && taken !== idx) throw new Error('dog_exists');
  if (originalName && idx < 0) throw new Error('dog_missing');
  if (idx >= 0) {
    if (fields) {
      // Only touch what was edited; the rest may have changed on the other phone.
      DOG_COLS.forEach(function (c, i) { if (fields.indexOf(c) >= 0) sh.getRange(idx + 2, i + 1).setValue(row[i]); });
    } else {
      sh.getRange(idx + 2, 1, 1, row.length).setValues([row]);
    }
    if (originalName && originalName !== dog.name) {
      var map = recall_('DOG_RENAMES', {});
      map[originalName] = dog.name;
      delete map[dog.name];
      remember_('DOG_RENAMES', map);
      renameDogInLog_(ss, originalName, dog.name);
    }
  } else {
    sh.appendRow(row);
  }
  return readDogs_(ss);
}

function renameDogInLog_(ss, from, to) {
  var sh = sheet_(ss, LOG_SHEET);
  var last = sh.getLastRow();
  if (last < 2) return;
  var rng = sh.getRange(2, 3, last - 1, 1);
  var vals = rng.getValues().map(function (r) { return [String(r[0]) === from ? to : r[0]]; });
  rng.setValues(vals);
}

function readEntries_(ss) {
  var sh = sheet_(ss, LOG_SHEET, COLS);
  var rows = readRows_(sh, COLS.length);
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r[0] === '' || r[0] == null) continue;
    var e = {};
    for (var c = 0; c < COLS.length; c++) {
      var key = COLS[c];
      var v = r[c];
      if (DATE_COLS[key]) e[key] = v instanceof Date ? v.toISOString() : (v ? String(v) : '');
      else if (NUM_COLS[key]) e[key] = v === '' || v == null || isNaN(Number(v)) ? '' : Number(v);
      else e[key] = v == null ? '' : String(v);
    }
    out.push(e);
  }
  return out;
}

function safeText_(s) {
  s = String(s == null ? '' : s);
  return /^[=+@]/.test(s) ? "'" + s : s;
}

function toRow_(e, createdAt) {
  var now = new Date();
  if (!e || !e.id) throw new Error('Entry needs an id');
  if (TYPES.indexOf(e.type) < 0) throw new Error('Unknown type: ' + e.type);
  var ts = new Date(e.timestamp);
  if (isNaN(ts.getTime())) throw new Error('Bad timestamp');
  return COLS.map(function (key) {
    if (key === 'timestamp') return ts;
    if (key === 'created_at') return createdAt || now;
    if (key === 'updated_at') return now;
    var v = e[key];
    if (NUM_COLS[key]) return v === '' || v == null || isNaN(Number(v)) ? '' : Number(v);
    return safeText_(v);
  });
}

function findRow_(sh, id) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var hit = sh.getRange(2, 1, last - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  return hit ? hit.getRow() : -1;
}

function appendRows_(sh, rows, width) {
  var last = sh.getLastRow();
  var need = last + rows.length - sh.getMaxRows();
  if (need > 0) sh.insertRowsAfter(sh.getMaxRows(), need + 200);
  sh.getRange(last + 1, 1, rows.length, width).setValues(rows);
}

function addEntries_(ss, entries) {
  var sh = sheet_(ss, LOG_SHEET, COLS);
  var existing = {};
  readRows_(sh, 1).forEach(function (r) { existing[String(r[0])] = true; });
  var fresh = entries.filter(function (e) { return e && e.id && !existing[String(e.id)] && !wasDeleted_(e.id); });
  fresh.forEach(function (e) { e.dog = currentDog_(ss, e.dog); });
  if (!fresh.length) return [];
  appendRows_(sh, fresh.map(function (e) { return toRow_(e, null); }), COLS.length);
  return fresh.map(function (e) { return e.id; });
}

function updateEntry_(ss, e, fields, op) {
  var sh = sheet_(ss, LOG_SHEET, COLS);
  var row = findRow_(sh, e && e.id);
  if (row < 0) {
    // Someone deleted it while this edit was on its way. Don't bring it back.
    if (fields) return null;
    addEntries_(ss, [e]);
    return e;
  }
  if (fields) {
    // Already made, but the phone never heard back. Making it again could undo a newer edit.
    if (op && recall_('EDIT_IDS', []).indexOf(op) >= 0) return e;
    // Only touch what was edited; the rest may have changed on the other phone.
    e.dog = currentDog_(ss, e.dog);
    var next = toRow_(e, null);
    COLS.forEach(function (key, i) {
      if (key === 'updated_at' || (key !== 'id' && key !== 'created_at' && fields.indexOf(key) >= 0)) sh.getRange(row, i + 1).setValue(next[i]);
    });
    if (op) remember_('EDIT_IDS', recall_('EDIT_IDS', []).concat(String(op)).slice(-180));
    return e;
  }
  var created = sh.getRange(row, COLS.indexOf('created_at') + 1).getValue();
  sh.getRange(row, 1, 1, COLS.length).setValues([toRow_(e, created || null)]);
  return e;
}

function deleteEntry_(ss, id) {
  var sh = sheet_(ss, LOG_SHEET, COLS);
  noteDeleted_(id);
  var row = findRow_(sh, id);
  if (row < 0) return false;
  sh.deleteRow(row);
  return true;
}

/* ---------- comments ---------- */

function readComments_(ss) {
  var sh = sheet_(ss, COMMENTS_SHEET, COMMENT_COLS);
  return readRows_(sh, COMMENT_COLS.length).filter(function (r) { return r[0] !== ''; }).map(function (r) {
    return {
      id: String(r[0]), entry_id: String(r[1]),
      timestamp: r[2] instanceof Date ? r[2].toISOString() : String(r[2]),
      author: String(r[3]), text: String(r[4])
    };
  });
}

function addComment_(ss, c) {
  if (!c || !c.id || !c.entry_id || !c.text) throw new Error('Comment needs id, entry_id and text');
  var sh = sheet_(ss, COMMENTS_SHEET, COMMENT_COLS);
  if (findRow_(sh, c.id) > 0 || wasDeleted_(c.id)) return c;
  var ts = new Date(c.timestamp || new Date());
  appendRows_(sh, [[c.id, c.entry_id, ts, safeText_(c.author), safeText_(c.text)]], COMMENT_COLS.length);
  return c;
}

function deleteComment_(ss, id) {
  var sh = sheet_(ss, COMMENTS_SHEET, COMMENT_COLS);
  noteDeleted_(id);
  var row = findRow_(sh, id);
  if (row < 0) return false;
  sh.deleteRow(row);
  return true;
}

/* ---------- custom types ---------- */

function readTypes_(ss) {
  var sh = sheet_(ss, TYPES_SHEET, TYPE_COLS);
  return readRows_(sh, TYPE_COLS.length).filter(function (r) { return r[0] !== ''; }).map(function (r) {
    return { label: String(r[0]), emoji: String(r[1] || '⭐'), category: String(r[2] || 'Care') };
  });
}

function saveTypes_(ss, types, base) {
  types = mergeList_(readTypes_(ss), base, types, function (t) { return t && t.label; });
  var sh = sheet_(ss, TYPES_SHEET, TYPE_COLS);
  var last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, TYPE_COLS.length).clearContent();
  var rows = types.filter(function (t) { return t && t.label; }).map(function (t) {
    return [safeText_(t.label), safeText_(t.emoji || '⭐'), safeText_(t.category || 'Care')];
  });
  if (rows.length) appendRows_(sh, rows, TYPE_COLS.length);
  return readTypes_(ss);
}

/* ---------- photos ---------- */

function photoFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('PHOTO_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* folder was deleted; make a new one */ }
  }
  var folder = DriveApp.createFolder(PHOTO_FOLDER);
  props.setProperty('PHOTO_FOLDER_ID', folder.getId());
  return folder;
}

function uploadPhoto_(data, name) {
  if (!data) throw new Error('No photo data');
  var b64 = String(data).replace(/^data:image\/\w+;base64,/, '');
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', name || ('photo-' + Date.now() + '.jpg'));
  var file = photoFolder_().createFile(blob);
  // Anyone with the exact link can view, so the app can show the picture without a Google sign-in.
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getId();
}

/** Run once from the editor to approve permissions and check the setup. */
function testSetup() {
  var ss = SpreadsheetApp.getActive();
  Logger.log('Settings PIN set: ' + Boolean(readSettings_(ss).pin));
  Logger.log('Dogs: ' + readDogs_(ss).map(function (d) { return d.name; }).join(', '));
  Logger.log('Entries: ' + readEntries_(ss).length + ', comments: ' + readComments_(ss).length);
  Logger.log('Photo folder: ' + photoFolder_().getUrl());
}

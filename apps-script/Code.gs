/**
 * Pup Log API. Paste this into the Google Sheet's Extensions > Apps Script,
 * then Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 *
 * The website talks to this script with POST requests whose body is JSON:
 *   { action, pin, ...payload }
 * Every request must carry the PIN stored on the Settings tab.
 */

var LOG_SHEET = 'Log';
var DOGS_SHEET = 'Dogs';
var SETTINGS_SHEET = 'Settings';

var COLS = ['id', 'timestamp', 'dog', 'type', 'detail', 'consistency', 'location', 'amount',
  'level', 'duration_min', 'flags', 'notes', 'logged_by', 'created_at', 'updated_at'];
var DATE_COLS = { timestamp: true, created_at: true, updated_at: true };
var NUM_COLS = { consistency: true, duration_min: true };

var DOG_COLS = ['name', 'birthday', 'breed', 'sex', 'color', 'weight_lbs', 'food', 'meal_amount',
  'meals_per_day', 'potty_interval_min', 'meds', 'vet', 'notes'];

var TYPES = ['pee', 'poop', 'accident', 'meal', 'water', 'treat', 'activity', 'sleep', 'meds', 'weight', 'note'];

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
          sheetUrl: ss.getUrl()
        };
        break;
      case 'list':
        result = { entries: readEntries_(ss) };
        break;
      case 'add':
        result = withLock_(function () { return { entries: addEntries_(ss, req.entries || []) }; });
        break;
      case 'update':
        result = withLock_(function () { return { entry: updateEntry_(ss, req.entry) }; });
        break;
      case 'delete':
        result = withLock_(function () { return { deleted: deleteEntry_(ss, req.id) }; });
        break;
      case 'saveDog':
        result = withLock_(function () { return { dogs: saveDog_(ss, req.dog, req.originalName) }; });
        break;
      case 'savePeople':
        result = withLock_(function () { return { people: savePeople_(ss, req.people) }; });
        break;
      default:
        return out_({ ok: false, error: 'unknown_action' });
    }
    result.ok = true;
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
    lock.releaseLock();
  }
}

function sheet_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('Missing tab: ' + name);
  return sh;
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

function savePeople_(ss, people) {
  var list = (people || []).map(function (s) { return safeText_(String(s).trim()); }).filter(String);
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

function readDogs_(ss) {
  var sh = sheet_(ss, DOGS_SHEET);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  return sh.getRange(2, 1, last - 1, header.length).getDisplayValues()
    .filter(function (r) { return r[0] !== ''; })
    .map(function (r) {
      var d = {};
      header.forEach(function (h, i) { d[h] = r[i]; });
      return d;
    });
}

function saveDog_(ss, dog, originalName) {
  if (!dog || !dog.name) throw new Error('Dog needs a name');
  var sh = sheet_(ss, DOGS_SHEET);
  var row = DOG_COLS.map(function (c) { return safeText_(dog[c] == null ? '' : String(dog[c])); });
  var last = sh.getLastRow();
  var names = last >= 2 ? sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  var idx = names.indexOf(String(originalName || dog.name));
  if (idx >= 0) {
    sh.getRange(idx + 2, 1, 1, row.length).setValues([row]);
    if (originalName && originalName !== dog.name) renameDogInLog_(ss, originalName, dog.name);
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
  var sh = sheet_(ss, LOG_SHEET);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var rows = sh.getRange(2, 1, last - 1, COLS.length).getValues();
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

function addEntries_(ss, entries) {
  var sh = sheet_(ss, LOG_SHEET);
  var last = sh.getLastRow();
  var existing = {};
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { existing[String(r[0])] = true; });
  }
  var fresh = entries.filter(function (e) { return e && e.id && !existing[String(e.id)]; });
  if (!fresh.length) return [];
  var rows = fresh.map(function (e) { return toRow_(e, null); });
  var need = last + rows.length - sh.getMaxRows();
  if (need > 0) sh.insertRowsAfter(sh.getMaxRows(), need + 200);
  sh.getRange(last + 1, 1, rows.length, COLS.length).setValues(rows);
  return fresh.map(function (e) { return e.id; });
}

function updateEntry_(ss, e) {
  var sh = sheet_(ss, LOG_SHEET);
  var row = findRow_(sh, e && e.id);
  if (row < 0) {
    addEntries_(ss, [e]);
    return e;
  }
  var created = sh.getRange(row, COLS.indexOf('created_at') + 1).getValue();
  sh.getRange(row, 1, 1, COLS.length).setValues([toRow_(e, created || null)]);
  return e;
}

function deleteEntry_(ss, id) {
  var sh = sheet_(ss, LOG_SHEET);
  var row = findRow_(sh, id);
  if (row < 0) return false;
  sh.deleteRow(row);
  return true;
}

/** Run once from the editor to approve permissions and check the setup. */
function testSetup() {
  var ss = SpreadsheetApp.getActive();
  Logger.log('Settings PIN set: ' + Boolean(readSettings_(ss).pin));
  Logger.log('Dogs: ' + readDogs_(ss).map(function (d) { return d.name; }).join(', '));
  Logger.log('Entries: ' + readEntries_(ss).length);
}

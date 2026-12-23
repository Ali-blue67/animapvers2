/**
 * DLSU-D Pathfinder - Digital Logbook (Google Apps Script)
 *
 * Paste this whole file into the Apps Script editor of your Google Sheet
 * (Extensions > Apps Script), then follow logbook/SETUP.md.
 *
 * What it does
 *   1. setup()  - run ONCE by hand: writes the six headings in row 1 (A1:F1),
 *                 sets the sheet clock to Philippine time and formats the columns.
 *   2. doPost() - the website (through the Cloudflare Worker) calls this every time a
 *                 visitor answers Yes / No. It adds ONE row:
 *
 *   Initial Position | Selected Destination | Task Initiation | Task Completion | Overall Task Time | Accuracy
 *
 * The Overall Task Time cell is a real spreadsheet formula (Task Completion - Task Initiation),
 * so Google Sheets itself does the subtraction.
 */

var TIME_ZONE = 'Asia/Manila';            // Philippine Standard Time, UTC+08:00 (no daylight saving)
var HEADERS = ['Initial Position', 'Selected Destination', 'Task Initiation', 'Task Completion', 'Overall Task Time', 'Accuracy'];
var DATE_FORMAT = 'yyyy-mm-dd hh:mm:ss';  // how the two time columns are shown
var DURATION_FORMAT = '[h]:mm:ss';        // how the Overall Task Time column is shown
var MAX_REMEMBERED_IDS = 300;             // how many recent record ids we remember (duplicate protection)

/** Run this ONE time from the editor (select "setup" and press Run). */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TIME_ZONE);   // every date in this file now uses UTC+08:00
  var sheet = ss.getSheets()[0];
  sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  sheet.getRange('A:B').setNumberFormat('@');
  sheet.getRange('C:D').setNumberFormat(DATE_FORMAT);
  sheet.getRange('E:E').setNumberFormat(DURATION_FORMAT);
  sheet.setColumnWidth(1, 220);
  sheet.setColumnWidth(2, 260);
  sheet.setColumnWidth(3, 160);
  sheet.setColumnWidth(4, 160);
  sheet.setColumnWidth(5, 130);
  sheet.setColumnWidth(6, 90);
  // Make sure a secret exists. Change it in Project Settings > Script properties (name: TOKEN).
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN')) props.setProperty('TOKEN', Utilities.getUuid());
  Logger.log('Done. Your secret TOKEN is: ' + props.getProperty('TOKEN'));
}

/** Google calls this when the Worker sends a POST request to the web-app link. */
function doPost(e) {
  var lock = LockService.getScriptLock();   // two visitors finishing at the same second must not overwrite each other
  lock.waitLock(20000);
  try {
    var data = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    if (!data || data.token !== props.getProperty('TOKEN')) return reply_({ ok: false, error: 'bad token' });

    var rec = cleanRecord_(data);
    if (!rec) return reply_({ ok: false, error: 'bad record' });

    // Duplicate protection: if the website retries after a bad connection, do not add the row twice.
    var seen = JSON.parse(props.getProperty('SEEN_IDS') || '[]');
    if (seen.indexOf(rec.id) !== -1) return reply_({ ok: true, duplicate: true });

    appendRow_(rec);

    seen.push(rec.id);
    if (seen.length > MAX_REMEMBERED_IDS) seen = seen.slice(seen.length - MAX_REMEMBERED_IDS);
    props.setProperty('SEEN_IDS', JSON.stringify(seen));
    return reply_({ ok: true });
  } catch (err) {
    return reply_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/** Opening the web-app link in a browser just shows that it is alive. */
function doGet() {
  return reply_({ ok: true, service: 'DLSU-D Pathfinder logbook' });
}

/** Checks and tidies one record. Returns null if anything is wrong. */
function cleanRecord_(d) {
  var start = Number(d.startMs);
  var end = Number(d.endMs);
  var accuracy = d.accuracy === 'Yes' || d.accuracy === 'No' ? d.accuracy : null;
  if (!isFinite(start) || !isFinite(end) || end < start || !accuracy || !d.id) return null;
  return {
    id: String(d.id).slice(0, 80),
    from: safeText_(d.from),
    to: safeText_(d.to),
    start: new Date(start),                 // a real date/time, shown in Philippine time by the sheet
    end: new Date(end),
    accuracy: accuracy,
  };
}

/** Keeps the text short. (The two text columns are formatted as plain text, so "=1+1" can never run as a formula.) */
function safeText_(value) {
  return String(value == null ? '' : value).slice(0, 150);
}

/** Writes the row on the first empty line under the headings. */
function appendRow_(rec) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  ensureHeaders_(sheet);
  var row = lastUsedRow_(sheet) + 1;                      // first empty row (row 2 for the very first task)
  sheet.getRange(row, 1, 1, 2).setNumberFormat('@');       // '@' = plain text
  sheet.getRange(row, 1, 1, 6).setValues([[rec.from, rec.to, rec.start, rec.end, '', rec.accuracy]]);
  sheet.getRange(row, 5).setFormulaR1C1('=RC[-1]-RC[-2]'); // Overall Task Time = Task Completion - Task Initiation
  sheet.getRange(row, 3, 1, 2).setNumberFormat(DATE_FORMAT);
  sheet.getRange(row, 5).setNumberFormat(DURATION_FORMAT);
}

/** If the headings were deleted by accident, put them back so the table still starts at A1. */
function ensureHeaders_(sheet) {
  var current = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0].join('|');
  if (current !== HEADERS.join('|')) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  }
}

/** Last row that has something in columns A-F (so other notes far below or beside do not matter). */
function lastUsedRow_(sheet) {
  var last = sheet.getLastRow();
  if (last < 1) return 1;
  var values = sheet.getRange(1, 1, last, HEADERS.length).getValues();
  for (var i = values.length - 1; i >= 0; i--) {
    if (values[i].join('') !== '') return i + 1;
  }
  return 1;
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

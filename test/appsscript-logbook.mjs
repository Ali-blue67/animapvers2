// Runs logbook/Code.gs against a tiny fake Google Sheet to check the logic.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const grid = {}; // "r,c" -> value
const formats = {}; const formulas = {};
let tz = null; let frozen = 0;
const key = (r, c) => `${r},${c}`;
function range(r, c, nr = 1, nc = 1) {
  return {
    getValues() { return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => grid[key(r + i, c + j)] ?? '')); },
    setValues(v) { v.forEach((row, i) => row.forEach((x, j) => { grid[key(r + i, c + j)] = x; })); return this; },
    setFontWeight() { return this; },
    setNumberFormat(f) { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) formats[key(r + i, c + j)] = f; return this; },
    setFormulaR1C1(f) { formulas[key(r, c)] = f; return this; },
  };
}
const sheet = {
  getRange(a, b, c, d) {
    if (typeof a === 'string') return { setNumberFormat() { return this; } };
    return range(a, b, c, d);
  },
  getLastRow() { return Math.max(0, ...Object.keys(grid).map((k) => Number(k.split(',')[0]))); },
  setFrozenRows(n) { frozen = n; },
  setColumnWidth() {},
};
const props = {};
const ctx = {
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ setSpreadsheetTimeZone: (z) => { tz = z; }, getSheets: () => [sheet] }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Utilities: { getUuid: () => 'generated-uuid' },
  Logger: { log() {} },
  JSON, Date, Number, String, isFinite,
};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../logbook/Code.gs', import.meta.url), 'utf8'), ctx);

let fails = 0;
const t = (name, ok) => { console.log(ok ? 'PASS' : 'FAIL', name); if (!ok) fails++; };
const post = (obj) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(obj) } }).text);

ctx.setup();
t('timezone set to Asia/Manila (UTC+08:00)', tz === 'Asia/Manila');
t('headings start at A1', ['Initial Position', 'Selected Destination', 'Task Initiation', 'Task Completion', 'Overall Task Time', 'Accuracy'].every((h, i) => grid[key(1, i + 1)] === h));
t('top row frozen', frozen === 1);
t('secret token created', props.TOKEN === 'generated-uuid');

const base = { token: 'generated-uuid', id: 'id-1', from: 'Gate 2.5 (Entrance)', to: 'CTH 113', startMs: Date.UTC(2026, 11, 5, 8, 0, 0), endMs: Date.UTC(2026, 11, 5, 8, 0, 42), accuracy: 'Yes' };
t('wrong token refused', post({ ...base, token: 'nope' }).ok === false);
t('nothing written by a refused call', sheet.getLastRow() === 1);
t('good record accepted', post(base).ok === true);
t('first record lands in row 2 (right under the headings)', grid[key(2, 1)] === 'Gate 2.5 (Entrance)' && sheet.getLastRow() === 2);
t('columns A-F filled in order', grid[key(2, 2)] === 'CTH 113' && grid[key(2, 3)] instanceof Date && grid[key(2, 4)] instanceof Date && grid[key(2, 6)] === 'Yes');
t('times are the exact instants sent', grid[key(2, 3)].getTime() === base.startMs && grid[key(2, 4)].getTime() === base.endMs);
t('Overall Task Time is a formula: completion - initiation', formulas[key(2, 5)] === '=RC[-1]-RC[-2]');
t('date format yyyy-mm-dd hh:mm:ss', formats[key(2, 3)] === 'yyyy-mm-dd hh:mm:ss' && formats[key(2, 4)] === 'yyyy-mm-dd hh:mm:ss');
t('task time format [h]:mm:ss', formats[key(2, 5)] === '[h]:mm:ss');
t('place names stored as plain text', formats[key(2, 1)] === '@' && formats[key(2, 2)] === '@');

t('the same id sent again is not duplicated', post(base).duplicate === true && sheet.getLastRow() === 2);
t('second record goes to row 3', post({ ...base, id: 'id-2', accuracy: 'No' }).ok && grid[key(3, 6)] === 'No');
t('bad accuracy refused', post({ ...base, id: 'id-3', accuracy: 'Maybe' }).ok === false);
t('end before start refused', post({ ...base, id: 'id-4', endMs: base.startMs - 1 }).ok === false);
t('long text is cut to 150 characters', (post({ ...base, id: 'id-5', from: 'x'.repeat(400) }), grid[key(4, 1)].length === 150));

// deleted headings are put back
grid[key(1, 1)] = '';
post({ ...base, id: 'id-6' });
t('missing headings are restored', grid[key(1, 1)] === 'Initial Position');
t('garbage body does not crash', JSON.parse(ctx.doPost({ postData: { contents: 'not json' } }).text).ok === false);

// what a person sees: Manila time = UTC + 8
const shown = new Date(base.startMs + 8 * 3600e3).toISOString().replace('T', ' ').slice(0, 19);
t(`UTC 08:00 is shown as Manila ${shown}`, shown === '2026-12-05 16:00:00');

console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);

/**
 * Util.gs — 관리 콘솔 공통 유틸리티
 */
var SS_MEMO_ = null;
var REQUIRED_SHEETS_ = ['Programs', 'Applications', 'Staff', 'Teams', 'Codes', 'Settings', 'AuditLog', 'ImportLog'];

function getSS_() {
  if (SS_MEMO_) return SS_MEMO_;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('연결된 스프레드시트를 찾을 수 없습니다. 스크립트 속성 SPREADSHEET_ID를 확인해 주세요.');
  SS_MEMO_ = ss;
  ensureSheetsReady_(ss);
  return ss;
}

/** 시트 열 수가 minCols보다 적으면 자동 확장 (기본 26열 시트에서 33열 접근 시 오류 방지) */
function ensureSheetCols_(sh, minCols) {
  if (!sh) return;
  var cur = sh.getMaxColumns();
  if (cur < minCols) sh.insertColumnsAfter(cur, minCols - cur);
}

/** 필수 시트(Programs 등)가 없으면 자동 생성 — 최초 1회만 실제 실행되고 이후 6시간 캐시 */
function ensureSheetsReady_(ss) {
  var cache = CacheService.getScriptCache();
  var flagKey = 'sheets_ready:' + ss.getId();
  if (cache.get(flagKey) === '1') return;
  var missing = REQUIRED_SHEETS_.filter(function (n) { return !ss.getSheetByName(n); });
  if (missing.length) {
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      setupSheetsOn_(ss);
    } finally {
      lock.releaseLock();
    }
  }
  cache.put(flagKey, '1', 21600);
}

function todayKST_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

function nowISO_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', "yyyy-MM-dd'T'HH:mm:ss'+09:00'");
}

function fmtDateVal_(v) {
  if (!v) return '';
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  }
  var s = String(v).trim();
  var m = /^(\d{4})[.\-\/](\d{1,2})[.\-\/](\d{1,2})/.exec(s);
  if (!m) return '';
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

function safeCell_(val) {
  var s = String(val == null ? '' : val);
  if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
  return s;
}

function readSheetObjects_(ss, sheetName) {
  var sh = ss.getSheetByName(sheetName);
  if (!sh) return [];
  var vals = sh.getDataRange().getValues();
  if (vals.length < 2) return [];
  var headers = vals[0].map(function (h) { return String(h || '').trim(); });
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var row = vals[i];
    var empty = true;
    var obj = { _row: i + 1 };
    for (var j = 0; j < headers.length; j++) {
      if (!headers[j]) continue;
      if (row[j] !== '' && row[j] !== null && row[j] !== undefined) empty = false;
      obj[headers[j]] = row[j];
    }
    if (!empty) out.push(obj);
  }
  return out;
}

function getSettingsMap_(ss) {
  var rows = readSheetObjects_(ss, 'Settings');
  var map = {};
  for (var i = 0; i < rows.length; i++) {
    var k = String(rows[i].key || '').trim();
    if (k) map[k] = rows[i].value == null ? '' : String(rows[i].value).trim();
  }
  return map;
}

function setSetting_(ss, key, value) {
  var sh = ss.getSheetByName('Settings');
  if (!sh) return;
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || '').trim() === key) {
      sh.getRange(i + 1, 2).setValue(value);
      return;
    }
  }
  sh.appendRow([key, value]);
}

function bumpDataVersion_(ss) {
  var settings = getSettingsMap_(ss);
  var next = (Number(settings.DATA_VERSION || 1) || 1) + 1;
  setSetting_(ss, 'DATA_VERSION', String(next));
  return next;
}

function logAudit_(actor, action, targetId, summary) {
  try {
    var ss = getSS_();
    var sh = ss.getSheetByName('AuditLog');
    if (sh) {
      sh.appendRow([nowISO_(), safeCell_(actor), safeCell_(action), safeCell_(targetId), safeCell_(String(summary || '').slice(0, 500))]);
    }
  } catch (e) { /* ignore */ }
}

function toCsvLine_(arr) {
  return arr.map(function (v) {
    var s = String(v == null ? '' : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }).join(',');
}

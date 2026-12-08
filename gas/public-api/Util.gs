/**
 * Util.gs — 시트 접근 · 캐시(90KB 분할) · 날짜(KST) · 수식 주입 방지 · 해시
 */
function getSS_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  throw apiError_('SERVER', '서버 설정(SPREADSHEET_ID)이 완료되지 않았습니다.');
}

function apiError_(code, publicMessage) {
  var err = new Error(publicMessage || code);
  err.code = code;
  err.publicMessage = publicMessage || '요청을 처리하지 못했습니다.';
  return err;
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
  var mo = ('0' + m[2]).slice(-2);
  var d = ('0' + m[3]).slice(-2);
  return m[1] + '-' + mo + '-' + d;
}

function daysBetween_(a, b) {
  if (!a || !b) return NaN;
  var pa = a.split('-').map(Number);
  var pb = b.split('-').map(Number);
  if (pa.length !== 3 || pb.length !== 3) return NaN;
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}

/** 스프레드시트 수식 주입 방지 */
function safeCell_(val) {
  var s = String(val == null ? '' : val);
  if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
  return s;
}

function sha256Hex_(str) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(str || ''), Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    return ('0' + ((b + 256) % 256).toString(16)).slice(-2);
  }).join('');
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
    var obj = {};
    for (var j = 0; j < headers.length; j++) {
      if (!headers[j]) continue;
      var v = row[j];
      if (v !== '' && v !== null && v !== undefined) empty = false;
      obj[headers[j]] = v;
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

/** CacheService 90KB 단위 분할 저장 (TTL 6시간 = 21600초) */
function cachePutBig_(key, obj, ttlSec) {
  var cache = CacheService.getScriptCache();
  var str = JSON.stringify(obj);
  var chunkSize = 90000;
  var count = Math.ceil(str.length / chunkSize) || 1;
  var map = {};
  map[key + ':n'] = String(count);
  for (var i = 0; i < count; i++) {
    map[key + ':' + i] = str.slice(i * chunkSize, (i + 1) * chunkSize);
  }
  cache.putAll(map, ttlSec || 21600);
}

function cacheGetBig_(key) {
  var cache = CacheService.getScriptCache();
  var nStr = cache.get(key + ':n');
  if (!nStr) return null;
  var count = Number(nStr);
  if (!count || count < 1) return null;
  var keys = [];
  for (var i = 0; i < count; i++) keys.push(key + ':' + i);
  var got = cache.getAll(keys);
  var buf = '';
  for (var j = 0; j < count; j++) {
    var part = got[key + ':' + j];
    if (part == null) return null;
    buf += part;
  }
  try {
    return JSON.parse(buf);
  } catch (e) {
    return null;
  }
}

function logAuditPublic_(actor, action, targetId, summary) {
  try {
    var ss = getSS_();
    var sh = ss.getSheetByName('AuditLog');
    if (sh) {
      sh.appendRow([nowISO_(), safeCell_(actor), safeCell_(action), safeCell_(targetId), safeCell_(summary)]);
    }
  } catch (e) {
    // 로그 실패가 본 요청을 막지 않음
  }
}

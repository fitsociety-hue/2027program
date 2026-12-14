// 강동어울림 통합 웹앱(관리 콘솔 + 모바일/PC 실시간 통합 API + 온라인 신청) v3.4 — Code.gs 하나에 전체 붙여넣기
// ===== Util.gs =====
/**
 * Util.gs — 관리 콘솔 공통 유틸리티
 */
var SS_MEMO_ = null;
var CURRENT_TOKEN_ = '';
var MEMO_AUTH_SECRET_ = '';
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
  var missing = REQUIRED_SHEETS_.filter(function (n) {
    var s = ss.getSheetByName(n);
    return !s || s.getLastRow() === 0;
  });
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
      var cell = row[j];
      if (cell !== '' && cell !== null && cell !== undefined) empty = false;
      // Google Sheets Date 객체를 즉시 문자열로 변환 (google.script.run Date 직렬화 null 버그 원천 차단)
      if (cell && Object.prototype.toString.call(cell) === '[object Date]' && !isNaN(cell.getTime())) {
        cell = Utilities.formatDate(cell, 'Asia/Seoul', "yyyy-MM-dd'T'HH:mm:ss'+09:00'");
      }
      obj[headers[j]] = cell;
    }
    if (!empty) out.push(obj);
  }
  return out;
}

function sha256HexAdmin_(str) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(str || ''), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

function getAuthSecret_() {
  var props = PropertiesService.getScriptProperties();
  var sec = props.getProperty('AUTH_SECRET') || MEMO_AUTH_SECRET_;
  if (!sec) {
    sec = 'AWL2027-' + String(Math.random()).slice(2) + '-' + Date.now() + '-' + String(Math.random()).slice(2);
    MEMO_AUTH_SECRET_ = sec;
    if (props && typeof props.setProperty === 'function') {
      try { props.setProperty('AUTH_SECRET', sec); } catch (e) { /* ignore */ }
    }
  }
  return sec;
}

/** 서명된 세션 토큰 발급 (12시간 유효 · 다중 구글 계정/익명 웹앱 배포/모바일에서도 세션 100% 유지) */
function createAuthToken_(userObj) {
  var claims = {
    email: String(userObj.email || '').toLowerCase().trim(),
    name: String(userObj.name || ''),
    team: String(userObj.team || ''),
    position: String(userObj.position || ''),
    ext: String(userObj.ext || ''),
    role: String(userObj.role || 'STAFF'),
    isMaster: !!userObj.isMaster,
    exp: Date.now() + 12 * 3600 * 1000,
  };
  var payloadStr = encodeURIComponent(JSON.stringify(claims));
  var sig = sha256HexAdmin_(payloadStr + ':HMAC:' + getAuthSecret_());
  return payloadStr + '.' + sig;
}

function verifyAuthToken_(token) {
  var t = String(token || '').trim();
  var dot = t.lastIndexOf('.');
  if (dot <= 0) return null;
  var payloadStr = t.slice(0, dot);
  var sig = t.slice(dot + 1);
  var expected = sha256HexAdmin_(payloadStr + ':HMAC:' + getAuthSecret_());
  if (sig.length !== expected.length || sig !== expected) return null;
  try {
    var claims = JSON.parse(decodeURIComponent(payloadStr));
    if (!claims || !claims.exp || claims.exp < Date.now()) return null;
    return claims;
  } catch (e) {
    return null;
  }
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


// ===== Auth.gs =====
/**
 * Auth.gs — 구글 워크스페이스 도메인 인증 · 역할 권한 게이트 · 회원가입
 */
var ROLE_RANK_ = {
  ANONYMOUS: 0,
  UNREGISTERED: 0,
  PENDING: 0,
  DISABLED: 0,
  STAFF: 1,
  TEAM_ADMIN: 2,
  SUPER_ADMIN: 3,
};

function safeActiveEmail_() {
  try {
    return String(Session.getActiveUser().getEmail() || '').toLowerCase().trim();
  } catch (e) {
    return '';
  }
}

function lookupStaffByEmail_(email) {
  var clean = String(email || '').toLowerCase().trim();
  if (!clean) return null;
  var cache = CacheService.getScriptCache();
  var cacheKey = 'staff:' + clean;
  var cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { /* ignore */ }
  }
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Staff');
  var found = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].email || '').toLowerCase().trim() === clean) {
      found = rows[i];
      break;
    }
  }
  if (!found) return null;
  var user = {
    email: clean,
    name: String(found.name || '').trim(),
    team: String(found.team || '').trim(),
    position: String(found.position || '').trim(),
    ext: String(found.ext || '').trim(),
    role: String(found.role || 'PENDING').trim().toUpperCase(),
    hasPin: !!String(found.pinHash || '').trim(),
  };
  cache.put(cacheKey, JSON.stringify(user), 300);
  return user;
}

function currentUser_() {
  // 1순위: 서명된 세션 토큰 검증 (웹앱 액세스 권한 '모든 사용자'·다중 계정·모바일에서도 100% 동작)
  var claims = verifyAuthToken_(CURRENT_TOKEN_);
  if (claims) {
    if (claims.isMaster) {
      return {
        email: claims.email || 'admin@gde.or.kr',
        name: '총괄관리자',
        team: '',
        position: '관리자',
        ext: '',
        role: 'SUPER_ADMIN',
        hasPin: true,
        isMaster: true,
        tokenAuth: true,
      };
    }
    var tokenStaff = lookupStaffByEmail_(claims.email);
    if (tokenStaff && tokenStaff.role !== 'DISABLED') {
      tokenStaff.tokenAuth = true;
      return tokenStaff;
    }
  }

  // 2순위: 구글 워크스페이스 활성 세션 이메일 감지
  var email = safeActiveEmail_();
  var props = PropertiesService.getScriptProperties();
  var domain = String(props.getProperty('ORG_DOMAIN') || '').toLowerCase().trim();

  if (email && isMasterAdminSession_(email)) {
    return {
      email: email,
      name: '총괄관리자',
      team: '',
      position: '관리자',
      ext: '',
      role: 'SUPER_ADMIN',
      hasPin: true,
      isMaster: true,
    };
  }

  // 이메일이 감지되지 않거나 외부 도메인이어도 차단 화면 대신 로그인/회원가입 게이트를 정상 노출
  if (!email || (domain && !email.endsWith('@' + domain))) {
    return {
      email: '',
      detectedEmail: email || '',
      orgDomain: domain || 'gde.or.kr',
      role: 'UNREGISTERED',
      needEmailInput: true,
    };
  }

  var existing = lookupStaffByEmail_(email);
  if (existing) return existing;

  var supers = String(props.getProperty('SUPER_ADMINS') || '')
    .toLowerCase().split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  if (supers.indexOf(email) >= 0) {
    var ss = getSS_();
    var sh = ss.getSheetByName('Staff');
    var now = nowISO_();
    sh.appendRow([email, email.split('@')[0], '', '총괄관리자', '', 'SUPER_ADMIN', now, now, 'system', now, '']);
    return { email: email, name: email.split('@')[0], team: '', position: '총괄관리자', ext: '', role: 'SUPER_ADMIN', hasPin: false };
  }

  return { email: email, orgDomain: domain || 'gde.or.kr', role: 'UNREGISTERED' };
}

function invalidateStaffCache_(email) {
  CacheService.getScriptCache().remove('staff:' + String(email || '').toLowerCase().trim());
}

function requireRole_(minRole) {
  var u = currentUser_();
  if ((ROLE_RANK_[u.role] || 0) < (ROLE_RANK_[minRole] || 99)) {
    throw new Error('권한이 없거나 로그인 세션이 만료되었습니다. 다시 로그인해 주세요.');
  }
  return u;
}

function assertTeamScope_(u, team) {
  if (u.role === 'SUPER_ADMIN') return;
  if (!team || u.team !== team) throw new Error('FORBIDDEN');
}

function ensurePinCol_(sh) {
  if (!sh) return;
  ensureSheetCols_(sh, 11);
  if (String(sh.getRange(1, 11).getValue() || '').trim() !== 'pinHash') {
    sh.getRange(1, 11).setValue('pinHash');
  }
}

/** 4자리 숫자 비밀번호 검증 (문자열 기준: '0000'~'9999', 앞자리 0 완벽 허용) */
function validatePin4_(rawPin) {
  var s = String(rawPin == null ? '' : rawPin).trim();
  if (!/^\d{4}$/.test(s)) {
    throw new Error('비밀번호는 숫자 4자리로 입력해 주세요. (예: 0123)');
  }
  return s;
}

/** SHA-256 해시 저장 — 시트 자동 숫자변환으로 앞자리 0이 사라지는 문제 원천 차단 */
function hashPin_(email, pinStr) {
  var input = String(email || '').toLowerCase().trim() + ':AWL2027:' + String(pinStr);
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8);
  var hex = bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
  return 'sha256:' + hex;
}

function isPinVerified_(email) {
  return CacheService.getScriptCache().get('pinok:' + String(email || '').toLowerCase().trim()) === '1';
}

function markPinVerified_(email) {
  CacheService.getScriptCache().put('pinok:' + String(email || '').toLowerCase().trim(), '1', 21600); // 6시간
}

function isMasterAdminSession_(email) {
  return CacheService.getScriptCache().get('master_ok:' + String(email || '').toLowerCase().trim()) === '1';
}

function clearPinVerified_(email) {
  var key = String(email || '').toLowerCase().trim();
  CacheService.getScriptCache().remove('pinok:' + key);
  CacheService.getScriptCache().remove('master_ok:' + key);
}

/** 관리자 대시보드 직접 로그인 (아이디 / 비밀번호 검증 + 서명 토큰 발급 + 단일 RPC 대시보드 반환) */
function loginMasterAdmin(id, pw) {
  var activeEmail = safeActiveEmail_();
  var actor = activeEmail || 'admin@gde.or.kr';
  var cache = CacheService.getScriptCache();
  var failKey = 'masterfail:' + actor;
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= 5) {
    throw new Error('관리자 로그인을 5회 실패하여 5분간 잠겼습니다. 잠시 후 다시 시도해 주세요.');
  }

  var props = PropertiesService.getScriptProperties();
  var expectedId = String(props.getProperty('ADMIN_ID') || 'admin').trim();
  var expectedPw = String(props.getProperty('ADMIN_PW') || '1107').trim();

  if (String(id || '').trim() !== expectedId || String(pw || '').trim() !== expectedPw) {
    cache.put(failKey, String(fails + 1), 300);
    throw new Error('관리자 아이디 또는 비밀번호가 일치하지 않습니다. (' + (fails + 1) + '/5)');
  }

  cache.remove(failKey);
  if (activeEmail) {
    cache.put('master_ok:' + activeEmail, '1', 21600);
    cache.put('pinok:' + activeEmail, '1', 21600);
  }
  var masterUser = {
    email: actor,
    name: '총괄관리자',
    team: '',
    position: '관리자',
    ext: '',
    role: 'SUPER_ADMIN',
    hasPin: true,
    isMaster: true,
  };
  var token = createAuthToken_(masterUser);
  var ss = getSS_();
  var dash = buildDashboard_(masterUser, ss);
  try {
    var auditSh = ss.getSheetByName('AuditLog');
    if (auditSh) auditSh.appendRow([nowISO_(), safeCell_(actor), 'MASTER_ADMIN_LOGIN', safeCell_(actor), '관리자 대시보드 로그인']);
  } catch (e) { /* ignore */ }
  return { ok: true, token: token, user: masterUser, dashboard: dash };
}

/** 직위(관장/사무국장/팀장/팀원) → 시스템 권한(role) 자동 매핑 */
function roleForPosition_(position) {
  var p = String(position || '').trim();
  if (p === '관장' || p === '사무국장') return 'SUPER_ADMIN';
  if (p === '팀장') return 'TEAM_ADMIN';
  return 'STAFF';
}

/** 이메일 정규화 (아이디만 입력 시 @gde.or.kr 자동 보완) */
function normalizeStaffEmail_(rawEmail, fallbackEmail) {
  var props = PropertiesService.getScriptProperties();
  var domain = String(props.getProperty('ORG_DOMAIN') || '').toLowerCase().trim();
  var defDomain = domain || 'gde.or.kr';
  var e = String(rawEmail || fallbackEmail || '').toLowerCase().trim();
  if (!e) throw new Error('복지관 이메일(예: id@' + defDomain + ')을 입력해 주세요.');
  if (e.indexOf('@') < 0) e = e + '@' + defDomain;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
    throw new Error('올바른 이메일 형식으로 입력해 주세요. (예: id@' + defDomain + ')');
  }
  if (domain && !e.endsWith('@' + domain)) {
    throw new Error('강동어울림복지관(@' + domain + ') 이메일만 사용할 수 있습니다.');
  }
  return e;
}

/** 직원 이메일 + 4자리 비밀번호 직접 로그인 (앞자리 0 완벽 지원 · 서명 토큰 발급) */
function loginStaffWithEmailPin(emailInput, rawPin) {
  var u = currentUser_();
  var targetEmail = normalizeStaffEmail_(emailInput, u.email);
  var pin = validatePin4_(rawPin);

  var cache = CacheService.getScriptCache();
  var failKey = 'pinfail:' + targetEmail;
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= 5) {
    throw new Error('비밀번호를 5회 잘못 입력하여 5분간 잠겼습니다. 잠시 후 다시 시도해 주세요.');
  }

  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Staff');
  var row = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].email || '').toLowerCase().trim() === targetEmail) {
      row = rows[i];
      break;
    }
  }
  if (!row) {
    throw new Error('등록되지 않은 이메일(' + targetEmail + ')입니다. [👤 직원 회원가입] 탭에서 먼저 가입해 주세요.');
  }
  var role = String(row.role || 'PENDING').trim().toUpperCase();
  if (role === 'DISABLED') throw new Error('이용이 중지된 계정입니다. 관리자에게 문의해 주세요.');
  if (role === 'PENDING') throw new Error('총괄관리자 승인 대기 중인 계정입니다.');

  var stored = String(row.pinHash || '').trim();
  if (!stored) {
    throw new Error('비밀번호가 아직 설정되지 않은 계정입니다. [👤 직원 회원가입] 탭에서 정보를 입력해 비밀번호를 설정해 주세요.');
  }
  if (stored !== hashPin_(targetEmail, pin)) {
    cache.put(failKey, String(fails + 1), 300);
    throw new Error('비밀번호 4자리가 일치하지 않습니다. (' + (fails + 1) + '/5)');
  }

  cache.remove(failKey);
  markPinVerified_(targetEmail);
  var staffUser = {
    email: targetEmail,
    name: String(row.name || '').trim(),
    team: String(row.team || '').trim(),
    position: String(row.position || '').trim(),
    ext: String(row.ext || '').trim(),
    role: role,
    hasPin: true,
  };
  var token = createAuthToken_(staffUser);
  var dash = buildDashboard_(staffUser, ss);
  return { ok: true, token: token, user: staffUser, dashboard: dash };
}

/** 미등록 직원 간편 회원가입 (이메일 직접입력/자동감지 모두 지원 + 4자리 비밀번호 앞자리 0 지원 + 단일 RPC 즉시 진입) */
function registerStaff(formInput) {
  var form = formInput;
  if (typeof form === 'string') {
    try { form = JSON.parse(form); } catch (e) { throw new Error('회원가입 입력 데이터 오류: ' + e.message); }
  }
  var u = currentUser_();
  var targetEmail = normalizeStaffEmail_(form && form.email, u.email);
  var name = String((form && form.name) || '').trim();
  var team = String((form && form.team) || '').trim();
  var position = String((form && form.position) || '팀원').trim();
  var ext = String((form && form.ext) || '').replace(/-{2,}/g, '-').trim();
  var pin = validatePin4_(form && form.pin);
  if (['관장', '사무국장', '팀장', '팀원'].indexOf(position) < 0) position = '팀원';
  if (name.length < 2) throw new Error('이름을 2자 이상 입력해 주세요.');
  if ((position === '팀장' || position === '팀원') && !team) {
    throw new Error('소속 사업팀명을 선택해 주세요.');
  }

  var ss = getSS_();
  var sh = ss.getSheetByName('Staff');
  if (!sh || sh.getLastRow() === 0) {
    setupSheetsOn_(ss);
    sh = ss.getSheetByName('Staff');
  }
  ensurePinCol_(sh);

  var rows = readSheetObjects_(ss, 'Staff');
  var existingRow = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].email || '').toLowerCase().trim() === targetEmail) {
      existingRow = rows[i];
      break;
    }
  }
  if (existingRow && String(existingRow.pinHash || '').trim()) {
    throw new Error('이미 가입된 이메일(' + targetEmail + ')입니다. 상단 [🔑 직원 로그인] 탭에서 비밀번호 4자리로 로그인해 주세요.');
  }

  var now = nowISO_();
  var autoApprove = String(PropertiesService.getScriptProperties().getProperty('AUTO_APPROVE_STAFF') || 'Y').toUpperCase() !== 'N';
  var initRole = autoApprove ? roleForPosition_(position) : 'PENDING';
  var pinHash = hashPin_(targetEmail, pin);

  if (existingRow) {
    // SUPER_ADMINS 자동 생성 등 비밀번호 미설정 기존 행이 있으면 덮어써서 정상 가입 완료
    if (String(existingRow.role || '').toUpperCase() === 'SUPER_ADMIN') initRole = 'SUPER_ADMIN';
    sh.getRange(existingRow._row, 1, 1, 11).setValues([[
      safeCell_(targetEmail), safeCell_(name), safeCell_(team), safeCell_(position), safeCell_(ext),
      initRole, existingRow.createdAt || now, existingRow.approvedAt || (autoApprove ? now : ''),
      existingRow.approvedBy || (autoApprove ? 'auto-workspace' : ''), now, pinHash
    ]]);
  } else {
    sh.appendRow([safeCell_(targetEmail), safeCell_(name), safeCell_(team), safeCell_(position), safeCell_(ext), initRole, now, autoApprove ? now : '', autoApprove ? 'auto-workspace' : '', now, pinHash]);
  }
  invalidateStaffCache_(targetEmail);
  markPinVerified_(targetEmail);
  try {
    var auditSh = ss.getSheetByName('AuditLog');
    if (auditSh) auditSh.appendRow([now, safeCell_(targetEmail), 'STAFF_SIGNUP', safeCell_(targetEmail), safeCell_(name + ' / ' + position + ' / ' + team + ' / ' + ext + ' (' + initRole + ')')]);
  } catch (e) { /* ignore */ }

  try {
    notifyStaffSignup_({ email: targetEmail, name: name, team: team, position: position }, ss);
  } catch (e) { /* ignore */ }

  var newUser = {
    email: targetEmail,
    name: name,
    team: team,
    position: position,
    ext: ext,
    role: initRole,
    hasPin: true,
  };
  var token = (ROLE_RANK_[initRole] >= 1) ? createAuthToken_(newUser) : '';
  var dash = (ROLE_RANK_[initRole] >= 1) ? buildDashboard_(newUser, ss) : null;
  return { ok: true, token: token, role: initRole, position: position, user: newUser, dashboard: dash };
}

/** 4자리 비밀번호 로그인 확인 (앞자리 0 완벽 지원, 5회 실패 시 5분 제한) */
function verifyPin(rawPin) {
  var u = currentUser_();
  if (!u.email || u.role === 'UNREGISTERED' || u.role === 'DISABLED') throw new Error('이메일과 비밀번호로 다시 로그인해 주세요.');
  if (u.isMaster) {
    return { ok: true, token: createAuthToken_(u), user: u, dashboard: buildDashboard_(u, getSS_()) };
  }
  return loginStaffWithEmailPin(u.email, rawPin);
}

/** 기존 가입자(비밀번호 미설정) 최초 4자리 설정 또는 비밀번호 변경 */
function setMyPin(currentPin, newPin) {
  var u = currentUser_();
  if (u.role === 'UNREGISTERED' || u.role === 'DISABLED') throw new Error('FORBIDDEN');
  var cleanNew = validatePin4_(newPin);

  var ss = getSS_();
  var sh = ss.getSheetByName('Staff');
  ensurePinCol_(sh);
  var rows = readSheetObjects_(ss, 'Staff');
  var row = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].email || '').toLowerCase().trim() === u.email) {
      row = rows[i];
      break;
    }
  }
  if (!row) throw new Error('직원 정보를 찾을 수 없습니다.');

  var stored = String(row.pinHash || '').trim();
  if (stored) {
    var cleanCur = validatePin4_(currentPin);
    if (stored !== hashPin_(u.email, cleanCur)) {
      throw new Error('현재 비밀번호 4자리가 일치하지 않습니다.');
    }
  }

  sh.getRange(row._row, 11).setValue(hashPin_(u.email, cleanNew));
  invalidateStaffCache_(u.email);
  markPinVerified_(u.email);
  logAudit_(u.email, 'PIN_UPDATE', u.email, stored ? '비밀번호 변경' : '비밀번호 최초 설정');
  return { ok: true };
}

/** 잠금(로그아웃) */
function lockSession() {
  var u = currentUser_();
  if (u && u.email) clearPinVerified_(u.email);
  return { ok: true };
}

/** 로그인한 직원 본인의 개인 정보(이름 · 사업팀명 · 직통전화번호 · 직위) 추가 · 수정 · 삭제 */
function updateMyProfile(patch) {
  var u = currentUser_();
  if (u.role === 'UNREGISTERED' || u.role === 'DISABLED') {
    throw new Error('FORBIDDEN');
  }
  var p = patch || {};
  var ss = getSS_();
  var sh = ss.getSheetByName('Staff');
  var rows = readSheetObjects_(ss, 'Staff');

  var targetRow = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].email || '').toLowerCase().trim() === u.email) {
      targetRow = rows[i];
      break;
    }
  }
  if (!targetRow) throw new Error('직원 정보를 찾을 수 없습니다.');

  var nextName = p.name !== undefined ? String(p.name || '').trim() : String(targetRow.name || '').trim();
  var nextTeam = p.team !== undefined ? String(p.team || '').trim() : String(targetRow.team || '').trim();
  var nextPos  = p.position !== undefined ? String(p.position || '').trim() : String(targetRow.position || '팀원').trim();
  var nextExt  = p.ext  !== undefined ? String(p.ext  || '').replace(/-{2,}/g, '-').trim() : String(targetRow.ext  || '').trim();

  if (nextPos && ['관장', '사무국장', '팀장', '팀원'].indexOf(nextPos) < 0) {
    throw new Error('직위는 관장, 사무국장, 팀장, 팀원 중에서 선택해 주세요.');
  }
  if (nextName && (nextName.length < 2 || nextName.length > 20)) {
    throw new Error('이름은 2~20자로 입력해 주세요.');
  }
  if (nextExt && !/^[0-9\-\s()]{2,20}$/.test(nextExt)) {
    throw new Error('직통전화번호는 숫자와 하이픈(-)으로 입력해 주세요.');
  }
  if (nextTeam) {
    var validTeams = ['지역연계팀', '맞춤지원팀', '건강문화팀', '성장지원팀', '전략기획팀', '미래경영팀'];
    readSheetObjects_(ss, 'Teams').forEach(function (t) {
      var tn = String(t.teamName || '').trim();
      if (tn && validTeams.indexOf(tn) < 0) validTeams.push(tn);
    });
    if (validTeams.indexOf(nextTeam) < 0) {
      throw new Error('등록된 사업팀을 선택해 주세요.');
    }
  }

  var nextRole = u.role;
  if (p.position !== undefined && u.role !== 'PENDING') {
    nextRole = roleForPosition_(nextPos || '팀원');
  }

  sh.getRange(targetRow._row, 2).setValue(safeCell_(nextName));
  sh.getRange(targetRow._row, 3).setValue(safeCell_(nextTeam));
  sh.getRange(targetRow._row, 4).setValue(safeCell_(nextPos));
  sh.getRange(targetRow._row, 5).setValue(safeCell_(nextExt));
  sh.getRange(targetRow._row, 6).setValue(nextRole);

  invalidateStaffCache_(u.email);
  logAudit_(u.email, 'PROFILE_UPDATE', u.email,
    '이름:' + (nextName || '(삭제)') + ' / 직위:' + (nextPos || '(삭제)') + ' / 팀:' + (nextTeam || '(삭제)') + ' / 직통전화:' + (nextExt || '(삭제)'));

  return {
    email: u.email,
    name: nextName,
    team: nextTeam,
    position: nextPos,
    ext: nextExt,
    role: nextRole,
  };
}


// ===== Notify.gs =====
/**
 * Notify.gs — 관리 콘솔용 Google Chat 알림 (가입 승인 요청, 신청 상태 변경 스레드 답글, 일일 요약)
 */
function notifyStaffSignup_(staff, ss) {
  var settings = getSettingsMap_(ss);
  var webhook = settings.GLOBAL_WEBHOOK || '';
  if (!webhook) return;
  var consoleUrl = PropertiesService.getScriptProperties().getProperty('ADMIN_CONSOLE_URL') || '';
  var widgets = [
    { decoratedText: { topLabel: '이름 / 소속팀', text: staff.name + ' (' + staff.team + ')' } },
    { decoratedText: { topLabel: '이메일', text: staff.email } },
  ];
  if (consoleUrl) {
    widgets.push({
      buttonList: {
        buttons: [{ text: '승인하러 가기', onClick: { openLink: { url: consoleUrl + '?page=staff' } } }],
      },
    });
  }
  postWithRetry_(webhook, {
    cardsV2: [{
      cardId: 'signup-' + Date.now(),
      card: {
        header: { title: '👤 직원 가입 승인 요청', subtitle: '어울림 프로그램 관리 콘솔' },
        sections: [{ widgets: widgets }],
      },
    }],
  });
}

function notifyAppStatus_(app, actorName, newStatus, ss) {
  var teams = readSheetObjects_(ss, 'Teams');
  var team = null;
  for (var i = 0; i < teams.length; i++) {
    if (String(teams[i].teamName || '').trim() === app.team || String(teams[i].teamId || '').trim() === app.team) {
      team = teams[i];
      break;
    }
  }
  if (!team || !team.chatWebhookUrl || String(team.notifyStatus || 'Y').toUpperCase() === 'N') return;

  var statusText = {
    CHECKING: '✅ ' + actorName + ' 선생님이 확인했어요',
    CONTACTED: '📞 ' + actorName + ' 선생님이 연락을 완료했어요',
    CONFIRMED: '🎉 참여 안내를 완료했어요',
    WAITLIST: '⏳ 대기로 변경되었어요',
    REJECTED: '안내 종료(반려) 처리되었어요',
    CANCELED: '신청이 취소되었어요',
  }[newStatus];
  if (!statusText) return;

  var sep = team.chatWebhookUrl.indexOf('?') >= 0 ? '&' : '?';
  var url = team.chatWebhookUrl + sep + 'messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD';
  postWithRetry_(url, {
    thread: { threadKey: app.appId },
    text: '[' + app.appId + '] ' + statusText,
  });
}

function postWithRetry_(url, payload) {
  var opt = {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  };
  var wait = 1000;
  for (var i = 0; i < 3; i++) {
    try {
      var res = UrlFetchApp.fetch(url, opt);
      if (res.getResponseCode() < 300) return true;
    } catch (e) { /* retry */ }
    if (i < 2) Utilities.sleep(wait);
    wait *= 3;
  }
  logAudit_('system', 'NOTIFY_FAIL', '', String(url).replace(/token=.*/, 'token=***'));
  return false;
}

function maskName_(n) {
  var s = String(n || '');
  if (s.length <= 1) return s;
  if (s.length === 2) return s.charAt(0) + '*';
  return s.charAt(0) + Array(s.length - 1).join('*') + s.charAt(s.length - 1);
}

function maskPhone_(p) {
  var d = String(p || '').replace(/\D/g, '');
  if (/^02\d{7,8}$/.test(d)) return '02-****-' + d.slice(-4);
  if (d.length >= 10) return d.slice(0, 3) + '-****-' + d.slice(-4);
  return '****';
}


// ===== Programs.gs =====
/**
 * Programs.gs — 직급별 권한(관장·사무국장 전체 / 팀장 소속팀 / 팀원 본인담당) CRUD · 모집상태(상시모집/모집예정/모집완료) 변경
 */
var PROG_COLS_ = [
  'id','status','lifecycle','name','nameShort','summary','content','easyText','target','targetTags',
  'ageMin','ageMax','capacity','periodStart','periodEnd','schedule','recruitStart','recruitEnd',
  'team','managerName','contactPhone','contactExt','location','fee','imageKey','featured','sortOrder',
  'holdReason','createdAt','createdBy','updatedAt','updatedBy','recruitMode'
];

/** 직급별 프로그램 관리 권한 검사: 관장·사무국장(전체) / 팀장(소속팀) / 팀원(본인 담당만) */
function canManageProgram_(u, prog) {
  if (u.role === 'SUPER_ADMIN' || u.position === '관장' || u.position === '사무국장') return true;
  var pTeam = String(prog.team || '').trim();
  if (u.role === 'TEAM_ADMIN' || u.position === '팀장') {
    return !!(u.team && pTeam === u.team);
  }
  var pPhone = String(prog.contactPhone || '').trim();
  var teamOk = !u.team || pTeam === u.team;
  if (u.ext && teamOk && isPhoneMatched_(u.ext, pPhone)) return true;
  if (String(prog.createdBy || '').toLowerCase().trim() === u.email) return true;
  if (u.name && teamOk && String(prog.managerName || '').trim() === u.name) return true;
  return false;
}

function ensureRecruitModeCol_(sh) {
  ensureSheetCols_(sh, 33);
  if (String(sh.getRange(1, 33).getValue() || '').trim() !== 'recruitMode') {
    sh.getRange(1, 33).setValue('recruitMode');
  }
}

function nextProgramId_(ss) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = ss.getSheetByName('Programs');
    var lastRow = sh.getLastRow();
    var maxNum = 0;
    if (lastRow >= 2) {
      var ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        var m = /^P27-(\d+)$/.exec(String(ids[i][0] || '').trim());
        if (m && Number(m[1]) > maxNum) maxNum = Number(m[1]);
      }
    }
    return 'P27-' + ('0000' + (maxNum + 1)).slice(-4);
  } finally {
    lock.releaseLock();
  }
}

function listPrograms(filter) {
  var u = requireRole_('STAFF');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Programs');
  var f = filter || {};
  var includeDeleted = f.status === 'DELETED';

  return rows.filter(function (p) {
    var st = String(p.status || 'DRAFT');
    if (!includeDeleted && st === 'DELETED') return false;
    if (includeDeleted && st !== 'DELETED') return false;
    if (!canManageProgram_(u, p)) return false;
    if (f.team && String(p.team || '').trim() !== f.team) return false;
    if (f.status && st !== f.status) return false;
    if (f.q) {
      var q = String(f.q).toLowerCase();
      var hay = (p.id + ' ' + p.name + ' ' + p.target + ' ' + p.team).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }).map(function (p) {
    return {
      id: String(p.id || ''),
      status: String(p.status || 'DRAFT'),
      recruitMode: String(p.recruitMode || 'UPCOMING'),
      lifecycle: String(p.lifecycle || ''),
      name: String(p.name || ''),
      nameShort: String(p.nameShort || ''),
      summary: String(p.summary || ''),
      target: String(p.target || ''),
      capacity: p.capacity,
      periodStart: fmtDateVal_(p.periodStart),
      periodEnd: fmtDateVal_(p.periodEnd),
      schedule: String(p.schedule || ''),
      recruitStart: fmtDateVal_(p.recruitStart),
      recruitEnd: fmtDateVal_(p.recruitEnd),
      team: String(p.team || ''),
      managerName: String(p.managerName || ''),
      contactPhone: String(p.contactPhone || ''),
      updatedAt: String(p.updatedAt || ''),
    };
  });
}

function getProgram(id) {
  var u = requireRole_('STAFF');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Programs');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id || '').trim() === id) {
      if (!canManageProgram_(u, rows[i])) throw new Error('FORBIDDEN: 담당 권한이 없는 프로그램입니다.');
      var p = rows[i];
      p.periodStart = fmtDateVal_(p.periodStart);
      p.periodEnd = fmtDateVal_(p.periodEnd);
      p.recruitStart = fmtDateVal_(p.recruitStart);
      p.recruitEnd = fmtDateVal_(p.recruitEnd);
      p.recruitMode = String(p.recruitMode || 'UPCOMING');
      return p;
    }
  }
  throw new Error('프로그램을 찾을 수 없습니다.');
}

function saveProgram(p, expectedUpdatedAt) {
  var u = requireRole_('STAFF');
  if (!p || !String(p.name || '').trim()) throw new Error('프로그램명을 입력해 주세요.');
  if (!String(p.lifecycle || '').trim()) throw new Error('카테고리를 선택해 주세요.');
  var team = u.role === 'SUPER_ADMIN' ? String(p.team || u.team || '').trim() : u.team;
  if (!team) throw new Error('사업팀을 선택해 주세요.');
  assertTeamScope_(u, team);

  var ss = getSS_();
  var sh = ss.getSheetByName('Programs');
  ensureRecruitModeCol_(sh);
  var now = nowISO_();
  var isNew = !String(p.id || '').trim();
  var status = ['DRAFT', 'PUBLISHED'].indexOf(String(p.status || 'DRAFT')) >= 0 ? p.status : 'DRAFT';
  var recruitMode = ['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].indexOf(String(p.recruitMode || 'UPCOMING')) >= 0 ? p.recruitMode : 'UPCOMING';
  var rawCap = String(p.capacity == null ? '' : p.capacity).trim();
  var capVal = (rawCap === '' || rawCap === '-') ? 0 : (/^\d+$/.test(rawCap) ? Number(rawCap) : safeCell_(rawCap));

  var lifecycleNorm = (typeof normalizeLifecycleCodes_ === 'function') ? normalizeLifecycleCodes_(p.lifecycle) : String(p.lifecycle || '').trim();
  if (isNew) {
    var newId = nextProgramId_(ss);
    var row = [
      newId, status, safeCell_(lifecycleNorm), safeCell_(p.name), safeCell_(p.nameShort || ''),
      safeCell_(p.summary || ''), safeCell_(p.content || ''), safeCell_(p.easyText || ''),
      safeCell_(p.target || ''), safeCell_(p.targetTags || ''),
      p.ageMin === '' || p.ageMin == null ? '' : Number(p.ageMin),
      p.ageMax === '' || p.ageMax == null ? '' : Number(p.ageMax),
      capVal,
      fmtDateVal_(p.periodStart), fmtDateVal_(p.periodEnd), safeCell_(p.schedule || ''),
      fmtDateVal_(p.recruitStart), fmtDateVal_(p.recruitEnd),
      safeCell_(team), safeCell_(p.managerName || u.name), safeCell_(p.contactPhone || u.ext || ''),
      safeCell_(p.contactExt || ''), safeCell_(p.location || ''), safeCell_(p.fee || ''),
      safeCell_(p.imageKey || ''), p.featured ? 'Y' : '',
      p.sortOrder === '' || p.sortOrder == null ? '' : Number(p.sortOrder),
      '', now, u.email, now, u.email, recruitMode
    ];
    sh.appendRow(row);
    bumpDataVersion_(ss);
    logAudit_(u.email, 'CREATE', newId, p.name + ' (' + recruitMode + ')');
    return { id: newId, updatedAt: now };
  }

  var rows = readSheetObjects_(ss, 'Programs');
  var targetRow = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id || '').trim() === String(p.id).trim()) {
      targetRow = rows[i];
      break;
    }
  }
  if (!targetRow) {
    // 시트에 아직 해당 ID가 없으면 지정된 ID를 유지한 채 신규 행으로 자동 등록 (정적 카탈로그 → 시트 자연 전환)
    var fixedId = String(p.id).trim();
    var seededRow = [
      fixedId, status === 'DRAFT' ? 'PUBLISHED' : status, safeCell_(lifecycleNorm), safeCell_(p.name), safeCell_(p.nameShort || ''),
      safeCell_(p.summary || ''), safeCell_(p.content || ''), safeCell_(p.easyText || ''),
      safeCell_(p.target || ''), safeCell_(p.targetTags || ''),
      p.ageMin === '' || p.ageMin == null ? '' : Number(p.ageMin),
      p.ageMax === '' || p.ageMax == null ? '' : Number(p.ageMax),
      capVal,
      fmtDateVal_(p.periodStart), fmtDateVal_(p.periodEnd), safeCell_(p.schedule || ''),
      fmtDateVal_(p.recruitStart), fmtDateVal_(p.recruitEnd),
      safeCell_(team), safeCell_(p.managerName || u.name || ''), safeCell_(p.contactPhone || u.ext || ''),
      safeCell_(p.contactExt || ''), safeCell_(p.location || ''), safeCell_(p.fee || ''),
      safeCell_(p.imageKey || ''), p.featured ? 'Y' : '',
      p.sortOrder === '' || p.sortOrder == null ? '' : Number(p.sortOrder),
      '', now, u.email, now, u.email, recruitMode
    ];
    sh.appendRow(seededRow);
    bumpDataVersion_(ss);
    logAudit_(u.email, 'SEED_SAVE', fixedId, p.name + ' (' + recruitMode + ')');
    return { id: fixedId, updatedAt: now };
  }
  if (!canManageProgram_(u, targetRow)) throw new Error('FORBIDDEN: 담당 권한이 없는 프로그램입니다.');

  if (expectedUpdatedAt && String(targetRow.updatedAt || '') !== String(expectedUpdatedAt)) {
    throw new Error('CONFLICT: 다른 직원이 먼저 수정했습니다. 새로 불러온 뒤 다시 저장해 주세요.');
  }

  var updated = [
    targetRow.id, status, safeCell_(lifecycleNorm), safeCell_(p.name), safeCell_(p.nameShort || ''),
    safeCell_(p.summary || ''), safeCell_(p.content || ''), safeCell_(p.easyText || ''),
    safeCell_(p.target || ''), safeCell_(p.targetTags || ''),
    p.ageMin === '' || p.ageMin == null ? '' : Number(p.ageMin),
    p.ageMax === '' || p.ageMax == null ? '' : Number(p.ageMax),
    capVal,
    fmtDateVal_(p.periodStart), fmtDateVal_(p.periodEnd), safeCell_(p.schedule || ''),
    fmtDateVal_(p.recruitStart), fmtDateVal_(p.recruitEnd),
    safeCell_(team), safeCell_(p.managerName || ''), safeCell_(p.contactPhone || ''),
    safeCell_(p.contactExt || ''), safeCell_(p.location || ''), safeCell_(p.fee || ''),
    safeCell_(p.imageKey || ''), p.featured ? 'Y' : '',
    p.sortOrder === '' || p.sortOrder == null ? '' : Number(p.sortOrder),
    targetRow.holdReason || '', targetRow.createdAt || now, targetRow.createdBy || u.email, now, u.email, recruitMode
  ];
  sh.getRange(targetRow._row, 1, 1, PROG_COLS_.length).setValues([updated]);
  bumpDataVersion_(ss);
  logAudit_(u.email, 'UPDATE', targetRow.id, p.name + ' (' + recruitMode + ')');
  return { id: targetRow.id, updatedAt: now };
}

function setProgramStatus(id, newStatus, reason) {
  var u = requireRole_('STAFF');
  var allowed = ['DRAFT', 'PUBLISHED', 'ON_HOLD', 'CLOSED', 'DELETED'];
  if (allowed.indexOf(newStatus) < 0) throw new Error('허용되지 않은 상태입니다.');
  if ((newStatus === 'ON_HOLD' || newStatus === 'CLOSED') && !String(reason || '').trim()) {
    throw new Error('보류 또는 종결 시 사유를 반드시 입력해 주세요.');
  }

  var ss = getSS_();
  var sh = ss.getSheetByName('Programs');
  var rows = readSheetObjects_(ss, 'Programs');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id || '').trim() === id) {
      if (!canManageProgram_(u, rows[i])) throw new Error('FORBIDDEN: 담당 권한이 없는 프로그램입니다.');
      var now = nowISO_();
      sh.getRange(rows[i]._row, 2).setValue(newStatus);
      if (reason != null) sh.getRange(rows[i]._row, 28).setValue(safeCell_(reason));
      sh.getRange(rows[i]._row, 31).setValue(now);
      sh.getRange(rows[i]._row, 32).setValue(u.email);
      bumpDataVersion_(ss);
      logAudit_(u.email, 'STATUS', id, rows[i].status + ' -> ' + newStatus + (reason ? ' (' + reason + ')' : ''));
      return { ok: true };
    }
  }
  throw new Error('프로그램을 찾을 수 없습니다.');
}

/** 모집 상태 즉시 변경: 모집예정(UPCOMING) / 모집중(OPEN) / 상시모집(ALWAYS) / 모집완료(CLOSED) */
function setRecruitMode(id, recruitMode, fallbackProgramJson) {
  var u = requireRole_('STAFF');
  var mode = String(recruitMode || '').trim().toUpperCase();
  if (['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].indexOf(mode) < 0) {
    throw new Error('모집 상태는 모집예정, 모집중, 상시모집, 모집완료 중 하나여야 합니다.');
  }
  var ss = getSS_();
  var sh = ss.getSheetByName('Programs');
  ensureRecruitModeCol_(sh);
  var rows = readSheetObjects_(ss, 'Programs');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id || '').trim() === id) {
      if (!canManageProgram_(u, rows[i])) throw new Error('FORBIDDEN: 담당 권한이 없는 프로그램입니다.');
      var now = nowISO_();
      sh.getRange(rows[i]._row, 33).setValue(mode);
      sh.getRange(rows[i]._row, 31).setValue(now);
      sh.getRange(rows[i]._row, 32).setValue(u.email);
      var newVer = bumpDataVersion_(ss);
      var labels = { UPCOMING: '모집예정', OPEN: '모집중', ALWAYS: '상시모집', CLOSED: '모집완료' };
      logAudit_(u.email, 'RECRUIT_MODE', id, rows[i].name + ' -> ' + labels[mode]);
      return { ok: true, recruitMode: mode, version: newVer };
    }
  }
  if (fallbackProgramJson) {
    var fb = typeof fallbackProgramJson === 'string' ? JSON.parse(fallbackProgramJson) : fallbackProgramJson;
    if (fb && fb.name) {
      fb.id = id;
      fb.status = 'PUBLISHED';
      fb.recruitMode = mode;
      fb.team = fb.teamName || fb.team || '';
      if (Array.isArray(fb.lifecycle)) fb.lifecycle = fb.lifecycle.join('|');
      saveProgram(fb, '');
      return { ok: true, recruitMode: mode, seeded: true };
    }
  }
  throw new Error('프로그램을 찾을 수 없습니다. 먼저 전체 카탈로그 동기화를 실행해 주세요.');
}

/** 선택한 여러 프로그램의 모집 상태 일괄 변경 */
function bulkSetRecruitMode(ids, recruitMode) {
  var u = requireRole_('STAFF');
  var mode = String(recruitMode || '').trim().toUpperCase();
  if (['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].indexOf(mode) < 0) {
    throw new Error('올바른 모집 상태를 선택해 주세요.');
  }
  if (!Array.isArray(ids) || !ids.length) throw new Error('선택된 프로그램이 없습니다.');
  var idSet = {};
  ids.forEach(function (x) { idSet[String(x || '').trim()] = true; });

  var ss = getSS_();
  var sh = ss.getSheetByName('Programs');
  ensureRecruitModeCol_(sh);
  var rows = readSheetObjects_(ss, 'Programs');
  var now = nowISO_();
  var updated = 0;
  for (var i = 0; i < rows.length; i++) {
    var rid = String(rows[i].id || '').trim();
    if (!idSet[rid]) continue;
    if (!canManageProgram_(u, rows[i])) continue;
    sh.getRange(rows[i]._row, 33).setValue(mode);
    sh.getRange(rows[i]._row, 31).setValue(now);
    sh.getRange(rows[i]._row, 32).setValue(u.email);
    updated++;
  }
  if (updated > 0) {
    bumpDataVersion_(ss);
    logAudit_(u.email, 'BULK_RECRUIT_MODE', mode, updated + '건 일괄 변경');
  }
  return { ok: true, updated: updated };
}

function duplicateProgram(id) {
  var u = requireRole_('STAFF');
  var src = getProgram(id);
  src.id = '';
  src.status = 'DRAFT';
  src.name = src.name + ' (복사본)';
  src.periodStart = '';
  src.periodEnd = '';
  src.recruitStart = '';
  src.recruitEnd = '';
  return saveProgram(src);
}

/** 관리 콘솔용 현재 시트 공개 카탈로그 + 원본 행 수 조회 */
function getPublicCatalog() {
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Programs').filter(function (r) {
    return String(r.status || '') !== 'DELETED' && String(r.name || '').trim() !== '';
  });
  var pub = pubGetPrograms_(0);
  return {
    sheetRowCount: rows.length,
    version: pub.version,
    programs: pub.programs || [],
  };
}

/**
 * 전체 카탈로그(P27-0001 ~ P27-0094 등 고유 ID 보존) 일괄 시드 및 동기화
 * - 시트가 비어 있을 때 최초 1회 모든 직원이 기본 카탈로그를 시드할 수 있으며,
 * - 시트에 이미 데이터가 있을 때는 본인 권한(관장·사무국장=전체 / 팀장=소속팀 / 팀원=담당) 범위 내 항목만 안전하게 갱신합니다.
 */
function syncFullCatalog(programsInput) {
  var u = requireRole_('STAFF');
  var list = typeof programsInput === 'string' ? JSON.parse(programsInput) : programsInput;
  if (!Array.isArray(list) || !list.length) throw new Error('동기화할 프로그램 목록이 비어 있습니다.');

  var ss = getSS_();
  var sh = ss.getSheetByName('Programs');
  if (!sh || sh.getLastRow() === 0) {
    setupSheetsOn_(ss);
    sh = ss.getSheetByName('Programs');
  }
  ensureRecruitModeCol_(sh);

  var existingRows = readSheetObjects_(ss, 'Programs');
  var isInitialSeed = existingRows.length === 0;
  var byId = {};
  for (var i = 0; i < existingRows.length; i++) {
    var rid = String(existingRows[i].id || '').trim();
    if (rid) byId[rid] = existingRows[i];
  }

  var now = nowISO_();
  var toAppend = [];
  var updatedCount = 0;

  for (var j = 0; j < list.length; j++) {
    var p = list[j] || {};
    var pid = String(p.id || '').trim();
    var pname = String(p.name || '').trim();
    if (!pid || !pname) continue;

    var teamName = String(p.teamName || p.team || '').trim();
    var lifeStr = Array.isArray(p.lifecycle) ? p.lifecycle.join('|') : String(p.lifecycle || 'ALL_AGE');
    var rm = String(p.recruitMode || p.displayStatus || 'UPCOMING').trim().toUpperCase();
    if (['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].indexOf(rm) < 0) rm = 'UPCOMING';
    var rawCap = String(p.capacity == null ? '' : p.capacity).trim();
    var capCell = (rawCap === '' || rawCap === '-' || rawCap === '0') ? 0 : (/^\d+$/.test(rawCap) ? Number(rawCap) : safeCell_(rawCap));
    var tagsStr = Array.isArray(p.targetTags) ? p.targetTags.join('|') : String(p.targetTags || '');

    var candidateObj = {
      team: teamName,
      contactPhone: String(p.contactPhone || ''),
      managerName: String(p.managerName || ''),
      createdBy: String(p.createdBy || ''),
    };

    var ex = byId[pid];
    if (!ex) {
      if (!isInitialSeed && !canManageProgram_(u, candidateObj)) continue;
      toAppend.push([
        safeCell_(pid), 'PUBLISHED', safeCell_(lifeStr), safeCell_(pname), safeCell_(p.nameShort || ''),
        safeCell_(p.summary || ''), safeCell_(p.content || ''), safeCell_(p.easyText || ''),
        safeCell_(p.target || ''), safeCell_(tagsStr),
        p.ageMin == null || p.ageMin === '' ? '' : Number(p.ageMin),
        p.ageMax == null || p.ageMax === '' ? '' : Number(p.ageMax),
        capCell,
        fmtDateVal_(p.periodStart), fmtDateVal_(p.periodEnd), safeCell_(p.schedule || p.periodText || ''),
        fmtDateVal_(p.recruitStart), fmtDateVal_(p.recruitEnd),
        safeCell_(teamName), safeCell_(p.managerName || ''), safeCell_(p.contactPhone || ''),
        safeCell_(p.contactExt || ''), safeCell_(p.location || ''), safeCell_(p.fee || ''),
        safeCell_(p.imageKey || ''), p.featured ? 'Y' : '',
        p.sortOrder == null || p.sortOrder === '' ? (j + 1) : Number(p.sortOrder),
        '', now, u.email, now, u.email, rm
      ]);
    } else {
      if (!canManageProgram_(u, ex)) continue;
      var upd = [
        ex.id, String(p.status || ex.status || 'PUBLISHED'), safeCell_(lifeStr), safeCell_(pname), safeCell_(p.nameShort || ''),
        safeCell_(p.summary || ''), safeCell_(p.content || ''), safeCell_(p.easyText || ''),
        safeCell_(p.target || ''), safeCell_(tagsStr),
        p.ageMin == null || p.ageMin === '' ? '' : Number(p.ageMin),
        p.ageMax == null || p.ageMax === '' ? '' : Number(p.ageMax),
        capCell,
        fmtDateVal_(p.periodStart), fmtDateVal_(p.periodEnd), safeCell_(p.schedule || p.periodText || ''),
        fmtDateVal_(p.recruitStart), fmtDateVal_(p.recruitEnd),
        safeCell_(teamName), safeCell_(p.managerName || ''), safeCell_(p.contactPhone || ''),
        safeCell_(p.contactExt || ''), safeCell_(p.location || ''), safeCell_(p.fee || ''),
        safeCell_(p.imageKey || ''), p.featured ? 'Y' : '',
        p.sortOrder == null || p.sortOrder === '' ? (j + 1) : Number(p.sortOrder),
        ex.holdReason || '', ex.createdAt || now, ex.createdBy || u.email, now, u.email, rm
      ];
      sh.getRange(ex._row, 1, 1, PROG_COLS_.length).setValues([upd]);
      updatedCount++;
    }
  }

  if (toAppend.length > 0) {
    sh.getRange(sh.getLastRow() + 1, 1, toAppend.length, PROG_COLS_.length).setValues(toAppend);
  }
  var ver = bumpDataVersion_(ss);
  logAudit_(u.email, 'SYNC_CATALOG', 'Programs', '추가 ' + toAppend.length + '건 / 갱신 ' + updatedCount + '건 (v' + ver + ')');
  return { ok: true, added: toAppend.length, updated: updatedCount, version: ver };
}


// ===== Applications.gs =====
/**
 * Applications.gs — 신청 목록(마스킹) · 상세(열람 로그 기록) · 상태 변경(챗 스레드 알림) · 내보내기
 */
function canAccessApplication_(u, a) {
  if (u.role === 'SUPER_ADMIN') return true;
  if (String(a.assignee || '').toLowerCase().trim() === u.email) return true;
  var aTeam = String(a.team || '').trim();
  if (u.team && aTeam === u.team) return true;
  return false;
}

function listApplications(filter) {
  var u = requireRole_('STAFF');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Applications');
  var f = filter || {};

  return rows.filter(function (a) {
    if (!canAccessApplication_(u, a)) return false;
    if (f.team && String(a.team || '').trim() !== f.team) return false;
    if (f.status === 'PENDING_ONLY') {
      if (a.status !== 'NEW' && a.status !== 'CHECKING') return false;
    } else if (f.status && String(a.status || '') !== f.status) {
      return false;
    }
    if (f.q) {
      var q = String(f.q).toLowerCase();
      var hay = (a.appId + ' ' + a.programName + ' ' + a.name).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }).reverse().map(function (a) {
    return {
      appId: String(a.appId || ''),
      createdAt: String(a.createdAt || ''),
      programId: String(a.programId || ''),
      programName: String(a.programName || ''),
      team: String(a.team || ''),
      nameMasked: maskName_(a.name),
      phoneMasked: maskPhone_(a.phone),
      registered: String(a.registered || ''),
      status: String(a.status || 'NEW'),
      assignee: String(a.assignee || ''),
    };
  });
}

function getApplication(appId) {
  var u = requireRole_('STAFF');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Applications');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].appId || '').trim() === appId) {
      if (!canAccessApplication_(u, rows[i])) throw new Error('FORBIDDEN: 소속팀 또는 담당 신청 내역만 열람할 수 있습니다.');
      // 개인정보 열람 감사 로그 기록 (필수)
      logAudit_(u.email, 'VIEW_PII', appId, rows[i].programName);
      var a = rows[i];
      a.birthDate = fmtDateVal_(a.birthDate);
      return a;
    }
  }
  throw new Error('신청 내역을 찾을 수 없습니다.');
}

function updateApplication(appId, patch) {
  var u = requireRole_('STAFF');
  var ss = getSS_();
  var sh = ss.getSheetByName('Applications');
  var rows = readSheetObjects_(ss, 'Applications');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].appId || '').trim() === appId) {
      var a = rows[i];
      if (!canAccessApplication_(u, a)) throw new Error('FORBIDDEN: 소속팀 또는 담당 신청 내역만 변경할 수 있습니다.');
      var now = nowISO_();
      var newStatus = patch.status || a.status;
      var newAssignee = patch.assignee !== undefined ? patch.assignee : (a.assignee || u.email);
      var newMemo = patch.staffMemo !== undefined ? patch.staffMemo : (a.staffMemo || '');
      var contactedAt = a.contactedAt || (newStatus === 'CONTACTED' ? now : '');

      sh.getRange(a._row, 20, 1, 6).setValues([[
        safeCell_(newStatus),
        safeCell_(newAssignee),
        safeCell_(newMemo),
        contactedAt,
        now,
        u.email,
      ]]);

      logAudit_(u.email, 'UPDATE_APP', appId, a.status + ' -> ' + newStatus);
      if (patch.status && patch.status !== a.status) {
        try {
          notifyAppStatus_({ appId: appId, team: a.team }, u.name || u.email, newStatus, ss);
        } catch (e) { /* ignore */ }
      }
      return { ok: true, status: newStatus, assignee: newAssignee, contactedAt: contactedAt };
    }
  }
  throw new Error('신청 내역을 찾을 수 없습니다.');
}

function exportApplications(filter) {
  var u = requireRole_('TEAM_ADMIN');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Applications').filter(function (a) {
    if (u.role !== 'SUPER_ADMIN' && String(a.team || '').trim() !== u.team) return false;
    if (filter && filter.status && filter.status !== 'PENDING_ONLY' && a.status !== filter.status) return false;
    return true;
  });

  var header = ['접수번호','접수일시','프로그램명','사업팀','신청인구분','이름','전화번호','생년월일','장애유무','장애유형','등록여부','문의내용','상태','담당자','상담메모'];
  var lines = [toCsvLine_(header)];
  rows.forEach(function (a) {
    lines.push(toCsvLine_([
      a.appId, a.createdAt, a.programName, a.team, a.applicantType, a.name, a.phone, fmtDateVal_(a.birthDate),
      a.hasDisability, a.disabilityType, a.registered, a.inquiry, a.status, a.assignee, a.staffMemo
    ]));
  });
  logAudit_(u.email, 'EXPORT', 'Applications', rows.length + '건');
  return '\uFEFF' + lines.join('\r\n');
}


// ===== Csv.gs =====
/**
 * Csv.gs — CSV 일괄 자동 등록 (27개 상세 양식 + 8개 간편 양식 모두 자동 인식)
 * 간편 양식 8개 항목: 생애주기, 프로그램명, 내용, 대상, 정원, 기간, 사업팀명, 문의
 */
var STATUS_LABEL_TO_CODE_ = {
  '작성중': 'DRAFT', '게시': 'PUBLISHED', '보류': 'ON_HOLD', '종결': 'CLOSED',
  'DRAFT': 'DRAFT', 'PUBLISHED': 'PUBLISHED', 'ON_HOLD': 'ON_HOLD', 'CLOSED': 'CLOSED',
};

/** 생애주기/카테고리 한글/복수 표기 → 표준 코드 배열 (• · ㆍ ・ ∙ 등 모든 중점 지원) */
function parseLifecyclesCsv_(raw, lifeMap) {
  var s = String(raw || '').trim().replace(/[•·ㆍ・∙‧]/g, '·');
  if (!s) return [];
  var compact = s.replace(/\s+/g, '');
  if (lifeMap[compact]) return [lifeMap[compact]];
  var out = [];
  if (/지역사회|지역주민|지역/.test(compact)) out.push('COMMUNITY');
  if (/영유아|아동|초등|유아/.test(compact)) out.push('INFANT_CHILD');
  if (/청·?장년|청소년|청년|성인/.test(compact) && !/중장년/.test(compact)) out.push('YOUTH_ADULT');
  if (/중·?고령|중장년|고령|어르신|노인/.test(compact)) out.push('MIDDLE_SENIOR');
  if (/전연령|전생애|가족|전체/.test(compact)) out.push('ALL_AGE');
  if (out.length) return out;

  var parts = s.split(/[|·,\/\s]+/).filter(Boolean);
  for (var i = 0; i < parts.length; i++) {
    var code = lifeMap[parts[i].trim()];
    if (code && out.indexOf(code) < 0) out.push(code);
  }
  return out;
}

/** 대상 텍스트에서 연령(ageMin, ageMax) 자동 추출 (예: "독립보행이 가능한 5세~13세" -> 5, 13) */
function extractAgesFromTarget_(target) {
  var s = String(target || '');
  var m = /(\d{1,2})\s*세?\s*[~\-–]\s*(\d{1,3})\s*세/.exec(s);
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  var mMin = /(\d{1,2})\s*세\s*이상/.exec(s);
  if (mMin) return { min: Number(mMin[1]), max: 120 };
  var mMax = /(\d{1,2})\s*세\s*이하/.exec(s);
  if (mMax) return { min: 0, max: Number(mMax[1]) };
  return { min: '', max: '' };
}

/** 대상 텍스트에서 대상유형 코드 자동 추론 */
function inferTargetTags_(target, content) {
  var s = String(target || '') + ' ' + String(content || '');
  var tags = [];
  if (/발달장애|지적장애|자폐|경계선|심리운동/.test(s)) tags.push('DD');
  if (/지체|뇌병변|휠체어/.test(s)) tags.push('PD');
  if (/시각장애/.test(s)) tags.push('VI');
  if (/청각|언어장애|수어/.test(s)) tags.push('HI');
  if (/정신장애/.test(s)) tags.push('MH');
  if (/가족|보호자|부모/.test(s)) tags.push('FAMILY');
  if (/지역주민/.test(s)) tags.push('RESIDENT');
  if (!tags.length) tags.push('ALL');
  return tags.join('|');
}

/** 단일 '기간' 텍스트("1월 ~ 12월 (격월 1회 진행)")에서 2027년 시작/종료일 및 일정 추출 */
function parsePeriodField_(rawPeriod) {
  var s = String(rawPeriod || '').replace(/\r\n?/g, '\n').trim();
  if (!s) return { start: '', end: '', schedule: '' };
  var schedule = s.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();

  // YYYY-MM-DD ~ YYYY-MM-DD
  var fullRange = /(\d{4}[.\-\/]\d{1,2}[.\-\/]\d{1,2})\s*[~\-–]\s*(\d{4}[.\-\/]\d{1,2}[.\-\/]\d{1,2})/.exec(s);
  if (fullRange) {
    return { start: fmtDateVal_(fullRange[1]), end: fmtDateVal_(fullRange[2]), schedule: schedule };
  }
  // M월 ~ M월 (2027년 기준 자동 변환)
  var mRange = /(\d{1,2})\s*월\s*[~\-–]\s*(\d{1,2})\s*월/.exec(s);
  if (mRange) {
    var m1 = Math.max(1, Math.min(12, Number(mRange[1])));
    var m2 = Math.max(1, Math.min(12, Number(mRange[2])));
    var lastDay = new Date(Date.UTC(2027, m2, 0)).getUTCDate();
    var start = '2027-' + ('0' + m1).slice(-2) + '-01';
    var end = '2027-' + ('0' + m2).slice(-2) + '-' + ('0' + lastDay).slice(-2);
    return { start: start, end: end, schedule: schedule };
  }
  return { start: '', end: '', schedule: schedule };
}

/** 단일 '문의' 텍스트("070-4215--2276" 또는 "홍길동 070-4215-2200")에서 담당자/전화 분리 */
function parseContactField_(rawContact, fallbackName, fallbackPhone) {
  var s = String(rawContact || '').replace(/\r\n?/g, ' ').replace(/-{2,}/g, '-').trim();
  if (!s) return { managerName: fallbackName || '', contactPhone: fallbackPhone || '' };
  var phoneMatch = /(0\d{1,2}[-\s]?\d{3,4}[-\s]?\d{4})/.exec(s);
  var phone = phoneMatch ? phoneMatch[1].replace(/\s+/g, '-').replace(/-{2,}/g, '-') : (fallbackPhone || '');
  var rest = phoneMatch ? s.replace(phoneMatch[0], '').replace(/[()·:/\-]/g, ' ').trim() : '';
  return {
    managerName: rest || fallbackName || '',
    contactPhone: phone,
  };
}

/** 안내 행 · 예시 행 여부 판별 */
function isTemplateGuideRow_(r) {
  var life = pickCol_(r, ['lifecycle', '생애주기', '카테고리'], /생애주기|카테고리/).trim();
  var name = pickCol_(r, ['name', '프로그램명', '사업명'], /프로그램명|서비스명/).trim();
  if (!life && !name) return true;
  if (/^생애\s*주기별로/.test(life) || /^프로그램\/서비스\s*명/.test(name)) return true;
  if (/^예시$/.test(life)) return true;
  return false;
}

function normProgKey_(name, team, lifeStr) {
  var lf = String(lifeStr || '').split('|')[0].trim().toUpperCase() || 'ALL_AGE';
  return String(name || '').replace(/\s+/g, '').toLowerCase() + '||' + String(team || '').replace(/\s+/g, '').toLowerCase() + '||' + lf;
}

function parseRecruitModeCsv_(raw) {
  var s = String(raw || '').trim().toUpperCase();
  if (s === 'OPEN' || s === '모집중') return 'OPEN';
  if (s === 'ALWAYS' || s === '상시모집') return 'ALWAYS';
  if (s === 'CLOSED' || s === '모집완료' || s === '마감') return 'CLOSED';
  return 'UPCOMING';
}

/** 유연한 헤더 조회: 공백·줄바꿈·괄호 설명이 붙은 열 이름도 자동 매칭 */
function pickCol_(r, exactKeys, pattern) {
  for (var i = 0; i < exactKeys.length; i++) {
    var k = exactKeys[i];
    if (r[k] !== undefined && r[k] !== null && String(r[k]).trim() !== '') return String(r[k]);
  }
  if (pattern) {
    var keys = Object.keys(r || {});
    for (var j = 0; j < keys.length; j++) {
      var nk = keys[j].replace(/[\s\r\n]+/g, '');
      if (pattern.test(nk) && r[keys[j]] !== undefined && r[keys[j]] !== null && String(r[keys[j]]).trim() !== '') {
        return String(r[keys[j]]);
      }
    }
  }
  return '';
}

function importPrograms(rowsInput, mode, dryRun, fileName, defaultStatus) {
  var u = requireRole_('TEAM_ADMIN');
  var rows = rowsInput;
  if (typeof rows === 'string') {
    try { rows = JSON.parse(rows); } catch (e) { throw new Error('CSV 데이터 해석 오류: ' + e.message); }
  }
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('가져올 데이터가 없습니다.');
  if (rows.length > 1000) throw new Error('한 번에 최대 1,000행까지 가져올 수 있습니다.');
  var importMode = mode || 'new_only';

  var ss = getSS_();
  var settings = getSettingsMap_(ss);
  var fallbackStatus = (defaultStatus === 'DRAFT' || defaultStatus === 'PUBLISHED') ? defaultStatus : 'PUBLISHED';

  var codes = readSheetObjects_(ss, 'Codes');
  var lifeMap = {
    'INFANT_CHILD': 'INFANT_CHILD', '영유아·아동': 'INFANT_CHILD', '영유아': 'INFANT_CHILD', '아동': 'INFANT_CHILD', 'INFANT': 'INFANT_CHILD', 'CHILD': 'INFANT_CHILD',
    'YOUTH_ADULT': 'YOUTH_ADULT', '청·장년': 'YOUTH_ADULT', '청소년': 'YOUTH_ADULT', '청년': 'YOUTH_ADULT', '장년': 'YOUTH_ADULT', '성인': 'YOUTH_ADULT', 'YOUTH': 'YOUTH_ADULT', 'YOUNG_ADULT': 'YOUTH_ADULT',
    'MIDDLE_SENIOR': 'MIDDLE_SENIOR', '중·고령': 'MIDDLE_SENIOR', '중장년': 'MIDDLE_SENIOR', '어르신': 'MIDDLE_SENIOR', '고령': 'MIDDLE_SENIOR', '노인': 'MIDDLE_SENIOR', 'MIDDLE': 'MIDDLE_SENIOR', 'SENIOR': 'MIDDLE_SENIOR',
    'ALL_AGE': 'ALL_AGE', '전연령': 'ALL_AGE', '전생애': 'ALL_AGE', '가족': 'ALL_AGE', '가족·전생애': 'ALL_AGE', '전체': 'ALL_AGE', 'FAMILY': 'ALL_AGE',
    'COMMUNITY': 'COMMUNITY', '지역사회': 'COMMUNITY', '지역주민': 'COMMUNITY',
  };
  var targetMap = {};
  codes.forEach(function (c) {
    if (c.group === 'LIFECYCLE') {
      lifeMap[c.code] = c.code;
      lifeMap[c.label] = c.code;
      if (c.shortLabel) lifeMap[c.shortLabel] = c.code;
    } else if (c.group === 'TARGET') {
      targetMap[c.code] = c.code;
      targetMap[c.label] = c.code;
      if (c.shortLabel) targetMap[c.shortLabel] = c.code;
    }
  });

  var teamRows = readSheetObjects_(ss, 'Teams');
  var teamNames = {};
  teamRows.forEach(function (t) { teamNames[String(t.teamName || '').trim()] = t; });

  var existingRows = readSheetObjects_(ss, 'Programs');
  var existingById = {};
  var existingByNameTeam = {};
  existingRows.forEach(function (r) {
    var rid = String(r.id || '').trim();
    if (rid) existingById[rid] = r;
    var rLife = parseLifecyclesCsv_(String(r.lifecycle || ''), lifeMap);
    var key = normProgKey_(r.name, r.team, rLife[0] || 'ALL_AGE');
    if (r.status !== 'DELETED' && String(r.name || '').trim()) existingByNameTeam[key] = r;
  });

  var results = [];
  var validItems = [];
  var newTeamsToAdd = {};
  var skippedCount = 0;
  var dupSkippedCount = 0;
  var seenBatchKeys = {};
  var lastValidLife = ['ALL_AGE'];
  var lastValidTeam = u.team || '';

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    if (isTemplateGuideRow_(r)) {
      skippedCount++;
      results.push({ rowIndex: i + 1, ok: true, skipped: true, name: String(r.name || r['프로그램명'] || '(안내/예시 행)'), errors: ['안내·예시 행 자동 제외'] });
      continue;
    }

    var errs = [];
    var name = pickCol_(r, ['name', '프로그램명', '사업명'], /프로그램명|서비스명|사업명/).trim();
    if (!name) {
      skippedCount++;
      results.push({ rowIndex: i + 1, ok: true, skipped: true, name: '(빈 행)', errors: ['프로그램명 없음 제외'] });
      continue;
    }

    var rawLife = pickCol_(r, ['lifecycle', '생애주기', '카테고리'], /생애주기|카테고리/).trim();
    var mappedLife = rawLife ? parseLifecyclesCsv_(rawLife, lifeMap) : [];
    if (mappedLife.length) {
      lastValidLife = mappedLife;
    } else if (!rawLife && lastValidLife.length) {
      // 엑셀/시트 셀 병합으로 생애주기 칸이 비어 있는 경우 직전 행의 카테고리 자동 승계
      mappedLife = lastValidLife.slice();
    } else {
      mappedLife = ['ALL_AGE'];
    }

    var content = pickCol_(r, ['content', '내용', '프로그램내용'], /^내용|사업내용/).trim();
    var summary = pickCol_(r, ['summary', '한줄요약'], /요약/).trim();
    if (!summary && content) {
      summary = content.replace(/\r?\n/g, ' ').trim().slice(0, 60);
    }

    var target = pickCol_(r, ['target', '대상', '이용대상'], /^대상|이용대상/).trim();
    var rawTargetTags = pickCol_(r, ['targetTags', '대상유형'], /대상유형/).trim();
    var mappedTags = rawTargetTags
      ? rawTargetTags.split(/[|·,\/]/).map(function (s) { return targetMap[s.trim()] || ''; }).filter(Boolean).join('|')
      : inferTargetTags_(target, content);

    var extractedAge = extractAgesFromTarget_(target);
    var ageMin = r.ageMin !== undefined && r.ageMin !== '' ? r.ageMin : (r['최소연령'] !== undefined && r['최소연령'] !== '' ? r['최소연령'] : extractedAge.min);
    var ageMax = r.ageMax !== undefined && r.ageMax !== '' ? r.ageMax : (r['최대연령'] !== undefined && r['최대연령'] !== '' ? r['최대연령'] : extractedAge.max);

    // 기간 처리: 상세 양식(기간시작/기간종료/운영일정) 또는 간편 양식(기간) 모두 지원
    var parsedPeriod = parsePeriodField_(pickCol_(r, ['기간', 'period', '운영기간'], /^기간|운영기간/));
    var periodStart = fmtDateVal_(r.periodStart || r['기간시작']) || parsedPeriod.start;
    var periodEnd = fmtDateVal_(r.periodEnd || r['기간종료']) || parsedPeriod.end;
    var schedule = String(r.schedule || r['운영일정'] || parsedPeriod.schedule || '').trim();

    var rawTeam = (pickCol_(r, ['team', '사업팀명', '사업팀', '담당팀'], /사업팀|담당팀/) || '').trim();
    if (rawTeam) {
      lastValidTeam = rawTeam;
    } else if (lastValidTeam) {
      rawTeam = lastValidTeam;
    } else {
      rawTeam = u.team || '강동어울림복지관';
    }
    if (!rawTeam) errs.push('사업팀명 누락');
    if (rawTeam && !teamNames[rawTeam]) {
      if (u.role === 'SUPER_ADMIN') {
        newTeamsToAdd[rawTeam] = true;
      } else {
        errs.push('등록되지 않은 사업팀: ' + rawTeam);
      }
    }
    if (u.role !== 'SUPER_ADMIN' && rawTeam && rawTeam !== u.team) {
      errs.push('본인 소속팀(' + u.team + ')만 업로드 가능');
    }

    // 문의 처리: 상세 양식(담당자/문의전화) 또는 간편 양식(문의) 모두 지원
    var teamPhone = (teamNames[rawTeam] && teamNames[rawTeam].phone) || settings.ORG_PHONE || '02-478-0741';
    var parsedContact = parseContactField_(pickCol_(r, ['문의', 'contact', '문의처'], /^문의|연락처/), u.name || rawTeam, teamPhone);
    var managerName = String(r.managerName || r['담당자'] || parsedContact.managerName || '').trim();
    var contactPhone = String(r.contactPhone || r['문의전화'] || parsedContact.contactPhone || '').trim();

    var rawStatus = String(r.status || r['상태'] || '').trim();
    var status = rawStatus ? (STATUS_LABEL_TO_CODE_[rawStatus] || fallbackStatus) : fallbackStatus;

    var item = {
      id: String(r.id || r['프로그램ID'] || '').trim(),
      status: status,
      lifecycle: mappedLife.join('|'),
      name: name,
      nameShort: String(r.nameShort || r['모바일용제목'] || '').trim(),
      summary: summary,
      content: content,
      easyText: String(r.easyText || r['쉬운설명'] || '').trim(),
      target: target,
      targetTags: mappedTags,
      ageMin: ageMin,
      ageMax: ageMax,
      capacity: (r.capacity !== undefined && r.capacity !== '') ? r.capacity : (pickCol_(r, ['정원', '모집정원'], /정원/) || 0),
      periodStart: periodStart,
      periodEnd: periodEnd,
      schedule: schedule,
      recruitStart: fmtDateVal_(r.recruitStart || r['모집시작']),
      recruitEnd: fmtDateVal_(r.recruitEnd || r['모집종료']),
      team: rawTeam,
      managerName: managerName,
      contactPhone: contactPhone,
      contactExt: String(r.contactExt || r['내선'] || '').trim(),
      location: String(r.location || r['장소'] || '').trim(),
      fee: String(r.fee || r['이용료'] || '').trim(),
      imageKey: String(r.imageKey || r['대표이미지'] || '').trim(),
      featured: String(r.featured || r['추천'] || '').trim().toUpperCase() === 'Y' ? 'Y' : '',
      sortOrder: r.sortOrder !== undefined ? r.sortOrder : (r['정렬순서'] || ''),
      recruitMode: parseRecruitModeCsv_(r.recruitMode || r['모집상태'] || ''),
    };

    if (errs.length) {
      results.push({ rowIndex: i + 1, ok: false, name: name, errors: errs });
    } else {
      var nKey = normProgKey_(name, rawTeam, item.lifecycle);
      var isDup = (importMode === 'new_only') && (
        (item.id && !!existingById[item.id]) ||
        !!existingByNameTeam[nKey] ||
        !!seenBatchKeys[nKey]
      );
      if (isDup) {
        dupSkippedCount++;
        results.push({ rowIndex: i + 1, ok: true, skipped: true, duplicate: true, name: name, team: rawTeam, lifecycle: item.lifecycle, status: status, errors: ['기존 등록 중복 제외'] });
      } else {
        seenBatchKeys[nKey] = true;
        results.push({ rowIndex: i + 1, ok: true, name: name, team: rawTeam, lifecycle: item.lifecycle, status: status, errors: [] });
        validItems.push(item);
      }
    }
  }

  var successCount = validItems.length;
  var failCount = rows.length - successCount - skippedCount - dupSkippedCount;

  if (!dryRun && validItems.length > 0) {
    // SUPER_ADMIN이 신규 팀명이 포함된 CSV를 올리면 Teams 시트에 자동 등록
    var newTeamNames = Object.keys(newTeamsToAdd);
    if (newTeamNames.length > 0 && u.role === 'SUPER_ADMIN') {
      var teamSh = ss.getSheetByName('Teams');
      var nextOrd = teamRows.length + 1;
      newTeamNames.forEach(function (tn) {
        var tid = 'T' + ('00' + nextOrd).slice(-2);
        var shortN = tn.replace(/팀$/, '').slice(0, 4);
        var firstItem = validItems.find(function (x) { return x.team === tn; });
        teamSh.appendRow([tid, safeCell_(tn), safeCell_(shortN), '#2F62B8', 'planning', safeCell_((firstItem && firstItem.contactPhone) || settings.ORG_PHONE || '02-478-0741'), '', 'Y', 'Y', 'Y', nextOrd]);
        nextOrd++;
      });
      try { CacheService.getScriptCache().remove('boot:meta:v1'); } catch (e) { /* ignore */ }
    }

    var sh = ss.getSheetByName('Programs');
    if (!sh || sh.getLastRow() === 0) {
      setupSheetsOn_(ss);
      sh = ss.getSheetByName('Programs');
    }
    ensureRecruitModeCol_(sh);
    var now = nowISO_();
    var toAppend = [];

    // 일괄 추가용 시작 ID 순번 1회 계산 (중복 ID 방지)
    var maxNum = 0;
    existingRows.forEach(function (er) {
      var m = /^P27-(\d+)$/.exec(String(er.id || '').trim());
      if (m && Number(m[1]) > maxNum) maxNum = Number(m[1]);
    });

    for (var j = 0; j < validItems.length; j++) {
      var it = validItems[j];
      var ex = it.id ? existingById[it.id] : (importMode === 'upsert' ? existingByNameTeam[normProgKey_(it.name, it.team, it.lifecycle)] : null);
      var rawCap = String(it.capacity == null ? '' : it.capacity).trim();
      var capCell = (rawCap === '' || rawCap === '-' || rawCap === '없음') ? 0 : (/^\d+$/.test(rawCap) ? Number(rawCap) : safeCell_(rawCap));

      if (ex && importMode === 'upsert') {
        var upd = [
          ex.id, it.status, safeCell_(it.lifecycle), safeCell_(it.name), safeCell_(it.nameShort),
          safeCell_(it.summary), safeCell_(it.content), safeCell_(it.easyText), safeCell_(it.target), safeCell_(it.targetTags),
          it.ageMin === '' ? '' : Number(it.ageMin), it.ageMax === '' ? '' : Number(it.ageMax), capCell,
          it.periodStart, it.periodEnd, safeCell_(it.schedule), it.recruitStart, it.recruitEnd,
          safeCell_(it.team), safeCell_(it.managerName), safeCell_(it.contactPhone), safeCell_(it.contactExt),
          safeCell_(it.location), safeCell_(it.fee), safeCell_(it.imageKey), it.featured,
          it.sortOrder === '' ? '' : Number(it.sortOrder), ex.holdReason || '',
          ex.createdAt || now, ex.createdBy || u.email, now, u.email, ex.recruitMode || it.recruitMode || 'UPCOMING'
        ];
        sh.getRange(ex._row, 1, 1, PROG_COLS_.length).setValues([upd]);
      } else {
        maxNum++;
        var newId = 'P27-' + ('0000' + maxNum).slice(-4);
        toAppend.push([
          newId, it.status, safeCell_(it.lifecycle), safeCell_(it.name), safeCell_(it.nameShort),
          safeCell_(it.summary), safeCell_(it.content), safeCell_(it.easyText), safeCell_(it.target), safeCell_(it.targetTags),
          it.ageMin === '' ? '' : Number(it.ageMin), it.ageMax === '' ? '' : Number(it.ageMax), capCell,
          it.periodStart, it.periodEnd, safeCell_(it.schedule), it.recruitStart, it.recruitEnd,
          safeCell_(it.team), safeCell_(it.managerName), safeCell_(it.contactPhone), safeCell_(it.contactExt),
          safeCell_(it.location), safeCell_(it.fee), safeCell_(it.imageKey), it.featured,
          it.sortOrder === '' ? '' : Number(it.sortOrder), '', now, u.email, now, u.email, it.recruitMode || 'UPCOMING'
        ]);
      }
    }

    if (toAppend.length > 0) {
      sh.getRange(sh.getLastRow() + 1, 1, toAppend.length, PROG_COLS_.length).setValues(toAppend);
    }
    bumpDataVersion_(ss);
    var impSh = ss.getSheetByName('ImportLog');
    if (impSh) {
      impSh.appendRow([now, u.email, safeCell_(fileName || 'upload.csv'), rows.length, successCount, failCount, importMode + '/' + fallbackStatus + '/중복제외:' + dupSkippedCount]);
    }
    logAudit_(u.email, 'IMPORT', '', '신규 ' + successCount + '건 / 중복제외 ' + dupSkippedCount + '건 / 안내제외 ' + skippedCount + '건 / 실패 ' + failCount + '건');
  }

  return { dryRun: !!dryRun, total: rows.length, success: successCount, dupSkipped: dupSkippedCount, skipped: skippedCount, fail: failCount, results: results };
}

function exportPrograms(filter) {
  var u = requireRole_('TEAM_ADMIN');
  var list = listPrograms(filter);
  var header = ['프로그램ID','상태','생애주기','프로그램명','대상','정원','기간시작','기간종료','사업팀명','담당자'];
  var lines = [toCsvLine_(header)];
  list.forEach(function (p) {
    lines.push(toCsvLine_([p.id, p.status, p.lifecycle, p.name, p.target, p.capacity, p.periodStart, p.periodEnd, p.team, p.managerName]));
  });
  logAudit_(u.email, 'EXPORT', 'Programs', list.length + '건');
  return '\uFEFF' + lines.join('\r\n');
}


// ===== Settings.gs =====
/**
 * Settings.gs — 사이트 설정 및 팀별 Google Chat 웹훅 관리
 */
var WEBHOOK_RE_ = /^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[^\/]+\/messages\?.*key=.+&token=.+/;

function maskWebhook_(url) {
  var s = String(url || '').trim();
  if (!s) return '';
  return s.replace(/(token=[^&]{4})[^&]*/i, '$1****');
}

function getSettings() {
  var u = requireRole_('TEAM_ADMIN');
  var ss = getSS_();
  var settings = getSettingsMap_(ss);
  var teams = readSheetObjects_(ss, 'Teams')
    .filter(function (t) { return u.role === 'SUPER_ADMIN' || String(t.teamName || '').trim() === u.team; })
    .map(function (t) {
      return {
        teamId: String(t.teamId || ''),
        teamName: String(t.teamName || ''),
        phone: String(t.phone || ''),
        webhookMasked: maskWebhook_(t.chatWebhookUrl),
        hasWebhook: !!String(t.chatWebhookUrl || '').trim(),
        notifyNew: String(t.notifyNew || 'Y') !== 'N',
        notifyStatus: String(t.notifyStatus || 'Y') !== 'N',
      };
    });

  return {
    isSuper: u.role === 'SUPER_ADMIN',
    site: u.role === 'SUPER_ADMIN' ? {
      SITE_NOTICE: settings.SITE_NOTICE || '',
      APPLY_OPEN: settings.APPLY_OPEN || 'Y',
      RETENTION_DAYS: settings.RETENTION_DAYS || '365',
      SHOW_CLOSED: settings.SHOW_CLOSED || 'N',
      ORG_PHONE: settings.ORG_PHONE || '02-478-0741',
      ORG_ADDRESS: settings.ORG_ADDRESS || '',
      ORG_HOURS: settings.ORG_HOURS || '',
      GLOBAL_WEBHOOK_MASKED: maskWebhook_(settings.GLOBAL_WEBHOOK),
    } : null,
    teams: teams,
  };
}

function saveSettings(patch) {
  var u = requireRole_('SUPER_ADMIN');
  var ss = getSS_();
  var allowedKeys = ['SITE_NOTICE', 'APPLY_OPEN', 'RETENTION_DAYS', 'SHOW_CLOSED', 'ORG_PHONE', 'ORG_ADDRESS', 'ORG_HOURS'];
  allowedKeys.forEach(function (k) {
    if (patch[k] !== undefined) setSetting_(ss, k, String(patch[k]).trim());
  });
  if (patch.GLOBAL_WEBHOOK !== undefined && String(patch.GLOBAL_WEBHOOK).trim() !== '') {
    var gw = String(patch.GLOBAL_WEBHOOK).trim();
    if (!WEBHOOK_RE_.test(gw)) throw new Error('총괄 Google Chat 웹훅 URL 형식이 올바르지 않습니다.');
    setSetting_(ss, 'GLOBAL_WEBHOOK', gw);
  }
  bumpDataVersion_(ss);
  logAudit_(u.email, 'SETTINGS_UPDATE', 'Settings', '사이트 설정 저장');
  return { ok: true };
}

function saveTeamNotify(teamId, webhookUrl, notifyNew, notifyStatus) {
  var u = requireRole_('TEAM_ADMIN');
  var ss = getSS_();
  var sh = ss.getSheetByName('Teams');
  var rows = readSheetObjects_(ss, 'Teams');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].teamId || '').trim() === teamId) {
      assertTeamScope_(u, String(rows[i].teamName || '').trim());
      if (webhookUrl !== undefined && String(webhookUrl).trim() !== '') {
        var clean = String(webhookUrl).trim();
        if (!WEBHOOK_RE_.test(clean)) {
          throw new Error('Google Chat 웹훅 URL 형식이 올바르지 않습니다. (https://chat.googleapis.com/v1/spaces/...)');
        }
        sh.getRange(rows[i]._row, 7).setValue(clean);
      }
      sh.getRange(rows[i]._row, 8).setValue(notifyNew ? 'Y' : 'N');
      sh.getRange(rows[i]._row, 9).setValue(notifyStatus ? 'Y' : 'N');
      logAudit_(u.email, 'WEBHOOK_UPDATE', teamId, rows[i].teamName);
      return { ok: true };
    }
  }
  throw new Error('팀을 찾을 수 없습니다.');
}

function testWebhook(teamId) {
  var u = requireRole_('TEAM_ADMIN');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Teams');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].teamId || '').trim() === teamId) {
      assertTeamScope_(u, String(rows[i].teamName || '').trim());
      var url = String(rows[i].chatWebhookUrl || '').trim();
      if (!url) throw new Error('먼저 웹훅 URL을 저장해 주세요.');
      var ok = postWithRetry_(url, {
        cardsV2: [{
          cardId: 'test-' + Date.now(),
          card: {
            header: { title: '🔔 알림 테스트 성공', subtitle: rows[i].teamName + ' · 강동어울림복지관 2027' },
            sections: [{ widgets: [{ textParagraph: { text: (u.name || u.email) + '님이 보낸 테스트 메시지입니다.' } }] }],
          },
        }],
      });
      if (!ok) throw new Error('챗 스페이스 전송에 실패했습니다. 웹훅 URL을 확인해 주세요.');
      return { ok: true };
    }
  }
  throw new Error('팀을 찾을 수 없습니다.');
}


// ===== Staff.gs =====
/**
 * Staff.gs — 직원 승인·권한 변경 및 감사 로그 조회 (SUPER_ADMIN 전용)
 */
function listStaff() {
  requireRole_('SUPER_ADMIN');
  var ss = getSS_();
  return readSheetObjects_(ss, 'Staff').map(function (s) {
    return {
      email: String(s.email || ''),
      name: String(s.name || ''),
      team: String(s.team || ''),
      position: String(s.position || ''),
      ext: String(s.ext || ''),
      role: String(s.role || 'PENDING'),
      createdAt: String(s.createdAt || ''),
      lastLoginAt: String(s.lastLoginAt || ''),
    };
  });
}

function updateStaff(email, patch) {
  var u = requireRole_('SUPER_ADMIN');
  var targetEmail = String(email || '').toLowerCase().trim();
  var allowedRoles = ['PENDING', 'STAFF', 'TEAM_ADMIN', 'SUPER_ADMIN', 'DISABLED'];
  if (patch.role && allowedRoles.indexOf(patch.role) < 0) {
    throw new Error('유효하지 않은 권한입니다.');
  }

  var ss = getSS_();
  var sh = ss.getSheetByName('Staff');
  var rows = readSheetObjects_(ss, 'Staff');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].email || '').toLowerCase().trim() === targetEmail) {
      var s = rows[i];
      var nextRole = patch.role || s.role;
      var nextTeam = patch.team !== undefined ? patch.team : s.team;
      sh.getRange(s._row, 3).setValue(safeCell_(nextTeam));
      sh.getRange(s._row, 6).setValue(nextRole);
      if (s.role === 'PENDING' && nextRole !== 'PENDING') {
        sh.getRange(s._row, 8).setValue(nowISO_());
        sh.getRange(s._row, 9).setValue(u.email);
      }
      invalidateStaffCache_(targetEmail);
      logAudit_(u.email, 'STAFF_UPDATE', targetEmail, s.role + ' -> ' + nextRole + ' (' + nextTeam + ')');
      return { ok: true };
    }
  }
  throw new Error('직원을 찾을 수 없습니다.');
}

/** 관리자용 직원 비밀번호 초기화 (다음 로그인 시 새 4자리 재설정) */
function resetStaffPin(email) {
  var u = requireRole_('SUPER_ADMIN');
  var targetEmail = String(email || '').toLowerCase().trim();
  var ss = getSS_();
  var sh = ss.getSheetByName('Staff');
  ensurePinCol_(sh);
  var rows = readSheetObjects_(ss, 'Staff');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].email || '').toLowerCase().trim() === targetEmail) {
      sh.getRange(rows[i]._row, 11).setValue('');
      invalidateStaffCache_(targetEmail);
      clearPinVerified_(targetEmail);
      logAudit_(u.email, 'PIN_RESET', targetEmail, '비밀번호 초기화');
      return { ok: true };
    }
  }
  throw new Error('직원을 찾을 수 없습니다.');
}

function getAuditLog(limit) {
  requireRole_('SUPER_ADMIN');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'AuditLog');
  var max = Math.min(200, Number(limit) || 100);
  return rows.slice(-max).reverse();
}


// ===== PublicApi.gs =====
/**
 * PublicApi.gs — 단일 GAS 웹앱에서 공개 홈페이지 API(meta · programs · program · apply)까지 통합 제공
 * - 이미 '모든 사용자'로 배포된 관리 콘솔 URL(ADMIN_URL) 하나로 모바일/PC 공개 홈페이지와 관리 콘솔이 즉시 연동됩니다.
 * - 개인정보 및 내부 필드(웹훅 URL, 내부 메모 등)는 공개 응답에서 완전 제외됩니다.
 */
var PUB_DEFAULT_AGE_GROUPS_ = [
  { code: '0-6',   label: '미취학(0~6세)',   min: 0,  max: 6 },
  { code: '7-12',  label: '초등(7~12세)',    min: 7,  max: 12 },
  { code: '13-18', label: '중고등(13~18세)', min: 13, max: 18 },
  { code: '20s',   label: '20대',            min: 20, max: 29 },
  { code: '30s',   label: '30대',            min: 30, max: 39 },
  { code: '40s',   label: '40대',            min: 40, max: 49 },
  { code: '50s',   label: '50대',            min: 50, max: 59 },
  { code: '60p',   label: '60대 이상',       min: 60, max: 120 },
];

function pubApiError_(code, publicMessage) {
  var err = new Error(publicMessage || code);
  err.code = code;
  err.publicMessage = publicMessage || '요청을 처리하지 못했습니다.';
  return err;
}

function pubDaysBetween_(a, b) {
  if (!a || !b) return NaN;
  var pa = a.split('-').map(Number);
  var pb = b.split('-').map(Number);
  if (pa.length !== 3 || pb.length !== 3) return NaN;
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}

function pubCachePutBig_(key, obj, ttlSec) {
  try {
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
  } catch (e) { /* ignore cache quota */ }
}

function pubCacheGetBig_(key) {
  try {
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
    return JSON.parse(buf);
  } catch (e) {
    return null;
  }
}

function handlePublicGet_(action, params) {
  return handlePublicWrap_(function () {
    if (action === 'meta')     return pubGetMeta_();
    if (action === 'programs') return pubGetPrograms_(Number(params.v || 0));
    if (action === 'program')  return pubGetProgram_(params.id);
    if (action === 'ping')     return { time: new Date().toISOString(), unified: true };
    throw pubApiError_('NOT_FOUND', '알 수 없는 요청입니다.');
  });
}

function handlePublicApplyPost_(body) {
  return handlePublicWrap_(function () {
    return pubSubmitApplication_(body);
  });
}

function handlePublicWrap_(fn) {
  var out;
  try {
    out = { ok: true, data: fn() };
  } catch (err) {
    var code = (err && err.code) || 'SERVER';
    if (code === 'SERVER') {
      logAudit_('system', 'PUBLIC_API_ERROR', '', String((err && err.message) || err));
    }
    out = {
      ok: false,
      error: {
        code: code,
        message: (err && err.publicMessage) || '잠시 후 다시 시도해 주세요.',
      },
    };
  }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

function pubGetMeta_() {
  var ss = getSS_();
  var settings = getSettingsMap_(ss);
  var ver = Number(settings.DATA_VERSION || 1);
  var cacheKey = 'pub:meta:v' + ver;
  var cached = pubCacheGetBig_(cacheKey);
  if (cached) return cached;

  var codeRows = readSheetObjects_(ss, 'Codes');
  codeRows.sort(function (a, b) { return (Number(a.order) || 999) - (Number(b.order) || 999); });

  var lifecycles = [];
  var targets = [];
  var disabilityTypes = [];
  for (var i = 0; i < codeRows.length; i++) {
    var r = codeRows[i];
    var grp = String(r.group || '').trim().toUpperCase();
    if (grp === 'LIFECYCLE') {
      lifecycles.push({
        code: String(r.code || '').trim(),
        label: String(r.label || '').trim(),
        shortLabel: String(r.shortLabel || r.label || '').trim(),
        ageText: String(r.extra || '').trim(),
        icon: String(r.icon || 'family').trim(),
      });
    } else if (grp === 'TARGET') {
      targets.push({
        code: String(r.code || '').trim(),
        label: String(r.label || '').trim(),
        shortLabel: String(r.shortLabel || r.label || '').trim(),
        icon: String(r.icon || 'all').trim(),
      });
    } else if (grp === 'DISABILITY') {
      disabilityTypes.push(String(r.label || r.code || '').trim());
    }
  }

  var teamRows = readSheetObjects_(ss, 'Teams')
    .filter(function (t) { return String(t.active || 'Y').toUpperCase() !== 'N'; })
    .sort(function (a, b) { return (Number(a.order) || 999) - (Number(b.order) || 999); });

  var teams = teamRows.map(function (t) {
    return {
      id: String(t.teamId || '').trim(),
      name: String(t.teamName || '').trim(),
      shortName: String(t.shortName || t.teamName || '').trim(),
      color: String(t.color || '#2F62B8').trim(),
      icon: String(t.icon || 'planning').trim(),
      phone: String(t.phone || settings.ORG_PHONE || '02-478-0741').trim(),
    };
  });

  var out = {
    lifecycles: lifecycles,
    targets: targets,
    ageGroups: PUB_DEFAULT_AGE_GROUPS_,
    disabilityTypes: disabilityTypes,
    teams: teams,
    notice: settings.SITE_NOTICE || '',
    applyOpen: String(settings.APPLY_OPEN || 'Y').toUpperCase() !== 'N',
    org: {
      name: '강동어울림복지관',
      phone: settings.ORG_PHONE || '02-478-0741',
      address: settings.ORG_ADDRESS || '서울특별시 강동구 올림픽로 741',
      hours: settings.ORG_HOURS || '평일 09:00~18:00 (주말·공휴일 휴관)',
    },
  };
  pubCachePutBig_(cacheKey, out, 21600);
  return out;
}

function pubComputeDisplayState_(status, recruitStart, recruitEnd, today, recruitMode) {
  if (status === 'ON_HOLD') {
    return { displayStatus: 'ON_HOLD', dday: null, canApply: false, applyBlockedReason: '잠시 접수를 중단했어요' };
  }
  if (status === 'CLOSED') {
    return { displayStatus: 'CLOSED', dday: null, canApply: false, applyBlockedReason: '종결된 프로그램이에요' };
  }
  var mode = String(recruitMode || '').trim().toUpperCase();
  if (mode === 'UPCOMING') return { displayStatus: 'UPCOMING', dday: null, canApply: false, applyBlockedReason: '모집 예정이에요' };
  if (mode === 'OPEN')     return { displayStatus: 'OPEN', dday: null, canApply: true, applyBlockedReason: '' };
  if (mode === 'CLOSED')   return { displayStatus: 'CLOSED', dday: null, canApply: false, applyBlockedReason: '모집이 완료되었어요' };
  if (mode === 'ALWAYS')   return { displayStatus: 'ALWAYS', dday: null, canApply: true, applyBlockedReason: '' };

  if (recruitStart && today < recruitStart) {
    var untilStart = pubDaysBetween_(today, recruitStart);
    var p = recruitStart.split('-').map(Number);
    return { displayStatus: 'UPCOMING', dday: untilStart, canApply: false, applyBlockedReason: p[1] + '월 ' + p[2] + '일부터 신청할 수 있어요' };
  }
  if (recruitEnd && today > recruitEnd) {
    return { displayStatus: 'CLOSED', dday: null, canApply: false, applyBlockedReason: '모집이 마감되었어요' };
  }
  if (recruitEnd) {
    var left = pubDaysBetween_(today, recruitEnd);
    return { displayStatus: left <= 7 ? 'CLOSING_SOON' : 'OPEN', dday: left, canApply: true, applyBlockedReason: '' };
  }
  return { displayStatus: 'UPCOMING', dday: null, canApply: false, applyBlockedReason: '모집 예정이에요' };
}

function pubBuildPrograms_(ss, settings) {
  var today = todayKST_();
  var showClosed = String(settings.SHOW_CLOSED || 'N').toUpperCase() === 'Y';

  var teamRows = readSheetObjects_(ss, 'Teams');
  var teamById = {};
  var teamByName = {};
  for (var i = 0; i < teamRows.length; i++) {
    var tr = teamRows[i];
    var tid = String(tr.teamId || '').trim();
    var tname = String(tr.teamName || '').trim();
    if (tid) teamById[tid] = tname;
    if (tname) teamByName[tname] = tid || tname;
  }

  var lifeNameToCode = {
    'INFANT_CHILD': 'INFANT_CHILD', '영유아·아동': 'INFANT_CHILD', '영유아아동': 'INFANT_CHILD', '영유아': 'INFANT_CHILD', '아동': 'INFANT_CHILD',
    'YOUTH_ADULT': 'YOUTH_ADULT', '청·장년': 'YOUTH_ADULT', '청장년': 'YOUTH_ADULT', '청소년': 'YOUTH_ADULT', '청년': 'YOUTH_ADULT', '장년': 'YOUTH_ADULT', '성인': 'YOUTH_ADULT',
    'MIDDLE_SENIOR': 'MIDDLE_SENIOR', '중·고령': 'MIDDLE_SENIOR', '중고령': 'MIDDLE_SENIOR', '중장년': 'MIDDLE_SENIOR', '어르신': 'MIDDLE_SENIOR', '고령': 'MIDDLE_SENIOR', '노인': 'MIDDLE_SENIOR',
    'ALL_AGE': 'ALL_AGE', '전연령': 'ALL_AGE', '전생애': 'ALL_AGE', '가족': 'ALL_AGE', '가족·전생애': 'ALL_AGE', '전체': 'ALL_AGE',
    'COMMUNITY': 'COMMUNITY', '지역사회': 'COMMUNITY', '지역주민': 'COMMUNITY'
  };

  var rows = readSheetObjects_(ss, 'Programs');
  var list = [];
  for (var r = 0; r < rows.length; r++) {
    var p = rows[r];
    var st = String(p.status || '').trim().toUpperCase();
    if (st === 'DRAFT' || st === 'DELETED' || !st) continue;
    if (st === 'CLOSED' && !showClosed) continue;

    var id = String(p.id || '').trim();
    var name = String(p.name || '').trim();
    if (!id || !name) continue;

    var recruitStart = fmtDateVal_(p.recruitStart);
    var recruitEnd = fmtDateVal_(p.recruitEnd);
    var state = pubComputeDisplayState_(st, recruitStart, recruitEnd, today, p.recruitMode);

    var rawTeam = String(p.team || '').trim();
    var teamId = teamById[rawTeam] ? rawTeam : (teamByName[rawTeam] || rawTeam);
    var teamName = teamById[rawTeam] || rawTeam;

    var rawLifeNorm = String(p.lifecycle || '').trim().replace(/[•·ㆍ・∙‧]/g, '·').replace(/\s+/g, '');
    var lifeArr = [];
    if (lifeNameToCode[rawLifeNorm]) {
      lifeArr = [lifeNameToCode[rawLifeNorm]];
    } else {
      if (/지역사회|지역주민|지역/.test(rawLifeNorm)) lifeArr.push('COMMUNITY');
      if (/영유아|아동|초등|유아/.test(rawLifeNorm)) lifeArr.push('INFANT_CHILD');
      if (/청·?장년|청소년|청년|성인/.test(rawLifeNorm) && !/중장년/.test(rawLifeNorm)) lifeArr.push('YOUTH_ADULT');
      if (/중·?고령|중장년|고령|어르신|노인/.test(rawLifeNorm)) lifeArr.push('MIDDLE_SENIOR');
      if (/전연령|전생애|가족|전체/.test(rawLifeNorm)) lifeArr.push('ALL_AGE');
      if (!lifeArr.length) {
        lifeArr = rawLifeNorm.split(/[|·,\/]/).map(function (s) { return lifeNameToCode[s.trim()] || s.trim(); }).filter(Boolean);
      }
      if (!lifeArr.length) lifeArr = ['ALL_AGE'];
    }
    var tagArr = String(p.targetTags || '').split(/[|·,\/]/).map(function (s) { return s.trim(); }).filter(Boolean);
    var pStart = fmtDateVal_(p.periodStart);
    var pEnd = fmtDateVal_(p.periodEnd);
    var pText = (!pStart && p.periodStart) ? String(p.periodStart).trim() : '';
    var capVal = (p.capacity === '' || p.capacity == null) ? 0 : (/^\d+$/.test(String(p.capacity).trim()) ? Number(p.capacity) : String(p.capacity).trim());

    list.push({
      id: id,
      lifecycle: lifeArr,
      name: name,
      nameShort: String(p.nameShort || '').trim(),
      summary: String(p.summary || '').trim(),
      content: String(p.content || '').trim(),
      easyText: String(p.easyText || '').trim(),
      target: String(p.target || '').trim(),
      targetTags: tagArr,
      ageMin: p.ageMin === '' || p.ageMin == null ? null : Number(p.ageMin),
      ageMax: p.ageMax === '' || p.ageMax == null ? null : Number(p.ageMax),
      capacity: capVal,
      periodStart: pStart,
      periodEnd: pEnd,
      periodText: pText,
      schedule: String(p.schedule || '').trim(),
      recruitStart: recruitStart,
      recruitEnd: recruitEnd,
      team: teamId,
      teamName: teamName,
      managerName: String(p.managerName || '').trim(),
      contactPhone: String(p.contactPhone || settings.ORG_PHONE || '02-478-0741').trim(),
      contactExt: String(p.contactExt || '').trim(),
      location: String(p.location || '').trim(),
      fee: String(p.fee || '').trim(),
      imageKey: String(p.imageKey || '').trim(),
      featured: String(p.featured || '').trim().toUpperCase() === 'Y',
      sortOrder: p.sortOrder === '' || p.sortOrder == null ? 9999 : Number(p.sortOrder),
      recruitMode: String(p.recruitMode || state.displayStatus || 'UPCOMING').trim().toUpperCase(),
      displayStatus: state.displayStatus,
      dday: state.dday,
      canApply: state.canApply,
      applyBlockedReason: state.applyBlockedReason,
    });
  }
  return list;
}

function pubGetPrograms_(clientVersion) {
  var ss = getSS_();
  var settings = getSettingsMap_(ss);
  var version = Number(settings.DATA_VERSION || 1);
  var today = todayKST_();
  var cacheKey = 'pub:programs:v' + version + ':' + today;

  if (clientVersion && clientVersion === version) {
    return { notModified: true, version: version };
  }
  var cached = pubCacheGetBig_(cacheKey);
  if (cached) return cached;

  var payload = {
    version: version,
    updatedAt: nowISO_(),
    programs: pubBuildPrograms_(ss, settings),
  };
  pubCachePutBig_(cacheKey, payload, 21600);
  return payload;
}

function pubGetProgram_(id) {
  var cleanId = String(id || '').trim();
  if (!cleanId) throw pubApiError_('NOT_FOUND', '프로그램을 찾을 수 없습니다.');
  var res = pubGetPrograms_(0);
  var list = res.programs || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === cleanId) return list[i];
  }
  throw pubApiError_('NOT_FOUND', '프로그램을 찾을 수 없습니다.');
}

function pubSubmitApplication_(body) {
  if (body.hp && String(body.hp).trim() !== '') {
    throw pubApiError_('VALIDATION', '정상적인 신청 요청이 아닙니다.');
  }
  if (body.elapsedMs !== undefined) {
    if (Number(body.elapsedMs) < 1200) {
      throw pubApiError_('VALIDATION', '잠시 후 다시 신청해 주세요.');
    }
  } else {
    var t0 = Number(body.t0 || 0);
    if (t0 && t0 <= Date.now() && (Date.now() - t0) < 1500) {
      throw pubApiError_('VALIDATION', '잠시 후 다시 신청해 주세요.');
    }
  }

  var p = body.payload || {};
  var programId = String(p.programId || '').trim();
  var name = String(p.name || '').trim();
  var rawPhone = String(p.phone || '').trim();
  var phone = rawPhone.replace(/\D/g, '');
  if (rawPhone.indexOf('+82') === 0 && phone.indexOf('82') === 0) phone = '0' + phone.slice(2);
  else if (phone.indexOf('8210') === 0 && phone.length >= 11) phone = '0' + phone.slice(2);
  var birthDate = fmtDateVal_(p.birthDate);
  var hasDisability = String(p.hasDisability || '').trim().toUpperCase();
  var disabilityType = String(p.disabilityType || '').trim();
  var registered = String(p.registered || '').trim().toUpperCase();
  var applicantType = String(p.applicantType || 'SELF').trim().toUpperCase();
  var inquiry = String(p.inquiry || '').trim().slice(0, 500);
  var guardianName = String(p.guardianName || '').trim();
  var rawGPhone = String(p.guardianPhone || '').trim();
  var guardianPhone = rawGPhone.replace(/\D/g, '');
  if (rawGPhone.indexOf('+82') === 0 && guardianPhone.indexOf('82') === 0) guardianPhone = '0' + guardianPhone.slice(2);
  else if (guardianPhone.indexOf('8210') === 0 && guardianPhone.length >= 11) guardianPhone = '0' + guardianPhone.slice(2);
  var guardianRelation = String(p.guardianRelation || '').trim();
  var consentPrivacy = String(p.consentPrivacy || '').trim().toUpperCase();
  var consentSensitive = String(p.consentSensitive || '').trim().toUpperCase();

  if (!programId) throw pubApiError_('VALIDATION', '프로그램을 선택해 주세요.');
  if (name.length < 2 || name.length > 20) throw pubApiError_('VALIDATION', '이름은 2~20자로 입력해 주세요.');
  if (!/^(01[016789]|02|0[3-6][1-5]|070)\d{7,8}$/.test(phone)) {
    throw pubApiError_('VALIDATION', '전화번호를 정확히 입력해 주세요.');
  }
  if (!birthDate) throw pubApiError_('VALIDATION', '생년월일을 정확히 입력해 주세요.');
  if (['Y', 'N', 'U'].indexOf(hasDisability) === -1) throw pubApiError_('VALIDATION', '장애 유무를 선택해 주세요.');
  if (hasDisability === 'Y' && !disabilityType) throw pubApiError_('VALIDATION', '장애 유형을 선택해 주세요.');
  if (['Y', 'N', 'U'].indexOf(registered) === -1) throw pubApiError_('VALIDATION', '복지관 등록 여부를 선택해 주세요.');
  if (['SELF', 'FAMILY', 'ORG'].indexOf(applicantType) === -1) applicantType = 'SELF';
  if (consentPrivacy !== 'Y') throw pubApiError_('VALIDATION', '개인정보 수집·이용 동의가 필요합니다.');
  if (hasDisability === 'Y' && consentSensitive !== 'Y') {
    throw pubApiError_('VALIDATION', '장애 정보 입력 시 민감정보 처리 동의가 필요합니다.');
  }

  var today = todayKST_();
  var bp = birthDate.split('-').map(Number);
  var tp = today.split('-').map(Number);
  var age = tp[0] - bp[0] - (tp[1] < bp[1] || (tp[1] === bp[1] && tp[2] < bp[2]) ? 1 : 0);
  if (age < 14) {
    if (guardianName.length < 2 || !/^(01[016789]|02|0[3-6][1-5]|070)\d{7,8}$/.test(guardianPhone) || !guardianRelation) {
      throw pubApiError_('VALIDATION', '만 14세 미만 참여자는 보호자 정보를 모두 입력해 주세요.');
    }
  } else {
    guardianName = '';
    guardianPhone = '';
    guardianRelation = '';
  }

  var ss = getSS_();
  var settings = getSettingsMap_(ss);
  if (String(settings.APPLY_OPEN || 'Y').toUpperCase() === 'N') {
    throw pubApiError_('CLOSED', '현재 온라인 신청을 잠시 중단하고 있어요. 전화로 문의해 주세요.');
  }
  var prog = null;
  try {
    prog = pubGetProgram_(programId);
  } catch (e) {
    prog = null;
  }
  if (prog) {
    if (!prog.canApply) {
      throw pubApiError_('CLOSED', prog.applyBlockedReason || '현재 신청할 수 없는 프로그램이에요.');
    }
  } else {
    var sheetProgRows = readSheetObjects_(ss, 'Programs').filter(function (r) {
      return String(r.status || '') !== 'DELETED' && String(r.name || '').trim() !== '';
    });
    if (sheetProgRows.length > 0) {
      throw pubApiError_('NOT_FOUND', '프로그램을 찾을 수 없습니다.');
    }
    prog = {
      id: programId,
      name: String(p.programName || programId).trim().slice(0, 100),
      team: String(p.programTeam || '강동어울림복지관').trim().slice(0, 40),
      teamName: String(p.programTeam || '강동어울림복지관').trim().slice(0, 40),
      contactPhone: String(p.programPhone || settings.ORG_PHONE || '02-478-0741').trim().slice(0, 30),
      canApply: true,
    };
  }

  var cache = CacheService.getScriptCache();
  var phoneHash = sha256HexAdmin_(phone);
  var dupKey = 'rl:' + phoneHash + ':' + programId;
  if (cache.get(dupKey)) {
    throw pubApiError_('DUPLICATE', '이미 접수되었어요. 담당자가 곧 연락드릴게요.');
  }
  var dayKey = 'rl:' + phoneHash + ':' + today;
  var dayCnt = Number(cache.get(dayKey) || 0);
  if (dayCnt >= 10) {
    throw pubApiError_('RATE_LIMIT', '하루 신청 가능 횟수를 초과했어요. 전화로 문의해 주세요.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw pubApiError_('SERVER', '접수가 몰리고 있어요. 잠시 후 다시 시도해 주세요.');
  }

  var appId = '';
  var nowIso = nowISO_();
  var retentionDays = Number(settings.RETENTION_DAYS || 365);
  var purgeDate = Utilities.formatDate(new Date(Date.now() + retentionDays * 86400000), 'Asia/Seoul', 'yyyy-MM-dd');

  try {
    var sh = ss.getSheetByName('Applications');
    if (!sh || sh.getLastRow() === 0) {
      setupSheetsOn_(ss);
      sh = ss.getSheetByName('Applications');
    }
    if (!sh) throw pubApiError_('SERVER', '신청 저장소를 찾을 수 없습니다.');
    ensureSheetCols_(sh, 26);

    var prefix = 'A' + today.slice(2, 4) + '-' + today.slice(5, 7) + today.slice(8, 10) + '-';
    var lastRow = sh.getLastRow();
    var seq = 1;
    if (lastRow >= 2) {
      var ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
      for (var i = ids.length - 1; i >= 0; i--) {
        var existing = String(ids[i][0] || '');
        if (existing.indexOf(prefix) === 0) {
          var num = Number(existing.slice(prefix.length));
          if (num >= seq) seq = num + 1;
        }
      }
    }
    appId = prefix + ('0000' + seq).slice(-4);

    var matchedAssignee = pubMatchStaffForProgram_(ss, prog.teamName || prog.team, prog.contactPhone || '');

    sh.appendRow([
      safeCell_(appId), nowIso, safeCell_(prog.id), safeCell_(prog.name), safeCell_(prog.teamName || prog.team),
      safeCell_(applicantType), safeCell_(name), safeCell_(phone), safeCell_(birthDate), safeCell_(hasDisability),
      safeCell_(hasDisability === 'Y' ? disabilityType : ''), safeCell_(registered), safeCell_(inquiry),
      safeCell_(guardianName), safeCell_(guardianPhone), safeCell_(guardianRelation),
      consentPrivacy, hasDisability === 'Y' ? consentSensitive : '', nowIso,
      'NEW', safeCell_(matchedAssignee), '', '', nowIso, 'public-web', purgeDate,
    ]);
  } finally {
    lock.releaseLock();
  }

  cache.put(dupKey, '1', 600);
  cache.put(dayKey, String(dayCnt + 1), 86400);

  var teamRows = readSheetObjects_(ss, 'Teams');
  var teamObj = null;
  for (var ti = 0; ti < teamRows.length; ti++) {
    if (String(teamRows[ti].teamId || '').trim() === prog.team || String(teamRows[ti].teamName || '').trim() === prog.teamName) {
      teamObj = teamRows[ti];
      break;
    }
  }
  try {
    if (teamObj && teamObj.chatWebhookUrl && String(teamObj.notifyNew || 'Y').toUpperCase() !== 'N') {
      var sep = teamObj.chatWebhookUrl.indexOf('?') >= 0 ? '&' : '?';
      postWithRetry_(teamObj.chatWebhookUrl + sep + 'messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD', {
        thread: { threadKey: appId },
        text: '🔔 [' + prog.name + '] 새 참여 희망 신청 접수 (' + appId + ' · ' + maskName_(name) + ' · ' + maskPhone_(phone) + ')',
      });
    }
  } catch (e) { /* ignore notify error */ }

  return {
    appId: appId,
    teamName: prog.teamName || '강동어울림복지관',
    teamPhone: prog.contactPhone || (teamObj && teamObj.phone) || settings.ORG_PHONE || '02-478-0741',
  };
}

function pubMatchStaffForProgram_(ss, teamName, contactPhone) {
  var staffRows = readSheetObjects_(ss, 'Staff');
  var pDigits = String(contactPhone || '').replace(/\D/g, '');
  var tName = String(teamName || '').trim();
  var exactBoth = '';
  var phoneOnly = '';
  for (var i = 0; i < staffRows.length; i++) {
    var s = staffRows[i];
    var role = String(s.role || '').trim().toUpperCase();
    if (role === 'DISABLED' || role === 'PENDING') continue;
    var sDigits = String(s.ext || '').replace(/\D/g, '');
    var sTeam = String(s.team || '').trim();
    var phoneMatch = pDigits && sDigits && (sDigits === pDigits || (sDigits.length >= 4 && pDigits.endsWith(sDigits)));
    var teamMatch = tName && sTeam && sTeam === tName;
    if (teamMatch && phoneMatch) { exactBoth = String(s.email || '').trim(); break; }
    if (phoneMatch && !phoneOnly) { phoneOnly = String(s.email || '').trim(); }
  }
  return exactBoth || phoneOnly || '';
}


// ===== Code.gs =====
/**
 * Code.gs — 관리 콘솔 진입점 · 시트 자동 설치 · 트리거 · 시트 메뉴 · 대시보드
 */
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : '';
  if (action === 'meta' || action === 'programs' || action === 'program' || action === 'ping') {
    return handlePublicGet_(action, (e && e.parameter) || {});
  }
  var initPage = (e && e.parameter && e.parameter.page) || 'dashboard';
  var initId = (e && e.parameter && e.parameter.id) || '';
  var outHtml = ADMIN_EMBEDDED_HTML_
    .replace('<?= initialPage ?>', String(initPage).replace(/[^a-z_]/gi, ''))
    .replace('<?= initialId ?>', String(initId).replace(/[^a-z0-9_-]/gi, ''));
  return HtmlService.createHtmlOutput(outHtml)
    .setTitle('어울림 프로그램 관리 · 강동어울림복지관 2027')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/** 외부(GitHub Pages 공개 사이트 및 console.html) CORS-free text/plain JSON POST 엔드포인트 */
function doPost(e) {
  var raw = (e && e.postData && e.postData.contents) || '{}';
  var req;
  try {
    req = JSON.parse(raw);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      error: { code: 'VALIDATION', message: '요청 JSON 형식이 올바르지 않습니다.' },
    })).setMimeType(ContentService.MimeType.JSON);
  }
  if (req && req.action === 'apply') {
    return handlePublicApplyPost_(req);
  }
  var outJson = apiDispatch(req.token || '', req.fn || '', JSON.stringify(req.args || []));
  return ContentService.createTextOutput(outJson)
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 통합 JSON 문자열 RPC 게이트웨이
 * - 서명 토큰(CURRENT_TOKEN_) 자동 주입으로 다중 계정·모바일·'모든 사용자' 배포 환경에서도 세션 100% 유지
 * - 입출력을 모두 JSON 문자열로 직렬화해 google.script.run Date 직렬화 null 버그 및 오류 문구 유실 원천 차단
 */
function apiDispatch(token, fnName, argsJson) {
  CURRENT_TOKEN_ = String(token || '');
  var handlers = {
    getBootstrap: getBootstrap,
    getDashboard: getDashboard,
    loginMasterAdmin: loginMasterAdmin,
    loginStaffWithEmailPin: loginStaffWithEmailPin,
    registerStaff: registerStaff,
    verifyPin: verifyPin,
    setMyPin: setMyPin,
    lockSession: lockSession,
    updateMyProfile: updateMyProfile,
    listPrograms: listPrograms,
    getProgram: getProgram,
    saveProgram: saveProgram,
    setProgramStatus: setProgramStatus,
    setRecruitMode: setRecruitMode,
    bulkSetRecruitMode: bulkSetRecruitMode,
    syncFullCatalog: syncFullCatalog,
    getPublicCatalog: getPublicCatalog,
    duplicateProgram: duplicateProgram,
    listApplications: listApplications,
    getApplication: getApplication,
    updateApplication: updateApplication,
    exportApplications: exportApplications,
    importPrograms: importPrograms,
    exportPrograms: exportPrograms,
    getSettings: getSettings,
    saveSettings: saveSettings,
    saveTeamNotify: saveTeamNotify,
    testWebhook: testWebhook,
    listStaff: listStaff,
    updateStaff: updateStaff,
    resetStaffPin: resetStaffPin,
    getAuditLog: getAuditLog,
  };
  try {
    var fn = handlers[String(fnName || '')];
    if (!fn) throw new Error('알 수 없는 요청입니다: ' + fnName);
    var args = argsJson ? JSON.parse(argsJson) : [];
    var res = fn.apply(null, args);
    return JSON.stringify({ ok: true, data: res === undefined ? null : res });
  } catch (err) {
    var msg = (err && err.message) ? String(err.message) : String(err);
    return JSON.stringify({ ok: false, error: msg });
  } finally {
    CURRENT_TOKEN_ = '';
  }
}

/** 부트스트랩: 내 정보 · 팀 · 코드 · 기본 설정 (ScriptCache 10분 캐시로 초고속 로딩) */
function getBootstrap() {
  var u = currentUser_();
  var cache = CacheService.getScriptCache();
  var ss = null;

  // lastLoginAt 갱신은 일반 직원에 한해 1시간 1회만 수행 (매 로그인마다 시트 쓰기 제거)
  if (!u.isMaster && u.email && ROLE_RANK_[u.role] >= 1 && !cache.get('ll:' + u.email)) {
    try {
      ss = ss || getSS_();
      var sh = ss.getSheetByName('Staff');
      var rows = readSheetObjects_(ss, 'Staff');
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].email || '').toLowerCase().trim() === u.email) {
          sh.getRange(rows[i]._row, 10).setValue(nowISO_());
          break;
        }
      }
      cache.put('ll:' + u.email, '1', 3600);
    } catch (e) { /* ignore */ }
  }

  var meta = null;
  var cachedMeta = cache.get('boot:meta:v1');
  if (cachedMeta) {
    try { meta = JSON.parse(cachedMeta); } catch (e) { meta = null; }
  }
  if (!meta) {
    ss = ss || getSS_();
    var teams = readSheetObjects_(ss, 'Teams').map(function (t) {
      return {
        teamId: String(t.teamId || ''),
        teamName: String(t.teamName || ''),
        shortName: String(t.shortName || ''),
        phone: String(t.phone || ''),
        active: String(t.active || 'Y'),
      };
    });
    var codes = readSheetObjects_(ss, 'Codes').map(function (c) {
      return {
        group: String(c.group || ''),
        code: String(c.code || ''),
        label: String(c.label || ''),
        shortLabel: String(c.shortLabel || ''),
        icon: String(c.icon || ''),
        extra: String(c.extra || ''),
      };
    });
    var settings = getSettingsMap_(ss);
    meta = {
      teams: teams,
      codes: codes,
      sheetUrl: ss.getUrl(),
      orgPhone: settings.ORG_PHONE || '02-478-0741',
    };
    try { cache.put('boot:meta:v1', JSON.stringify(meta), 600); } catch (e) { /* ignore */ }
  }

  return {
    user: u,
    pinRequired: ROLE_RANK_[u.role] >= 1 && !u.tokenAuth && !u.isMaster && !isPinVerified_(u.email),
    teams: meta.teams,
    codes: meta.codes,
    sheetUrl: meta.sheetUrl,
    publicSiteUrl: PropertiesService.getScriptProperties().getProperty('PUBLIC_SITE_URL') || 'https://fitsociety-hue.github.io/2027program/',
    orgPhone: meta.orgPhone,
  };
}

/** 전화번호 숫자 정규화 후 일치 여부 판별 */
function isPhoneMatched_(staffExt, progPhone) {
  var a = String(staffExt || '').replace(/\D/g, '');
  var b = String(progPhone || '').replace(/\D/g, '');
  if (!a || !b) return false;
  return a === b || (a.length >= 4 && b.endsWith(a)) || (b.length >= 4 && a.endsWith(b));
}

/** 직원 개인별 맞춤 대시보드 (사업팀명 + 직통전화번호 매칭 프로그램 & 신청/문의 목록 포함) */
function getDashboard() {
  var u = requireRole_('STAFF');
  return buildDashboard_(u, getSS_());
}

function buildDashboard_(u, ss) {
  var apps = readSheetObjects_(ss, 'Applications');
  var progs = readSheetObjects_(ss, 'Programs');
  var today = todayKST_();
  var weekAgo = Utilities.formatDate(new Date(Date.now() - 7 * 86400000), 'Asia/Seoul', 'yyyy-MM-dd');

  var scope = (u.role === 'SUPER_ADMIN' || u.position === '관장' || u.position === '사무국장')
    ? 'ALL'
    : ((u.role === 'TEAM_ADMIN' || u.position === '팀장') ? 'TEAM' : 'SELF');

  var progById = {};
  var myPrograms = [];
  var teamStats = {};

  for (var p = 0; p < progs.length; p++) {
    var pr = progs[p];
    if (String(pr.status || '') === 'DELETED') continue;
    progById[String(pr.id || '').trim()] = pr;

    var pTeam = String(pr.team || '').trim() || '미지정';
    var pPhone = String(pr.contactPhone || '').trim();
    if (!teamStats[pTeam]) teamStats[pTeam] = { team: pTeam, programs: 0, apps: 0, pending: 0 };
    teamStats[pTeam].programs++;

    if (canManageProgram_(u, pr)) {
      myPrograms.push({
        id: String(pr.id || ''),
        name: String(pr.name || ''),
        status: String(pr.status || 'PUBLISHED'),
        recruitMode: String(pr.recruitMode || 'UPCOMING'),
        team: pTeam,
        managerName: String(pr.managerName || ''),
        contactPhone: pPhone,
        schedule: String(pr.schedule || ''),
      });
    }
  }

  var todayNew = 0, pending = 0, weekContacted = 0;
  var myPending = 0, myTotal = 0;
  var totalHours = 0, contactedCnt = 0;
  var byTeam = {};
  var myApplications = [];

  for (var i = 0; i < apps.length; i++) {
    var a = apps[i];
    var aTeam = String(a.team || '').trim() || '미지정';
    var aProg = progById[String(a.programId || '').trim()] || {};
    var aPhone = String(aProg.contactPhone || '').trim();
    if (!teamStats[aTeam]) teamStats[aTeam] = { team: aTeam, programs: 0, apps: 0, pending: 0 };
    teamStats[aTeam].apps++;
    if (a.status === 'NEW' || a.status === 'CHECKING') teamStats[aTeam].pending++;

    var assignedToMe = String(a.assignee || '').toLowerCase().trim() === u.email;
    var matchedByProfile = u.ext
      ? (isPhoneMatched_(u.ext, aPhone) && (!u.team || aTeam === u.team))
      : (u.team && aTeam === u.team);
    var isMyApp = scope === 'ALL'
      ? true
      : (scope === 'TEAM' ? (u.team && aTeam === u.team) : (assignedToMe || matchedByProfile));

    if (isMyApp) {
      myTotal++;
      if (a.status === 'NEW' || a.status === 'CHECKING') myPending++;
      myApplications.push({
        appId: String(a.appId || ''),
        createdAt: String(a.createdAt || ''),
        programId: String(a.programId || ''),
        programName: String(a.programName || ''),
        team: aTeam,
        contactPhone: aPhone,
        nameMasked: maskName_(a.name),
        phoneMasked: maskPhone_(a.phone),
        registered: String(a.registered || ''),
        inquiryPreview: String(a.inquiry || '').trim().slice(0, 80),
        status: String(a.status || 'NEW'),
        assignee: String(a.assignee || ''),
      });
    }

    if (u.role !== 'SUPER_ADMIN' && aTeam !== u.team && !isMyApp) continue;
    var createdDay = String(a.createdAt || '').slice(0, 10);
    var st = String(a.status || 'NEW');
    if (createdDay === today) todayNew++;
    if (st === 'NEW' || st === 'CHECKING') pending++;
    if (a.contactedAt && String(a.contactedAt).slice(0, 10) >= weekAgo) weekContacted++;
    if (a.contactedAt && a.createdAt) {
      var diff = (new Date(a.contactedAt).getTime() - new Date(a.createdAt).getTime()) / 3600000;
      if (isFinite(diff) && diff >= 0) {
        totalHours += diff;
        contactedCnt++;
      }
    }
    var tn = aTeam || '미분류';
    byTeam[tn] = (byTeam[tn] || 0) + 1;
  }

  var progCount = progs.filter(function (pr) {
    if (String(pr.status || '') === 'DELETED') return false;
    return u.role === 'SUPER_ADMIN' || String(pr.team || '').trim() === u.team;
  }).length;

  return {
    scope: scope,
    todayNew: todayNew,
    pending: pending,
    myPending: myPending,
    myTotal: myTotal,
    weekContacted: weekContacted,
    avgContactDays: contactedCnt ? Math.round((totalHours / contactedCnt / 24) * 10) / 10 : 0,
    progCount: progCount,
    myProgramCount: myPrograms.length,
    myPrograms: myPrograms.slice(0, 500),
    myApplications: myApplications.reverse().slice(0, 100),
    teamSummary: scope === 'ALL' ? Object.keys(teamStats).map(function (k) { return teamStats[k]; }) : [],
    byTeam: byTeam,
  };
}

/** 스프레드시트 초기 설치 (시트·헤더·기본 코드·팀·설정 자동 생성) — 최초 1회 실행 */
function setupSheets() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  setupSheetsOn_(ss);
  CacheService.getScriptCache().put('sheets_ready:' + ss.getId(), '1', 21600);
}

function setupSheetsOn_(ss) {
  var specs = {
    Programs: [
      'id','status','lifecycle','name','nameShort','summary','content','easyText','target','targetTags',
      'ageMin','ageMax','capacity','periodStart','periodEnd','schedule','recruitStart','recruitEnd',
      'team','managerName','contactPhone','contactExt','location','fee','imageKey','featured','sortOrder',
      'holdReason','createdAt','createdBy','updatedAt','updatedBy','recruitMode'
    ],
    Applications: [
      'appId','createdAt','programId','programName','team','applicantType','name','phone','birthDate',
      'hasDisability','disabilityType','registered','inquiry','guardianName','guardianPhone','guardianRelation',
      'consentPrivacy','consentSensitive','consentAt','status','assignee','staffMemo','contactedAt',
      'updatedAt','updatedBy','purgeAt'
    ],
    Staff: ['email','name','team','position','ext','role','createdAt','approvedAt','approvedBy','lastLoginAt','pinHash'],
    Teams: ['teamId','teamName','shortName','color','icon','phone','chatWebhookUrl','notifyNew','notifyStatus','active','order'],
    Codes: ['group','code','label','shortLabel','icon','extra','order'],
    Settings: ['key','value'],
    AuditLog: ['timestamp','actor','action','targetId','summary'],
    ImportLog: ['timestamp','actor','fileName','totalRows','successRows','failRows','summary'],
  };

  Object.keys(specs).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    ensureSheetCols_(sh, specs[name].length);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, specs[name].length).setValues([specs[name]]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, specs[name].length).setBackground('#DCE8F8').setFontWeight('bold');
    }
  });

  // 기본 Teams 시드
  var teamSh = ss.getSheetByName('Teams');
  if (teamSh.getLastRow() < 2) {
    teamSh.getRange(2, 1, 6, 11).setValues([
      ['T01','건강문화팀','건강문화','#2F62B8','health','02-478-0741','','Y','Y','Y',1],
      ['T02','성장지원팀','성장지원','#3C76C8','child','070-4215-2200','','Y','Y','Y',2],
      ['T03','맞춤지원팀','맞춤지원','#2869A8','adult','02-478-0741','','Y','Y','Y',3],
      ['T04','지역연계팀','지역연계','#4574B5','community','070-4215-2276','','Y','Y','Y',4],
      ['T05','전략기획팀','전략기획','#2F62B8','planning','070-4215-1664','','Y','Y','Y',5],
      ['T06','미래경영팀','미래경영','#38689E','work','02-478-0741','','Y','Y','Y',6],
    ]);
  }

  // 기본 Codes 시드
  var codeSh = ss.getSheetByName('Codes');
  if (codeSh.getLastRow() < 2) {
    var seedCodes = [
      ['LIFECYCLE','INFANT_CHILD','영유아·아동','영유아·아동','child','0~12세',1],
      ['LIFECYCLE','YOUTH_ADULT','청·장년','청·장년','young_adult','13~49세',2],
      ['LIFECYCLE','MIDDLE_SENIOR','중·고령','중·고령','senior','50세 이상',3],
      ['LIFECYCLE','ALL_AGE','전연령','전연령','family','누구나',4],
      ['LIFECYCLE','COMMUNITY','지역사회','지역사회','community','지역·함께',5],
      ['TARGET','DD','발달장애','발달장애','dd','',1],
      ['TARGET','PD','지체·뇌병변','지체·뇌병변','pd','',2],
      ['TARGET','VI','시각장애','시각','vi','',3],
      ['TARGET','HI','청각·언어','청각·언어','hi','',4],
      ['TARGET','MH','정신장애','정신','mh','',5],
      ['TARGET','ETC','기타장애','기타장애','etc','',6],
      ['TARGET','FAMILY','가족·보호자','가족·보호자','family','',7],
      ['TARGET','RESIDENT','지역주민','지역주민','resident','',8],
      ['TARGET','ALL','누구나','누구나','all','',9],
      ['DISABILITY','지체','지체','지체','','',1],
      ['DISABILITY','뇌병변','뇌병변','뇌병변','','',2],
      ['DISABILITY','시각','시각','시각','','',3],
      ['DISABILITY','청각','청각','청각','','',4],
      ['DISABILITY','언어','언어','언어','','',5],
      ['DISABILITY','지적','지적','지적','','',6],
      ['DISABILITY','자폐성','자폐성','자폐성','','',7],
      ['DISABILITY','정신','정신','정신','','',8],
      ['DISABILITY','신장','신장','신장','','',9],
      ['DISABILITY','심장','심장','심장','','',10],
      ['DISABILITY','호흡기','호흡기','호흡기','','',11],
      ['DISABILITY','간','간','간','','',12],
      ['DISABILITY','안면','안면','안면','','',13],
      ['DISABILITY','장루·요루','장루·요루','장루·요루','','',14],
      ['DISABILITY','뇌전증','뇌전증','뇌전증','','',15],
      ['DISABILITY','잘 모름/기타','잘 모름/기타','기타','','',16],
    ];
    codeSh.getRange(2, 1, seedCodes.length, 7).setValues(seedCodes);
  }

  // 기본 Settings 시드
  var setSh = ss.getSheetByName('Settings');
  if (setSh.getLastRow() < 2) {
    setSh.getRange(2, 1, 9, 2).setValues([
      ['SITE_NOTICE', ''],
      ['APPLY_OPEN', 'Y'],
      ['GLOBAL_WEBHOOK', ''],
      ['RETENTION_DAYS', '365'],
      ['SHOW_CLOSED', 'N'],
      ['ORG_PHONE', '02-478-0741'],
      ['ORG_ADDRESS', '서울특별시 강동구 올림픽로 741'],
      ['ORG_HOURS', '평일 09:00~18:00 (주말·공휴일 휴관)'],
      ['DATA_VERSION', '1'],
    ]);
  }
}

/** 트리거 자동 설치 (최초 1회 실행) */
function setupTriggers() {
  var ss = getSS_();
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('onProgramsEdit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('purgeExpiredApplications').timeBased().everyDays(1).atHour(2).create();
  ScriptApp.newTrigger('dailyPendingSummary').timeBased().everyDays(1).atHour(9).create();
}

/** 시트 커스텀 메뉴 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🔵 어울림 관리')
    .addItem('공개 캐시 새로고침', 'menuRefreshCache_')
    .addItem('선택 행 게시(PUBLISHED)', 'menuPublishRow_')
    .addItem('선택 행 보류(ON_HOLD)', 'menuHoldRow_')
    .addToUi();
}

function menuRefreshCache_() {
  var ver = bumpDataVersion_(getSS_());
  SpreadsheetApp.getUi().alert('공개 사이트 캐시가 갱신되었습니다. (버전 ' + ver + ')');
}

function menuPublishRow_() {
  var sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== 'Programs') return;
  var row = sh.getActiveCell().getRow();
  if (row < 2) return;
  sh.getRange(row, 2).setValue('PUBLISHED');
  sh.getRange(row, 31).setValue(nowISO_());
  bumpDataVersion_(getSS_());
}

function menuHoldRow_() {
  var sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== 'Programs') return;
  var row = sh.getActiveCell().getRow();
  if (row < 2) return;
  sh.getRange(row, 2).setValue('ON_HOLD');
  sh.getRange(row, 31).setValue(nowISO_());
  bumpDataVersion_(getSS_());
}

/** 설치형 onEdit 트리거: 시트 직접 편집 시 ID/상태/수정일 자동 기록 및 캐시 무효화 */
function onProgramsEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  if (sh.getName() !== 'Programs') return;
  var row = e.range.getRow();
  if (row < 2) return;

  var ss = e.source;
  var idCell = sh.getRange(row, 1);
  if (!String(idCell.getValue() || '').trim()) {
    idCell.setValue(nextProgramId_(ss));
  }
  var stCell = sh.getRange(row, 2);
  if (!String(stCell.getValue() || '').trim()) {
    stCell.setValue('DRAFT');
  }
  var now = nowISO_();
  var editor = '';
  try { editor = Session.getActiveUser().getEmail() || 'sheet-edit'; } catch (err) { editor = 'sheet-edit'; }
  if (!sh.getRange(row, 29).getValue()) {
    sh.getRange(row, 29).setValue(now);
    sh.getRange(row, 30).setValue(editor);
  }
  sh.getRange(row, 31).setValue(now);
  sh.getRange(row, 32).setValue(editor);
  bumpDataVersion_(ss);
}

/** 매일 02:00 보유기간 경과 신청 개인정보 익명화 */
function purgeExpiredApplications() {
  var ss = getSS_();
  var sh = ss.getSheetByName('Applications');
  if (!sh || sh.getLastRow() < 2) return;
  var today = todayKST_();
  var vals = sh.getDataRange().getValues();
  var purged = 0;
  for (var i = 1; i < vals.length; i++) {
    var purgeAt = fmtDateVal_(vals[i][25]);
    var name = String(vals[i][6] || '');
    if (purgeAt && purgeAt <= today && name !== '(파기됨)') {
      // 이름(7), 전화(8), 생년월일(9), 장애명(11), 문의(13), 보호자(14~16) 익명화
      sh.getRange(i + 1, 7, 1, 10).setValues([['(파기됨)', '', '', '', '', vals[i][11], '', '', '', '']]);
      purged++;
    }
  }
  if (purged > 0) logAudit_('system', 'PURGE_PII', '', '만료 신청 ' + purged + '건 익명화 완료');
}

/** 평일 09:00 미처리 신청 요약 알림 */
function dailyPendingSummary() {
  var day = new Date().getDay();
  if (day === 0 || day === 6) return;
  var ss = getSS_();
  var apps = readSheetObjects_(ss, 'Applications');
  var teams = readSheetObjects_(ss, 'Teams');
  var counts = {};
  for (var i = 0; i < apps.length; i++) {
    if (apps[i].status === 'NEW' || apps[i].status === 'CHECKING') {
      var tn = String(apps[i].team || '').trim();
      counts[tn] = (counts[tn] || 0) + 1;
    }
  }
  for (var j = 0; j < teams.length; j++) {
    var t = teams[j];
    var cnt = counts[t.teamName] || 0;
    if (cnt > 0 && t.chatWebhookUrl) {
      postWithRetry_(t.chatWebhookUrl, {
        text: '📋 [' + t.teamName + '] 미처리 프로그램 신청이 ' + cnt + '건 있어요. 관리 콘솔에서 확인해 주세요.',
      });
    }
  }
}


// ===== EMBEDDED HTML =====
var ADMIN_EMBEDDED_HTML_ = "<!DOCTYPE html>\n<html lang=\"ko\">\n<head>\n  <meta charset=\"UTF-8\">\n  <base target=\"_top\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n  <title>어울림 프로그램 관리 · 강동어울림복지관 2027</title>\n<style>\n  @font-face { font-family: \"Paperlogy\"; font-weight: 400; font-display: swap;\n    src: url(\"https://fitsociety-hue.github.io/2027program/assets/fonts/Paperlogy-4Regular.woff2\") format(\"woff2\"); }\n  @font-face { font-family: \"Paperlogy\"; font-weight: 600; font-display: swap;\n    src: url(\"https://fitsociety-hue.github.io/2027program/assets/fonts/Paperlogy-6SemiBold.woff2\") format(\"woff2\"); }\n  @font-face { font-family: \"Paperlogy\"; font-weight: 700; font-display: swap;\n    src: url(\"https://fitsociety-hue.github.io/2027program/assets/fonts/Paperlogy-7Bold.woff2\") format(\"woff2\"); }\n\n  :root {\n    --blue-50: #EEF4FC; --blue-100: #DCE8F8; --blue-200: #BCD2F1; --blue-600: #2F62B8; --blue-700: #254F96; --blue-900: #152C52;\n    --gray-50: #F6F8FB; --gray-100: #EDF0F5; --gray-200: #DCE1EA; --gray-600: #556070; --gray-800: #273142; --gray-900: #141B27;\n    --success-50: #E9F6EF; --success-600: #1F7A4D; --warning-50: #FFF4E0; --warning-700: #9A5B00; --danger-50: #FDECEA; --danger-600: #B42318;\n    --font: \"Paperlogy\", -apple-system, BlinkMacSystemFont, \"Malgun Gothic\", sans-serif;\n  }\n  *, *::before, *::after { box-sizing: border-box; }\n  body { margin: 0; font-family: var(--font); font-size: 15px; color: var(--gray-800); background: #F5F8FC; word-break: keep-all; }\n  button, input, select, textarea { font: inherit; color: inherit; }\n  button { cursor: pointer; }\n  .loading-screen { padding: 64px 20px; text-align: center; color: var(--gray-600); font-weight: 600; }\n\n  .layout { display: grid; grid-template-columns: 230px minmax(0, 1fr); min-height: 100vh; }\n  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } .sidebar { position: static; } }\n  .sidebar { background: var(--blue-900); color: #D9E3F2; padding: 20px 14px; display: flex; flex-direction: column; gap: 12px; }\n  .sidebar__brand { color: #fff; font-weight: 700; font-size: 17px; padding: 8px 10px; }\n  .sidebar__user { font-size: 13px; padding: 8px 10px; background: rgba(255,255,255,.08); border-radius: 10px; line-height: 1.5; }\n  .nav-btn { width: 100%; text-align: left; padding: 10px 12px; border: 0; border-radius: 10px; background: transparent; color: #D9E3F2; font-weight: 600; }\n  .nav-btn:hover { background: rgba(255,255,255,.1); color: #fff; }\n  .nav-btn.is-active { background: var(--blue-600); color: #fff; }\n  .main { padding: 24px; max-width: 1280px; width: 100%; }\n\n  .card { background: #fff; border: 1px solid var(--gray-200); border-radius: 16px; padding: 20px; box-shadow: 0 2px 10px rgba(29,62,117,.05); }\n  .card + .card { margin-top: 16px; }\n  .page-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }\n  .page-bar h1 { margin: 0; font-size: 22px; color: var(--gray-900); }\n\n  .stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; }\n  .stat { background: #fff; border: 1px solid var(--gray-200); border-radius: 14px; padding: 16px; }\n  .stat__label { font-size: 13px; color: var(--gray-600); font-weight: 600; }\n  .stat__val { font-size: 28px; font-weight: 700; color: var(--blue-700); margin-top: 6px; }\n\n  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--gray-200); background: #fff; color: var(--gray-800); font-weight: 600; text-decoration: none; }\n  .btn:hover { background: var(--blue-50); border-color: var(--blue-200); }\n  .btn--primary { background: var(--blue-600); border-color: var(--blue-600); color: #fff; }\n  .btn--primary:hover { background: var(--blue-700); }\n  .btn--danger { background: var(--danger-50); border-color: #F3C4BF; color: var(--danger-600); }\n  .btn--sm { min-height: 32px; padding: 0 10px; font-size: 13px; }\n  .btn-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }\n\n  .input, .select, .textarea { width: 100%; min-height: 38px; padding: 8px 10px; border: 1px solid var(--gray-200); border-radius: 8px; background: #fff; }\n  .textarea { min-height: 88px; resize: vertical; }\n  .field { display: grid; gap: 4px; margin-bottom: 12px; }\n  .field label { font-size: 13px; font-weight: 700; color: var(--gray-900); }\n  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }\n  @media (max-width: 720px) { .grid-2 { grid-template-columns: 1fr; } }\n\n  table { width: 100%; border-collapse: collapse; font-size: 14px; }\n  th, td { padding: 10px 8px; border-bottom: 1px solid var(--gray-100); text-align: left; vertical-align: middle; }\n  th { background: var(--gray-50); color: var(--gray-600); font-weight: 700; font-size: 13px; }\n  .table-wrap { overflow-x: auto; }\n  /* 윈도우 탐색기 '자세히' 보기 스타일 1줄 목록 표 */\n  .detail-table { width: 100%; border-collapse: collapse; font-size: 13px; table-layout: fixed; min-width: 980px; }\n  .detail-table th, .detail-table td { padding: 7px 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-bottom: 1px solid var(--gray-100); }\n  .detail-table thead th { position: sticky; top: 0; background: var(--blue-50); color: var(--blue-900); border-bottom: 1px solid var(--blue-200); }\n  .detail-table tbody tr:nth-child(even) { background: #FAFBFD; }\n  .detail-table tbody tr:hover { background: #EEF4FC; }\n  .rm-select { min-height: 28px; padding: 2px 6px; font-size: 12px; font-weight: 700; border-radius: 6px; width: 100%; }\n  .rm-select--UPCOMING { background: #EEF4FC; color: #2F62B8; border-color: #BCD2F1; }\n  .rm-select--OPEN     { background: #E9F6EF; color: #1F7A4D; border-color: #BFE3CF; }\n  .rm-select--ALWAYS   { background: #E9F6EF; color: #1F7A4D; border-color: #BFE3CF; }\n  .rm-select--CLOSED   { background: #F1F3F6; color: #556070; border-color: #DCE1EA; }\n\n  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 700; }\n  .badge--PUBLISHED, .badge--CONFIRMED { background: var(--success-50); color: var(--success-600); }\n  .badge--DRAFT, .badge--CHECKING { background: var(--blue-50); color: var(--blue-700); }\n  .badge--ON_HOLD, .badge--NEW, .badge--WAITLIST { background: var(--warning-50); color: var(--warning-700); }\n  .badge--CLOSED, .badge--DELETED, .badge--REJECTED, .badge--CANCELED { background: var(--gray-100); color: var(--gray-600); }\n  .badge--CONTACTED { background: var(--blue-100); color: var(--blue-900); }\n\n  .gate { max-width: 480px; margin: 48px auto; }\n  .modal-bg { position: fixed; inset: 0; background: rgba(20,27,39,.45); display: grid; place-items: center; padding: 16px; z-index: 100; overflow-y: auto; }\n  .modal { background: #fff; border-radius: 18px; width: 100%; max-width: 820px; max-height: 90vh; overflow-y: auto; padding: 22px; }\n  .toast-box { position: fixed; bottom: 20px; right: 20px; z-index: 200; display: grid; gap: 8px; }\n  .toast { background: var(--gray-900); color: #fff; padding: 10px 16px; border-radius: 10px; font-weight: 600; box-shadow: 0 6px 20px rgba(0,0,0,.2); }\n  .toast--err { background: var(--danger-600); }\n</style>\n\n</head>\n<body>\n  <div id=\"app\" data-page=\"<?= initialPage ?>\" data-id=\"<?= initialId ?>\">\n    <div class=\"loading-screen\">관리 콘솔을 불러오고 있어요…</div>\n  </div>\n  <div id=\"toast-box\" class=\"toast-box\" role=\"status\" aria-live=\"polite\"></div>\n<script>\n(function () {\n  var appEl = document.getElementById('app');\n  var boot = null;\n  var state = { page: appEl.dataset.page || 'dashboard', initId: appEl.dataset.id || '' };\n\n  window.addEventListener('error', function (ev) {\n    try { toast('화면 오류: ' + (ev && ev.message ? ev.message : '알 수 없는 오류'), true); } catch (e) { /* ignore */ }\n  });\n  window.addEventListener('unhandledrejection', function (ev) {\n    var r = ev && ev.reason;\n    try { toast('처리 오류: ' + (r && r.message ? r.message : String(r)), true); } catch (e) { /* ignore */ }\n  });\n\n  var TOKEN_STORAGE_KEY = 'awl_admin_token_v3';\n  var authToken = '';\n  try { authToken = sessionStorage.getItem(TOKEN_STORAGE_KEY) || ''; } catch (e) { authToken = ''; }\n  function setAuthToken(tok) {\n    authToken = String(tok || '');\n    try {\n      if (authToken) sessionStorage.setItem(TOKEN_STORAGE_KEY, authToken);\n      else sessionStorage.removeItem(TOKEN_STORAGE_KEY);\n    } catch (e) { /* ignore */ }\n  }\n\n  function call(fn) {\n    var args = Array.prototype.slice.call(arguments, 1);\n    return new Promise(function (resolve, reject) {\n      var done = false;\n      var timer = setTimeout(function () {\n        if (done) return;\n        done = true;\n        reject(new Error('서버 응답 시간이 초과되었습니다. 네트워크 상태를 확인하고 다시 시도해 주세요.'));\n      }, 45000);\n\n      var runner = google.script.run\n        .withSuccessHandler(function (rawJson) {\n          if (done) return;\n          done = true;\n          clearTimeout(timer);\n          if (rawJson == null || rawJson === '') {\n            reject(new Error('서버 응답이 비어 있습니다. 새로고침 후 다시 시도해 주세요.'));\n            return;\n          }\n          var env;\n          try {\n            env = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;\n          } catch (parseErr) {\n            reject(new Error('서버 응답 해석 오류: ' + parseErr.message));\n            return;\n          }\n          if (!env || env.ok !== true) {\n            reject(new Error((env && env.error) || '요청을 처리하지 못했습니다.'));\n            return;\n          }\n          var data = env.data;\n          if (data && typeof data === 'object' && data.token) {\n            setAuthToken(data.token);\n          }\n          resolve(data);\n        })\n        .withFailureHandler(function (e) {\n          if (done) return;\n          done = true;\n          clearTimeout(timer);\n          reject(new Error((e && e.message) || String(e)));\n        });\n      runner.apiDispatch(authToken, fn, JSON.stringify(args));\n    });\n  }\n\n  function esc(s) {\n    return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');\n  }\n\n  function toast(msg, isErr) {\n    var box = document.getElementById('toast-box');\n    if (!box) {\n      box = document.createElement('div');\n      box.id = 'toast-box';\n      box.className = 'toast-box';\n      box.setAttribute('role', 'status');\n      document.body.appendChild(box);\n    }\n    var el = document.createElement('div');\n    el.className = 'toast' + (isErr ? ' toast--err' : '');\n    el.textContent = msg;\n    box.appendChild(el);\n    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 4000);\n  }\n\n  function downloadCsv(filename, csvText) {\n    var blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });\n    var a = document.createElement('a');\n    a.href = URL.createObjectURL(blob);\n    a.download = filename;\n    a.click();\n    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);\n  }\n\n  var DEFAULT_TEAM_NAMES = ['지역연계팀', '맞춤지원팀', '건강문화팀', '성장지원팀', '전략기획팀', '미래경영팀'];\n  function getTeamOptionsHtml(selectedTeam) {\n    var names = DEFAULT_TEAM_NAMES.slice();\n    ((boot && boot.teams) || []).forEach(function (t) {\n      var n = String((t && t.teamName) || '').trim();\n      if (n && names.indexOf(n) < 0) names.push(n);\n    });\n    return names.map(function (n) {\n      return '<option value=\"' + esc(n) + '\"' + (selectedTeam === n ? ' selected' : '') + '>' + esc(n) + '</option>';\n    }).join('');\n  }\n\n  var DEFAULT_PUBLIC_URL = 'https://fitsociety-hue.github.io/2027program/';\n  function getPublicUrl() {\n    return (boot && boot.publicSiteUrl) || DEFAULT_PUBLIC_URL;\n  }\n  function goMainPage() {\n    var url = getPublicUrl();\n    try { window.top.location.href = url; } catch (e) {\n      var a = document.createElement('a');\n      a.href = url; a.target = '_top'; a.rel = 'noopener';\n      document.body.appendChild(a); a.click();\n    }\n  }\n  function backToMainHtml() {\n    return '<div style=\"margin-top:14px;padding-top:12px;border-top:1px solid var(--gray-100);text-align:center\">' +\n      '<a class=\"btn\" href=\"' + esc(getPublicUrl()) + '\" target=\"_top\" style=\"width:100%\">🏠 메인 페이지로 돌아가기</a>' +\n      '<div style=\"margin-top:8px;font-size:11px;color:var(--gray-500)\">강동어울림 관리 콘솔 v3.0</div>' +\n    '</div>';\n  }\n\n  function gateTabsHtml(activeTab) {\n    return '<div class=\"btn-row\" style=\"margin-bottom:16px;border-bottom:2px solid var(--gray-100);padding-bottom:10px;gap:6px\">' +\n      '<button type=\"button\" class=\"btn' + (activeTab === 'login' ? ' btn--primary' : '') + '\" data-gate-tab=\"login\" style=\"flex:1;padding:8px 6px;font-size:13px\">🔑 직원 로그인</button>' +\n      '<button type=\"button\" class=\"btn' + (activeTab === 'signup' ? ' btn--primary' : '') + '\" data-gate-tab=\"signup\" style=\"flex:1;padding:8px 6px;font-size:13px\">👤 직원 회원가입</button>' +\n      '<button type=\"button\" class=\"btn' + (activeTab === 'admin' ? ' btn--primary' : '') + '\" data-gate-tab=\"admin\" style=\"flex:1;padding:8px 6px;font-size:13px\">🛡️ 관리자 대시보드</button>' +\n    '</div>';\n  }\n\n  function bindGateTabClicks() {\n    appEl.querySelectorAll('[data-gate-tab]').forEach(function (b) {\n      b.addEventListener('click', function () {\n        var t = b.dataset.gateTab;\n        if (t === 'login') renderStaffLoginGate();\n        else if (t === 'signup') renderGate();\n        else if (t === 'admin') renderAdminLoginGate();\n      });\n    });\n  }\n\n  function enterDashboardFromAuth(res, successMsg) {\n    if (!boot) boot = { teams: [], codes: [], sheetUrl: '', publicSiteUrl: DEFAULT_PUBLIC_URL, orgPhone: '02-478-0741' };\n    if (res && res.token) setAuthToken(res.token);\n    if (res && res.user) {\n      boot.user = res.user;\n      boot.pinRequired = false;\n      state.page = 'dashboard';\n      if (successMsg) toast(successMsg);\n      renderShell(res.dashboard || null);\n      return;\n    }\n    if (successMsg) toast(successMsg);\n    init();\n  }\n\n  function renderStaffLoginGate(prefillEmail) {\n    var u = (boot && boot.user) || {};\n    var defDomain = u.orgDomain || 'gde.or.kr';\n    var emailVal = prefillEmail !== undefined ? prefillEmail : (u.email || '');\n    appEl.innerHTML =\n      '<div class=\"card gate\">' +\n      gateTabsHtml('login') +\n      '<h1>직원 로그인</h1>' +\n      '<p style=\"color:var(--gray-600)\">가입하신 복지관 이메일(<code>@' + esc(defDomain) + '</code>)과 <strong>숫자 4자리 비밀번호</strong>로 로그인해 주세요. (0으로 시작하는 비밀번호도 정상 지원됩니다.)</p>' +\n      '<form id=\"staff-login-form\">' +\n        '<div class=\"field\"><label for=\"sl-email\">복지관 이메일 (또는 아이디) *</label>' +\n          '<input id=\"sl-email\" class=\"input\" name=\"email\" required autocomplete=\"username\" placeholder=\"예: hong@' + esc(defDomain) + '\" value=\"' + esc(emailVal) + '\"' + (emailVal ? '' : ' autofocus') + '>' +\n        '</div>' +\n        '<div class=\"field\"><label for=\"sl-pin\">비밀번호 4자리 *</label>' +\n          '<input id=\"sl-pin\" class=\"input\" name=\"pin\" type=\"password\" inputmode=\"numeric\" maxlength=\"4\" pattern=\"[0-9]{4}\" required autocomplete=\"current-password\" placeholder=\"숫자 4자리 (예: 0123)\"' + (emailVal ? ' autofocus' : '') + '>' +\n        '</div>' +\n        '<div id=\"staff-login-err\" style=\"display:none;margin:10px 0;padding:10px 12px;border-radius:8px;background:#fef2f2;color:#b91c1c;font-size:13px;font-weight:600\"></div>' +\n        '<button type=\"submit\" class=\"btn btn--primary\" style=\"width:100%\">내 대시보드 로그인</button>' +\n      '</form>' +\n      '<p style=\"margin-top:12px;font-size:13px;color:var(--gray-600)\">처음 이용하시나요? 상단 <strong>[👤 직원 회원가입]</strong> 탭에서 간편 가입해 주세요.</p>' +\n      backToMainHtml() + '</div>';\n\n    bindGateTabClicks();\n    document.getElementById('staff-login-form').addEventListener('submit', function (e) {\n      e.preventDefault();\n      var btn = e.target.querySelector('button[type=\"submit\"]');\n      var errBox = document.getElementById('staff-login-err');\n      function showErr(m) {\n        if (errBox) { errBox.textContent = '❌ ' + m; errBox.style.display = 'block'; }\n        toast(m, true);\n      }\n      if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }\n      var em = String(document.getElementById('sl-email').value || '').trim();\n      var pin = String(document.getElementById('sl-pin').value || '').trim();\n      if (!em) { showErr('복지관 이메일을 입력해 주세요.'); return; }\n      if (!/^\\d{4}$/.test(pin)) { showErr('비밀번호는 숫자 4자리로 입력해 주세요. (예: 0123)'); return; }\n      if (btn) { btn.disabled = true; btn.textContent = '로그인 중…'; }\n      call('loginStaffWithEmailPin', em, pin).then(function (res) {\n        enterDashboardFromAuth(res, '로그인되었습니다.');\n      }).catch(function (err) {\n        if (btn) { btn.disabled = false; btn.textContent = '내 대시보드 로그인'; }\n        showErr((err && err.message) || String(err));\n        var pEl = document.getElementById('sl-pin');\n        if (pEl) { pEl.value = ''; pEl.focus(); }\n      });\n    });\n  }\n\n  function renderAdminLoginGate() {\n    appEl.innerHTML =\n      '<div class=\"card gate\">' +\n      gateTabsHtml('admin') +\n      '<h1>관리자 대시보드 로그인</h1>' +\n      '<p style=\"color:var(--gray-600)\">관리자 아이디와 비밀번호를 입력하면 복지관 전체 사업·프로그램·신청 관리 대시보드로 즉시 이동합니다.</p>' +\n      '<form id=\"master-login-form\">' +\n        '<div class=\"field\"><label for=\"ma-id\">관리자 아이디</label><input id=\"ma-id\" class=\"input\" name=\"id\" required autocomplete=\"username\" placeholder=\"아이디 입력 (예: admin)\" autofocus></div>' +\n        '<div class=\"field\"><label for=\"ma-pw\">비밀번호</label><input id=\"ma-pw\" class=\"input\" type=\"password\" name=\"pw\" required autocomplete=\"current-password\" placeholder=\"비밀번호 입력\"></div>' +\n        '<div id=\"master-login-err\" style=\"display:none;margin:10px 0;padding:10px 12px;border-radius:8px;background:#fef2f2;color:#b91c1c;font-size:13px;font-weight:600\"></div>' +\n        '<button type=\"submit\" class=\"btn btn--primary\" style=\"width:100%\">관리자 대시보드 열기</button>' +\n      '</form>' + backToMainHtml() + '</div>';\n\n    bindGateTabClicks();\n    document.getElementById('master-login-form').addEventListener('submit', function (e) {\n      e.preventDefault();\n      var btn = e.target.querySelector('button[type=\"submit\"]');\n      var errBox = document.getElementById('master-login-err');\n      if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }\n      var id = String(document.getElementById('ma-id').value || '').trim();\n      var pw = String(document.getElementById('ma-pw').value || '').trim();\n      if (btn) { btn.disabled = true; btn.textContent = '로그인 중…'; }\n      call('loginMasterAdmin', id, pw).then(function (res) {\n        enterDashboardFromAuth(res, '관리자 대시보드에 로그인했어요.');\n      }).catch(function (err) {\n        if (btn) { btn.disabled = false; btn.textContent = '관리자 대시보드 열기'; }\n        var msg = (err && err.message) || String(err);\n        if (errBox) { errBox.textContent = '❌ ' + msg; errBox.style.display = 'block'; }\n        toast(msg, true);\n      });\n    });\n  }\n\n  function renderGate() {\n    var u = (boot && boot.user) || {};\n    var defDomain = u.orgDomain || 'gde.or.kr';\n    if (u.role === 'PENDING') {\n      appEl.innerHTML = '<div class=\"card gate\">' + gateTabsHtml('signup') + '<h1>승인 대기 중이에요</h1><p>가입 신청이 접수되었습니다. 총괄관리자 승인 후 이용하실 수 있습니다.</p><p class=\"muted\">계정: ' + esc(u.email) + '</p>' + backToMainHtml() + '</div>';\n      bindGateTabClicks();\n      return;\n    }\n    if (u.role === 'DISABLED') {\n      appEl.innerHTML = '<div class=\"card gate\">' + gateTabsHtml('signup') + '<h1>이용이 중지된 계정이에요</h1><p>관리자에게 문의해 주세요.</p>' + backToMainHtml() + '</div>';\n      bindGateTabClicks();\n      return;\n    }\n    var teamOpts = getTeamOptionsHtml('');\n    var posOpts = ['팀원', '팀장', '사무국장', '관장'].map(function (p) {\n      return '<option value=\"' + p + '\">' + p + '</option>';\n    }).join('');\n    var emailNote = u.email\n      ? '구글 워크스페이스 계정(<strong>' + esc(u.email) + '</strong>)이 자동 확인되었습니다.'\n      : '복지관 이메일(<code>@' + esc(defDomain) + '</code>)과 정보를 입력해 간편 가입해 주세요.';\n    appEl.innerHTML =\n      '<div class=\"card gate\">' +\n      gateTabsHtml('signup') +\n      '<h1>직원 간편 회원가입</h1>' +\n      '<p>' + emailNote + ' 이름·직위·사업팀명·직통전화번호를 입력하시면 권한에 맞는 관리 대시보드가 바로 열립니다.</p>' +\n      '<form id=\"signup-form\">' +\n      '<div class=\"field\"><label>복지관 이메일 (또는 아이디) *</label><input class=\"input\" name=\"email\" id=\"sg-email\" required placeholder=\"예: hong@' + esc(defDomain) + '\" value=\"' + esc(u.email || '') + '\"></div>' +\n      '<div class=\"field\"><label>이름 *</label><input class=\"input\" name=\"name\" required placeholder=\"예: 홍길동\"></div>' +\n      '<div class=\"field\"><label>직위 *</label><select class=\"select\" name=\"position\" id=\"sg-pos\" required>' + posOpts + '</select></div>' +\n      '<div class=\"field\"><label>소속 사업팀명 (팀장·팀원 필수)</label><select class=\"select\" name=\"team\" id=\"sg-team\"><option value=\"\">전체/선택 안 함</option>' + teamOpts + '</select></div>' +\n      '<div class=\"field\"><label>직통전화번호</label><input class=\"input\" name=\"ext\" placeholder=\"예: 070-4215-2200 (CSV 문의번호와 자동 매칭)\"></div>' +\n      '<div class=\"grid-2\">' +\n        '<div class=\"field\"><label>비밀번호 4자리 * (0으로 시작 가능)</label><input class=\"input\" type=\"password\" name=\"pin\" inputmode=\"numeric\" maxlength=\"4\" pattern=\"[0-9]{4}\" autocomplete=\"new-password\" required placeholder=\"숫자 4자리 (예: 0123)\"></div>' +\n        '<div class=\"field\"><label>비밀번호 4자리 확인 *</label><input class=\"input\" type=\"password\" name=\"pin2\" inputmode=\"numeric\" maxlength=\"4\" pattern=\"[0-9]{4}\" autocomplete=\"new-password\" required placeholder=\"한 번 더 입력\"></div>' +\n      '</div>' +\n      '<div id=\"signup-err\" style=\"display:none;margin:10px 0;padding:10px 12px;border-radius:8px;background:#fef2f2;color:#b91c1c;font-size:13px;font-weight:600\"></div>' +\n      '<button type=\"submit\" class=\"btn btn--primary\" style=\"width:100%\">간편 가입하고 내 대시보드 시작하기</button>' +\n      '</form>' + backToMainHtml() + '</div>';\n\n    bindGateTabClicks();\n    document.getElementById('signup-form').addEventListener('submit', function (e) {\n      e.preventDefault();\n      var btn = e.target.querySelector('button[type=\"submit\"]');\n      var errBox = document.getElementById('signup-err');\n      function showErr(m, offerLoginEmail) {\n        if (errBox) {\n          errBox.innerHTML = '❌ ' + esc(m) + (offerLoginEmail ? '<div style=\"margin-top:8px\"><button type=\"button\" class=\"btn btn--sm btn--primary\" id=\"go-staff-login-btn\">🔑 직원 로그인 탭으로 이동</button></div>' : '');\n          errBox.style.display = 'block';\n          var gb = document.getElementById('go-staff-login-btn');\n          if (gb) gb.addEventListener('click', function () { renderStaffLoginGate(offerLoginEmail); });\n        }\n        toast(m, true);\n      }\n      if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }\n      var fd = new FormData(e.target);\n      var email = String(fd.get('email') || '').trim();\n      var name = String(fd.get('name') || '').trim();\n      var pos = String(fd.get('position') || '팀원').trim();\n      var team = String(fd.get('team') || '').trim();\n      var ext = String(fd.get('ext') || '').trim();\n      var pin = String(fd.get('pin') || '').trim();\n      var pin2 = String(fd.get('pin2') || '').trim();\n      if (!email) { showErr('복지관 이메일을 입력해 주세요.'); return; }\n      if (name.length < 2) { showErr('이름을 2자 이상 입력해 주세요.'); return; }\n      if ((pos === '팀장' || pos === '팀원') && !team) { showErr('소속 사업팀명을 선택해 주세요.'); return; }\n      if (!/^\\d{4}$/.test(pin)) { showErr('비밀번호는 숫자 4자리로 입력해 주세요. (0으로 시작 가능)'); return; }\n      if (pin !== pin2) { showErr('비밀번호 4자리가 서로 일치하지 않아요.'); return; }\n      if (btn) { btn.disabled = true; btn.textContent = '가입 처리 중…'; }\n      call('registerStaff', JSON.stringify({ email: email, name: name, team: team, position: pos, ext: ext, pin: pin })).then(function (res) {\n        enterDashboardFromAuth(res, '가입이 완료되었어요!');\n      }).catch(function (err) {\n        if (btn) { btn.disabled = false; btn.textContent = '간편 가입하고 내 대시보드 시작하기'; }\n        var msg = (err && err.message) || String(err);\n        showErr(msg, msg.indexOf('이미 가입된') >= 0 ? email : '');\n      });\n    });\n  }\n\n  function renderPinGate() {\n    var u = boot.user;\n    if (u.hasPin) {\n      renderStaffLoginGate(u.email);\n      return;\n    }\n    appEl.innerHTML =\n      '<div class=\"card gate\">' +\n      gateTabsHtml('login') +\n      '<h1>비밀번호 4자리 최초 설정</h1>' +\n      '<p><strong>' + esc(u.name || u.email) + '</strong> (' + esc(u.email) + ')님, 안전한 이용을 위해 앞으로 사용할 <strong>숫자 4자리 비밀번호</strong>를 설정해 주세요. (첫 번째 숫자가 <code>0</code>이어도 정상 저장됩니다.)</p>' +\n      '<form id=\"pin-gate-form\">' +\n        '<div class=\"field\"><label>새 비밀번호 4자리</label>' +\n          '<input class=\"input\" id=\"pg-pin\" type=\"password\" inputmode=\"numeric\" maxlength=\"4\" pattern=\"[0-9]{4}\" autocomplete=\"new-password\" required placeholder=\"숫자 4자리 (예: 0123)\" autofocus>' +\n        '</div>' +\n        '<div class=\"field\"><label>비밀번호 4자리 확인</label><input class=\"input\" id=\"pg-pin2\" type=\"password\" inputmode=\"numeric\" maxlength=\"4\" pattern=\"[0-9]{4}\" autocomplete=\"new-password\" required placeholder=\"한 번 더 입력\"></div>' +\n        '<button type=\"submit\" class=\"btn btn--primary\" style=\"width:100%\">비밀번호 설정하고 시작하기</button>' +\n      '</form>' +\n      backToMainHtml() +\n      '</div>';\n\n    bindGateTabClicks();\n    document.getElementById('pin-gate-form').addEventListener('submit', function (e) {\n      e.preventDefault();\n      var p1 = String(document.getElementById('pg-pin').value || '').trim();\n      var p2 = String(document.getElementById('pg-pin2').value || '').trim();\n      if (!/^\\d{4}$/.test(p1)) { toast('숫자 4자리를 정확히 입력해 주세요.', true); return; }\n      if (p1 !== p2) { toast('비밀번호 4자리가 서로 일치하지 않아요.', true); return; }\n      call('setMyPin', '', p1).then(function () {\n        return call('loginStaffWithEmailPin', u.email, p1);\n      }).then(function (res) {\n        enterDashboardFromAuth(res, '비밀번호 4자리를 설정했어요.');\n      }).catch(function (err) { toast(err.message, true); });\n    });\n  }\n\n  function renderShell(preloadedDash) {\n    var u = boot.user;\n    var isTeamAdmin = u.role === 'TEAM_ADMIN' || u.role === 'SUPER_ADMIN';\n    var isSuper = u.role === 'SUPER_ADMIN';\n    var nav = [\n      { id: 'dashboard', label: '📊 대시보드' },\n      { id: 'programs', label: '📋 프로그램 관리' },\n      { id: 'applications', label: '📩 신청 관리' },\n      { id: 'profile', label: '👤 내 정보 설정' },\n    ];\n    if (isTeamAdmin) nav.push({ id: 'csv', label: '📥 CSV 일괄 등록' });\n    if (isTeamAdmin) nav.push({ id: 'settings', label: '⚙️ 알림 · 설정' });\n    if (isSuper) nav.push({ id: 'staff', label: '👥 직원 승인 · 권한' });\n    if (isSuper) nav.push({ id: 'audit', label: '🛡️ 감사 로그' });\n\n    appEl.innerHTML =\n      '<div class=\"layout\">' +\n      '<aside class=\"sidebar\">' +\n        '<div class=\"sidebar__brand\">강동어울림 관리 콘솔 <span style=\"font-size:11px;font-weight:500;opacity:.75\">v3.0</span></div>' +\n        '<div class=\"sidebar__user\"><strong>' + esc(u.name || u.email) + '</strong>' + (u.position ? ' (' + esc(u.position) + ')' : '') + '<br>' + esc(u.team || '복지관 전체') + ' · ' + esc(u.ext || '번호 미등록') + '</div>' +\n        '<nav style=\"display:grid;gap:4px\">' +\n          nav.map(function (n) {\n            return '<button type=\"button\" class=\"nav-btn' + (state.page === n.id ? ' is-active' : '') + '\" data-nav=\"' + n.id + '\">' + n.label + '</button>';\n          }).join('') +\n        '</nav>' +\n        '<div style=\"margin-top:auto;display:grid;gap:6px\">' +\n          '<button type=\"button\" class=\"btn btn--sm\" id=\"lock-session-btn\">🔒 잠금 (로그아웃)</button>' +\n          (boot.sheetUrl ? '<a class=\"btn btn--sm\" href=\"' + esc(boot.sheetUrl) + '\" target=\"_blank\">스프레드시트 열기</a>' : '') +\n          (boot.publicSiteUrl ? '<a class=\"btn btn--sm\" href=\"' + esc(boot.publicSiteUrl) + '\" target=\"_blank\">공개 사이트 보기</a>' : '') +\n        '</div>' +\n      '</aside>' +\n      '<main id=\"view\" class=\"main\"><div class=\"loading-screen\">불러오는 중…</div></main>' +\n      '</div><div id=\"modal-root\"></div>';\n\n    var lockBtn = document.getElementById('lock-session-btn');\n    if (lockBtn) lockBtn.addEventListener('click', function () {\n      call('lockSession').then(function () {\n        setAuthToken('');\n        toast('로그아웃되었습니다. 메인 페이지로 이동합니다.');\n        goMainPage();\n      }).catch(function () { setAuthToken(''); goMainPage(); });\n    });\n\n    appEl.querySelectorAll('[data-nav]').forEach(function (btn) {\n      btn.addEventListener('click', function () {\n        state.page = btn.dataset.nav;\n        renderShell();\n      });\n    });\n\n    if (state.page === 'app' || state.page === 'applications') renderApplications();\n    else if (state.page === 'programs') renderPrograms();\n    else if (state.page === 'profile') renderProfile();\n    else if (state.page === 'csv') renderCsv();\n    else if (state.page === 'settings') renderSettings();\n    else if (state.page === 'staff') renderStaff();\n    else if (state.page === 'audit') renderAudit();\n    else renderDashboard(preloadedDash);\n  }\n\n  function renderProfile() {\n    var view = document.getElementById('view');\n    var u = boot.user;\n    var teamOpts = getTeamOptionsHtml(u.team);\n    var posOpts = ['관장', '사무국장', '팀장', '팀원'].map(function (p) {\n      var sel = (u.position || '팀원') === p ? ' selected' : '';\n      return '<option value=\"' + p + '\"' + sel + '>' + p + '</option>';\n    }).join('');\n\n    view.innerHTML =\n      '<div class=\"page-bar\"><h1>내 정보 설정</h1></div>' +\n      '<div class=\"card\" style=\"max-width:640px\">' +\n        '<p style=\"margin-top:0;color:var(--gray-600)\">구글 워크스페이스 계정(<strong>' + esc(u.email) + '</strong>)으로 자동 로그인되었습니다. 이름, 직위(관장/사무국장/팀장/팀원), 사업팀명, 직통전화번호를 수정·삭제할 수 있습니다.</p>' +\n        '<form id=\"profile-form\">' +\n          '<div class=\"field\">' +\n            '<label for=\"pf-name\">이름</label>' +\n            '<div class=\"btn-row\">' +\n              '<input id=\"pf-name\" class=\"input\" name=\"name\" maxlength=\"20\" placeholder=\"이름 입력 (예: 홍길동)\" value=\"' + esc(u.name) + '\" style=\"flex:1\">' +\n              '<button type=\"button\" class=\"btn btn--danger btn--sm\" data-clear=\"pf-name\" title=\"이름 삭제\">삭제</button>' +\n            '</div>' +\n          '</div>' +\n          '<div class=\"field\">' +\n            '<label for=\"pf-pos\">직위 (권한 자동 연동: 관장·사무국장=전체 / 팀장=소속팀 / 팀원=본인담당)</label>' +\n            '<select id=\"pf-pos\" class=\"select\" name=\"position\">' + posOpts + '</select>' +\n          '</div>' +\n          '<div class=\"field\">' +\n            '<label for=\"pf-team\">사업팀명</label>' +\n            '<div class=\"btn-row\">' +\n              '<select id=\"pf-team\" class=\"select\" name=\"team\" style=\"flex:1\"><option value=\"\">소속 팀 없음 (전체)</option>' + teamOpts + '</select>' +\n              '<button type=\"button\" class=\"btn btn--danger btn--sm\" data-clear=\"pf-team\" title=\"사업팀명 삭제\">삭제</button>' +\n            '</div>' +\n          '</div>' +\n          '<div class=\"field\">' +\n            '<label for=\"pf-ext\">직통전화번호</label>' +\n            '<div class=\"btn-row\">' +\n              '<input id=\"pf-ext\" class=\"input\" name=\"ext\" maxlength=\"20\" placeholder=\"예: 070-4215-2200\" value=\"' + esc(u.ext) + '\" style=\"flex:1\">' +\n              '<button type=\"button\" class=\"btn btn--danger btn--sm\" data-clear=\"pf-ext\" title=\"직통전화번호 삭제\">삭제</button>' +\n            '</div>' +\n          '</div>' +\n          '<div class=\"btn-row\" style=\"justify-content:space-between;margin-top:18px\">' +\n            '<button type=\"button\" class=\"btn btn--danger\" id=\"pf-clear-all\">전체 비우기</button>' +\n            '<button type=\"submit\" class=\"btn btn--primary\" id=\"pf-save\">저장하기</button>' +\n          '</div>' +\n        '</form>' +\n      '</div>' +\n      '<div class=\"card\" style=\"max-width:640px\">' +\n        '<h2 style=\"margin:0 0 10px;font-size:18px\">🔐 비밀번호 4자리 변경</h2>' +\n        '<p style=\"margin-top:0;color:var(--gray-600);font-size:14px\">첫 번째 숫자가 <code>0</code>인 비밀번호(예: 0123, 0000)도 오류 없이 안전하게 저장됩니다.</p>' +\n        '<form id=\"pin-change-form\">' +\n          '<div class=\"field\"><label for=\"pc-cur\">현재 비밀번호 4자리</label><input id=\"pc-cur\" class=\"input\" type=\"password\" inputmode=\"numeric\" maxlength=\"4\" pattern=\"[0-9]{4}\" required placeholder=\"현재 비밀번호\"></div>' +\n          '<div class=\"grid-2\">' +\n            '<div class=\"field\"><label for=\"pc-new\">새 비밀번호 4자리</label><input id=\"pc-new\" class=\"input\" type=\"password\" inputmode=\"numeric\" maxlength=\"4\" pattern=\"[0-9]{4}\" required placeholder=\"새 비밀번호 4자리\"></div>' +\n            '<div class=\"field\"><label for=\"pc-new2\">새 비밀번호 확인</label><input id=\"pc-new2\" class=\"input\" type=\"password\" inputmode=\"numeric\" maxlength=\"4\" pattern=\"[0-9]{4}\" required placeholder=\"한 번 더 입력\"></div>' +\n          '</div>' +\n          '<button type=\"submit\" class=\"btn btn--primary\">비밀번호 변경하기</button>' +\n        '</form>' +\n      '</div>';\n\n    view.querySelectorAll('[data-clear]').forEach(function (btn) {\n      btn.addEventListener('click', function () {\n        var el = document.getElementById(btn.dataset.clear);\n        if (el) { el.value = ''; el.focus(); }\n      });\n    });\n\n    document.getElementById('pf-clear-all').addEventListener('click', function () {\n      if (!confirm('이름, 사업팀명, 직통전화번호를 모두 삭제(비우기)하고 저장할까요?')) return;\n      saveProfile({ name: '', team: '', ext: '' });\n    });\n\n    document.getElementById('profile-form').addEventListener('submit', function (e) {\n      e.preventDefault();\n      saveProfile({\n        name: document.getElementById('pf-name').value.trim(),\n        position: document.getElementById('pf-pos').value.trim(),\n        team: document.getElementById('pf-team').value.trim(),\n        ext: document.getElementById('pf-ext').value.trim(),\n      });\n    });\n\n    function saveProfile(patch) {\n      call('updateMyProfile', patch).then(function (updated) {\n        boot.user = updated;\n        toast('개인 정보 및 직위 권한을 저장했어요.');\n        renderShell();\n      }).catch(function (err) { toast(err.message, true); });\n    }\n\n    document.getElementById('pin-change-form').addEventListener('submit', function (e) {\n      e.preventDefault();\n      var cur = String(document.getElementById('pc-cur').value || '').trim();\n      var n1 = String(document.getElementById('pc-new').value || '').trim();\n      var n2 = String(document.getElementById('pc-new2').value || '').trim();\n      if (!/^\\d{4}$/.test(cur) || !/^\\d{4}$/.test(n1)) { toast('비밀번호는 숫자 4자리로 입력해 주세요.', true); return; }\n      if (n1 !== n2) { toast('새 비밀번호 4자리가 서로 일치하지 않아요.', true); return; }\n      call('setMyPin', cur, n1).then(function () {\n        toast('비밀번호 4자리를 변경했어요.');\n        e.target.reset();\n      }).catch(function (err) { toast(err.message, true); });\n    });\n  }\n\n  var LIFE_LABEL_MAP = {\n    INFANT_CHILD: '영유아·아동', YOUTH_ADULT: '청·장년', MIDDLE_SENIOR: '중·고령',\n    ALL_AGE: '전연령', COMMUNITY: '지역사회',\n    INFANT: '영유아', CHILD: '아동', YOUTH: '청소년', YOUNG_ADULT: '청년', MIDDLE: '중장년', SENIOR: '어르신', FAMILY: '전연령'\n  };\n  function formatLifeLabel(raw) {\n    return String(raw || '').split('|').map(function (c) { return LIFE_LABEL_MAP[c.trim()] || c.trim(); }).filter(Boolean).join('·') || '-';\n  }\n\n  function recruitModeSelectHtml(id, currentMode) {\n    var m = currentMode || 'UPCOMING';\n    return '<select class=\"select rm-select rm-select--' + esc(m) + '\" data-recruit-mode=\"' + esc(id) + '\" aria-label=\"모집 상태 선택\">' +\n      '<option value=\"UPCOMING\"' + (m === 'UPCOMING' ? ' selected' : '') + '>모집예정</option>' +\n      '<option value=\"OPEN\"' + (m === 'OPEN' ? ' selected' : '') + '>모집중</option>' +\n      '<option value=\"ALWAYS\"' + (m === 'ALWAYS' ? ' selected' : '') + '>상시모집</option>' +\n      '<option value=\"CLOSED\"' + (m === 'CLOSED' ? ' selected' : '') + '>모집완료</option>' +\n    '</select>';\n  }\n\n  function bindRecruitModeSelects(container, onChanged) {\n    container.querySelectorAll('[data-recruit-mode]').forEach(function (sel) {\n      sel.addEventListener('change', function () {\n        var pid = sel.dataset.recruitMode;\n        var mode = sel.value;\n        sel.className = 'select rm-select rm-select--' + mode;\n        call('setRecruitMode', pid, mode).then(function () {\n          var labels = { UPCOMING: '모집예정', OPEN: '모집중', ALWAYS: '상시모집', CLOSED: '모집완료' };\n          toast('모집 상태를 [' + labels[mode] + '](으)로 변경했어요.');\n          if (onChanged) onChanged(pid, mode);\n        }).catch(function (e) { toast(e.message, true); });\n      });\n    });\n  }\n\n  function renderDashboard(preloadedDash) {\n    var view = document.getElementById('view');\n    var u = boot.user;\n    var promise = preloadedDash ? Promise.resolve(preloadedDash) : call('getDashboard');\n    promise.then(function (d) {\n      var myApps = d.myApplications || [];\n      var myProgs = d.myPrograms || [];\n      var scope = d.scope || 'SELF';\n      var titleText = scope === 'ALL'\n        ? esc(u.name || u.email) + ' ' + esc(u.position || '관리자') + '님 · 복지관 전체 관리 대시보드'\n        : (scope === 'TEAM'\n          ? esc(u.name || u.email) + ' 팀장님 · ' + esc(u.team || '') + ' 관리 대시보드'\n          : esc(u.name || u.email) + '님 · 개인 담당 관리 대시보드');\n      var progTitle = scope === 'ALL'\n        ? '📋 복지관 전체 프로그램 관리 (' + myProgs.length + '개)'\n        : (scope === 'TEAM'\n          ? '📋 ' + esc(u.team || '소속팀') + ' 프로그램 관리 (' + myProgs.length + '개)'\n          : '📋 내 담당 프로그램 관리 (' + myProgs.length + '개)');\n      var appTitle = scope === 'ALL'\n        ? '📩 복지관 전체 문의 · 신청 내역'\n        : (scope === 'TEAM' ? '📩 ' + esc(u.team || '소속팀') + ' 문의 · 신청 내역' : '📩 내 담당 프로그램 문의 · 신청 내역');\n\n      var teamTable = (scope === 'ALL' && d.teamSummary && d.teamSummary.length)\n        ? '<div class=\"card\" style=\"margin-top:16px\"><h2 style=\"margin:0 0 10px;font-size:18px\">🏢 사업팀별 전체 현황</h2><div class=\"table-wrap\"><table><thead><tr><th>사업팀명</th><th>프로그램 수</th><th>미처리 문의</th><th>전체 신청</th></tr></thead><tbody>' +\n          d.teamSummary.map(function (t) {\n            return '<tr><td><strong>' + esc(t.team) + '</strong></td><td>' + t.programs + '개</td><td>' + t.pending + '건</td><td>' + t.apps + '건</td></tr>';\n          }).join('') + '</tbody></table></div></div>'\n        : '';\n\n      view.innerHTML =\n        '<div class=\"page-bar\">' +\n          '<div>' +\n            '<h1>' + titleText + '</h1>' +\n            '<div style=\"color:var(--gray-600);font-size:14px;margin-top:4px\">직위: <strong>' + esc(u.position || '팀원') + '</strong> · 소속: <strong>' + esc(u.team || '전체') + '</strong> · 직통전화: <strong>' + esc(u.ext || '미등록') + '</strong></div>' +\n          '</div>' +\n          '<div class=\"btn-row\">' +\n            '<button type=\"button\" class=\"btn btn--primary\" id=\"dash-new-prog\">+ 새 프로그램 추가</button>' +\n            '<button type=\"button\" class=\"btn\" id=\"dash-go-profile\">👤 내 정보 수정·삭제</button>' +\n            '<button type=\"button\" class=\"btn\" id=\"dash-refresh\">새로고침</button>' +\n          '</div>' +\n        '</div>' +\n        '<div class=\"stat-grid\">' +\n          '<div class=\"stat\"><div class=\"stat__label\">미처리 문의</div><div class=\"stat__val\">' + (d.myPending || 0) + '건</div></div>' +\n          '<div class=\"stat\"><div class=\"stat__label\">전체 신청</div><div class=\"stat__val\">' + (d.myTotal || 0) + '건</div></div>' +\n          '<div class=\"stat\"><div class=\"stat__label\">관리 가능 프로그램</div><div class=\"stat__val\">' + (d.myProgramCount || 0) + '개</div></div>' +\n          '<div class=\"stat\"><div class=\"stat__label\">최근 7일 연락완료</div><div class=\"stat__val\">' + (d.weekContacted || 0) + '건</div></div>' +\n        '</div>' +\n        teamTable +\n        '<div class=\"card\" style=\"margin-top:16px\">' +\n          '<div class=\"page-bar\" style=\"margin-bottom:10px\"><h2 style=\"margin:0;font-size:18px\">' + appTitle + '</h2></div>' +\n          (myApps.length\n            ? '<div class=\"table-wrap\"><table><thead><tr><th>상태</th><th>접수번호</th><th>접수일시</th><th>프로그램명</th><th>사업팀</th><th>신청자</th><th>문의 내용</th><th>처리</th></tr></thead><tbody>' +\n              myApps.map(function (a) {\n                return '<tr>' +\n                  '<td><span class=\"badge badge--' + esc(a.status) + '\">' + esc(a.status) + '</span></td>' +\n                  '<td>' + esc(a.appId) + '</td>' +\n                  '<td>' + esc(a.createdAt.slice(0, 16).replace('T', ' ')) + '</td>' +\n                  '<td><strong>' + esc(a.programName) + '</strong></td>' +\n                  '<td>' + esc(a.team) + '</td>' +\n                  '<td>' + esc(a.nameMasked) + '<br><small>' + esc(a.phoneMasked) + '</small></td>' +\n                  '<td>' + esc(a.inquiryPreview || '-') + '</td>' +\n                  '<td><button class=\"btn btn--sm btn--primary\" data-dash-app=\"' + esc(a.appId) + '\">상세·연락</button></td>' +\n                '</tr>';\n              }).join('') +\n              '</tbody></table></div>'\n            : '<p style=\"color:var(--gray-600)\">아직 접수된 문의·신청 내역이 없어요.</p>') +\n        '</div>' +\n        '<div class=\"card\">' +\n          '<div class=\"page-bar\" style=\"margin-bottom:10px\"><h2 style=\"margin:0;font-size:18px\">' + progTitle + '</h2><span style=\"font-size:13px;color:var(--gray-600)\">모집상태(모집중·모집예정·상시모집·모집완료) 즉시 변경 가능</span></div>' +\n          (myProgs.length\n            ? '<div class=\"table-wrap\"><table><thead><tr><th>모집상태</th><th>프로그램명</th><th>사업팀</th><th>문의전화</th><th>일정</th><th>관리</th></tr></thead><tbody>' +\n              myProgs.map(function (p) {\n                return '<tr>' +\n                  '<td>' + recruitModeSelectHtml(p.id, p.recruitMode) + '</td>' +\n                  '<td><strong>' + esc(p.name) + '</strong></td>' +\n                  '<td>' + esc(p.team) + '</td>' +\n                  '<td>' + esc(p.contactPhone) + '</td>' +\n                  '<td>' + esc(p.schedule || '-') + '</td>' +\n                  '<td class=\"btn-row\">' +\n                    '<button class=\"btn btn--sm\" data-dash-edit=\"' + esc(p.id) + '\">수정</button>' +\n                    '<button class=\"btn btn--sm btn--danger\" data-dash-del=\"' + esc(p.id) + '\">삭제</button>' +\n                  '</td>' +\n                '</tr>';\n              }).join('') +\n              '</tbody></table></div>'\n            : '<div style=\"padding:16px;background:var(--blue-50);border-radius:12px;color:var(--gray-700);line-height:1.6\">' +\n              '<strong>스프레드시트에 아직 등록된 프로그램이 없습니다.</strong><br>' +\n              '웹페이지 상단 <code>프로그램 등록·CSV</code>에서 올린 파일은 해당 브라우저에만 임시 저장됩니다. 아래 버튼으로 CSV 파일을 올려주시면 <strong>대시보드·프로그램 관리·모든 이용자 화면</strong>에 영구 반영됩니다.' +\n              '<div class=\"btn-row\" style=\"margin-top:10px\"><button type=\"button\" class=\"btn btn--primary btn--sm\" id=\"dash-go-csv\">📥 CSV 일괄 등록하러 가기</button></div>' +\n              '</div>') +\n        '</div>';\n\n      document.getElementById('dash-new-prog').addEventListener('click', function () { openProgramModal({}, renderDashboard); });\n      document.getElementById('dash-go-profile').addEventListener('click', function () { state.page = 'profile'; renderShell(); });\n      document.getElementById('dash-refresh').addEventListener('click', renderDashboard);\n      var dashGoCsv = document.getElementById('dash-go-csv');\n      if (dashGoCsv) dashGoCsv.addEventListener('click', function () { state.page = 'csv'; renderShell(); });\n      bindRecruitModeSelects(view);\n      view.querySelectorAll('[data-dash-app]').forEach(function (b) {\n        b.addEventListener('click', function () { openAppModal(b.dataset.dashApp, renderDashboard); });\n      });\n      view.querySelectorAll('[data-dash-edit]').forEach(function (b) {\n        b.addEventListener('click', function () {\n          call('getProgram', b.dataset.dashEdit).then(function (pr) { openProgramModal(pr, renderDashboard); }).catch(function (e) { toast(e.message, true); });\n        });\n      });\n      view.querySelectorAll('[data-dash-del]').forEach(function (b) {\n        b.addEventListener('click', function () {\n          if (!confirm('이 프로그램을 삭제할까요? (휴지통에서 복원 가능)')) return;\n          call('setProgramStatus', b.dataset.dashDel, 'DELETED', '').then(function () { toast('삭제했어요.'); renderDashboard(); }).catch(function (e) { toast(e.message, true); });\n        });\n      });\n    }).catch(function (e) { view.innerHTML = '<div class=\"card\">' + esc(e.message) + '</div>'; });\n  }\n\n  function renderPrograms() {\n    var view = document.getElementById('view');\n    var u = boot.user;\n    var isSuper = u.role === 'SUPER_ADMIN' || u.position === '관장' || u.position === '사무국장';\n    var isTeamAdmin = isSuper || u.role === 'TEAM_ADMIN' || u.position === '팀장';\n    var scopeLabel = isSuper ? '복지관 전체' : (isTeamAdmin ? (u.team || '소속팀') + ' 전체' : '내 담당');\n    var cachedList = [];\n    var currentStatusParam = '';\n\n    view.innerHTML =\n      '<div class=\"page-bar\">' +\n        '<div><h1>프로그램 관리 <small style=\"font-size:14px;color:var(--gray-600);font-weight:600\">(' + esc(scopeLabel) + ' · 자세히 보기)</small></h1></div>' +\n        '<div class=\"btn-row\">' +\n          '<button type=\"button\" class=\"btn btn--primary\" id=\"new-prog-btn\">+ 새 프로그램</button>' +\n          (isTeamAdmin ? '<button type=\"button\" class=\"btn\" id=\"go-csv-btn\">📥 CSV 일괄 등록</button>' : '') +\n          (isTeamAdmin ? '<button type=\"button\" class=\"btn\" id=\"exp-prog-btn\">CSV 내보내기</button>' : '') +\n        '</div>' +\n      '</div>' +\n      '<div class=\"card\">' +\n        '<div class=\"btn-row\" style=\"margin-bottom:10px\">' +\n          '<input class=\"input\" id=\"prog-q\" placeholder=\"프로그램명·대상·사업팀·전화 즉시 검색\" style=\"max-width:260px\">' +\n          (isSuper ? '<select class=\"select\" id=\"prog-team\" style=\"max-width:150px\"><option value=\"\">전체 사업팀</option>' + getTeamOptionsHtml('') + '</select>' : '') +\n          '<select class=\"select\" id=\"prog-rm\" style=\"max-width:140px\"><option value=\"\">전체 모집상태</option><option value=\"UPCOMING\">모집예정</option><option value=\"OPEN\">모집중</option><option value=\"ALWAYS\">상시모집</option><option value=\"CLOSED\">모집완료</option></select>' +\n          '<select class=\"select\" id=\"prog-st\" style=\"max-width:130px\"><option value=\"\">게시·작성 전체</option><option value=\"PUBLISHED\">게시</option><option value=\"DRAFT\">작성중</option><option value=\"ON_HOLD\">보류</option><option value=\"DELETED\">휴지통</option></select>' +\n          '<span id=\"prog-cnt\" style=\"margin-left:auto;font-weight:700;color:var(--blue-700);font-size:13px\"></span>' +\n        '</div>' +\n        '<div class=\"btn-row\" id=\"bulk-bar\" style=\"margin-bottom:10px;padding:8px 12px;background:var(--blue-50);border-radius:10px;display:none\">' +\n          '<strong id=\"bulk-cnt\" style=\"font-size:13px\">0개 선택</strong>' +\n          '<button type=\"button\" class=\"btn btn--sm btn--primary\" data-bulk-quick=\"OPEN\">모집중으로 변경</button>' +\n          '<button type=\"button\" class=\"btn btn--sm\" data-bulk-quick=\"UPCOMING\">모집예정으로 변경</button>' +\n          '<button type=\"button\" class=\"btn btn--sm\" data-bulk-quick=\"ALWAYS\">상시모집으로 변경</button>' +\n          '<select class=\"select\" id=\"bulk-rm-sel\" style=\"max-width:120px;min-height:32px;padding:4px 8px\"><option value=\"UPCOMING\">모집예정</option><option value=\"OPEN\">모집중</option><option value=\"ALWAYS\">상시모집</option><option value=\"CLOSED\">모집완료</option></select>' +\n          '<button type=\"button\" class=\"btn btn--sm\" id=\"bulk-rm-apply\">일괄 적용</button>' +\n        '</div>' +\n        '<div id=\"prog-table\" class=\"table-wrap\">불러오는 중…</div>' +\n      '</div>';\n\n    function updateBulkBar() {\n      var checked = view.querySelectorAll('input[data-row-chk]:checked').length;\n      var bar = document.getElementById('bulk-bar');\n      var cnt = document.getElementById('bulk-cnt');\n      if (bar) bar.style.display = checked > 0 ? 'flex' : 'none';\n      if (cnt) cnt.textContent = checked + '개 선택됨';\n    }\n\n    function renderFiltered() {\n      var el = document.getElementById('prog-table');\n      var q = String(document.getElementById('prog-q').value || '').trim().toLowerCase();\n      var teamEl = document.getElementById('prog-team');\n      var teamF = teamEl ? teamEl.value : '';\n      var rmF = document.getElementById('prog-rm').value;\n      var stF = document.getElementById('prog-st').value;\n\n      var list = cachedList.filter(function (p) {\n        if (teamF && p.team !== teamF) return false;\n        if (rmF && (p.recruitMode || 'UPCOMING') !== rmF) return false;\n        if (stF && stF !== 'DELETED' && p.status !== stF) return false;\n        if (q) {\n          var hay = (p.id + ' ' + p.name + ' ' + p.target + ' ' + p.team + ' ' + p.contactPhone + ' ' + p.schedule).toLowerCase();\n          if (hay.indexOf(q) < 0) return false;\n        }\n        return true;\n      });\n\n      var cntEl = document.getElementById('prog-cnt');\n      if (cntEl) cntEl.textContent = '총 ' + list.length + '건';\n\n      if (!list.length) {\n        el.innerHTML = '<div style=\"padding:24px;text-align:center;color:var(--gray-600)\">표시할 프로그램이 없습니다.' +\n          (isTeamAdmin && !cachedList.length ? ' <button type=\"button\" class=\"btn btn--primary btn--sm\" id=\"empty-go-csv\" style=\"margin-left:8px\">📥 CSV 일괄 등록하러 가기</button>' : '') +\n          '</div>';\n        var eg = document.getElementById('empty-go-csv');\n        if (eg) eg.addEventListener('click', function () { state.page = 'csv'; renderShell(); });\n        updateBulkBar();\n        return;\n      }\n\n      el.innerHTML =\n        '<table class=\"detail-table\">' +\n        '<colgroup><col style=\"width:32px\"><col style=\"width:92px\"><col style=\"width:88px\"><col style=\"width:170px\"><col style=\"width:140px\"><col style=\"width:68px\"><col style=\"width:130px\"><col style=\"width:106px\"><col style=\"width:108px\"><col style=\"width:128px\"></colgroup>' +\n        '<thead><tr><th><input type=\"checkbox\" id=\"chk-all\" aria-label=\"전체 선택\"></th><th>사업팀</th><th>카테고리</th><th>프로그램명</th><th>대상</th><th>정원</th><th>기간·일정</th><th>문의전화</th><th>모집상태</th><th>관리</th></tr></thead><tbody>' +\n        list.map(function (p) {\n          var capTxt = (p.capacity === 0 || p.capacity === '0' || p.capacity === '' || p.capacity == null) ? '제한없음' : String(p.capacity);\n          var schTxt = p.schedule || (p.periodStart ? p.periodStart + '~' + p.periodEnd : '상시');\n          return '<tr>' +\n            '<td><input type=\"checkbox\" data-row-chk=\"' + esc(p.id) + '\" aria-label=\"' + esc(p.name) + ' 선택\"></td>' +\n            '<td title=\"' + esc(p.team) + '\">' + esc(p.team) + '</td>' +\n            '<td title=\"' + esc(formatLifeLabel(p.lifecycle)) + '\">' + esc(formatLifeLabel(p.lifecycle)) + '</td>' +\n            '<td title=\"' + esc(p.name) + '\"><strong>' + esc(p.name) + '</strong></td>' +\n            '<td title=\"' + esc(p.target) + '\">' + esc(p.target || '-') + '</td>' +\n            '<td title=\"' + esc(capTxt) + '\">' + esc(capTxt) + '</td>' +\n            '<td title=\"' + esc(schTxt) + '\">' + esc(schTxt) + '</td>' +\n            '<td title=\"' + esc(p.contactPhone) + '\">' + esc(p.contactPhone || '-') + '</td>' +\n            '<td>' + recruitModeSelectHtml(p.id, p.recruitMode) + '</td>' +\n            '<td>' +\n              '<button class=\"btn btn--sm\" data-edit=\"' + esc(p.id) + '\" style=\"min-height:26px;padding:0 7px;font-size:12px\">수정</button> ' +\n              (p.status !== 'DELETED'\n                ? '<button class=\"btn btn--sm btn--danger\" data-del=\"' + esc(p.id) + '\" style=\"min-height:26px;padding:0 7px;font-size:12px\">삭제</button>'\n                : '<button class=\"btn btn--sm\" data-restore=\"' + esc(p.id) + '\" style=\"min-height:26px;padding:0 7px;font-size:12px\">복원</button>') +\n            '</td></tr>';\n        }).join('') + '</tbody></table>';\n\n      bindRecruitModeSelects(el, function (pid, mode) {\n        for (var i = 0; i < cachedList.length; i++) {\n          if (cachedList[i].id === pid) { cachedList[i].recruitMode = mode; break; }\n        }\n      });\n\n      var chkAll = document.getElementById('chk-all');\n      if (chkAll) chkAll.addEventListener('change', function () {\n        el.querySelectorAll('input[data-row-chk]').forEach(function (c) { c.checked = chkAll.checked; });\n        updateBulkBar();\n      });\n      el.querySelectorAll('input[data-row-chk]').forEach(function (c) { c.addEventListener('change', updateBulkBar); });\n\n      el.querySelectorAll('[data-edit]').forEach(function (b) {\n        b.addEventListener('click', function () {\n          call('getProgram', b.dataset.edit).then(function (pr) { openProgramModal(pr, loadFromServer); }).catch(function (e) { toast(e.message, true); });\n        });\n      });\n      el.querySelectorAll('[data-del]').forEach(function (b) {\n        b.addEventListener('click', function () {\n          if (!confirm('삭제된 프로그램은 휴지통에서 복원할 수 있습니다. 삭제할까요?')) return;\n          call('setProgramStatus', b.dataset.del, 'DELETED', '').then(function () { toast('삭제했어요.'); loadFromServer(); }).catch(function (e) { toast(e.message, true); });\n        });\n      });\n      el.querySelectorAll('[data-restore]').forEach(function (b) {\n        b.addEventListener('click', function () {\n          call('setProgramStatus', b.dataset.restore, 'PUBLISHED', '').then(function () { toast('다시 게시로 복원했어요.'); loadFromServer(); }).catch(function (e) { toast(e.message, true); });\n        });\n      });\n      updateBulkBar();\n    }\n\n    function loadFromServer() {\n      var stVal = document.getElementById('prog-st').value;\n      currentStatusParam = stVal === 'DELETED' ? 'DELETED' : '';\n      var tbl = document.getElementById('prog-table');\n      if (tbl) tbl.innerHTML = '<div style=\"padding:20px;color:var(--gray-600)\">프로그램 목록을 불러오는 중…</div>';\n      call('listPrograms', { status: currentStatusParam }).then(function (list) {\n        cachedList = list || [];\n        renderFiltered();\n      }).catch(function (e) {\n        toast(e.message, true);\n        if (tbl) tbl.innerHTML = '<div style=\"padding:20px;color:var(--danger-600)\">불러오기 오류: ' + esc(e.message) + ' <button type=\"button\" class=\"btn btn--sm\" id=\"retry-progs-btn\">다시 시도</button></div>';\n        var rb = document.getElementById('retry-progs-btn');\n        if (rb) rb.addEventListener('click', loadFromServer);\n      });\n    }\n\n    document.getElementById('prog-q').addEventListener('input', renderFiltered);\n    var teamSel = document.getElementById('prog-team');\n    if (teamSel) teamSel.addEventListener('change', renderFiltered);\n    document.getElementById('prog-rm').addEventListener('change', renderFiltered);\n    document.getElementById('prog-st').addEventListener('change', function () {\n      var wantDel = document.getElementById('prog-st').value === 'DELETED' ? 'DELETED' : '';\n      if (wantDel !== currentStatusParam) loadFromServer();\n      else renderFiltered();\n    });\n\n    function runBulkRecruit(mode) {\n      var ids = [];\n      view.querySelectorAll('input[data-row-chk]:checked').forEach(function (c) { ids.push(c.dataset.rowChk); });\n      if (!ids.length) return;\n      call('bulkSetRecruitMode', ids, mode).then(function (r) {\n        toast(r.updated + '개 프로그램 모집 상태를 일괄 변경했어요.');\n        loadFromServer();\n      }).catch(function (e) { toast(e.message, true); });\n    }\n    document.getElementById('bulk-rm-apply').addEventListener('click', function () {\n      runBulkRecruit(document.getElementById('bulk-rm-sel').value);\n    });\n    view.querySelectorAll('[data-bulk-quick]').forEach(function (btn) {\n      btn.addEventListener('click', function () { runBulkRecruit(btn.dataset.bulkQuick); });\n    });\n\n    document.getElementById('new-prog-btn').addEventListener('click', function () { openProgramModal({}, loadFromServer); });\n    var goCsv = document.getElementById('go-csv-btn');\n    if (goCsv) goCsv.addEventListener('click', function () { state.page = 'csv'; renderShell(); });\n    var exp = document.getElementById('exp-prog-btn');\n    if (exp) exp.addEventListener('click', function () {\n      call('exportPrograms', {}).then(function (csv) { downloadCsv('programs_2027.csv', csv); }).catch(function (e) { toast(e.message, true); });\n    });\n    loadFromServer();\n  }\n\n  function openProgramModal(p, onDone) {\n    var root = document.getElementById('modal-root');\n    var teamOpts = getTeamOptionsHtml(p.team || boot.user.team);\n    var rm = p.recruitMode || 'UPCOMING';\n    root.innerHTML =\n      '<div class=\"modal-bg\"><div class=\"modal\">' +\n      '<div class=\"page-bar\"><h1>' + (p.id ? '프로그램 수정 (' + esc(p.id) + ')' : '새 프로그램 등록') + '</h1><button class=\"btn btn--sm\" id=\"close-modal\">닫기</button></div>' +\n      '<form id=\"prog-form\">' +\n      '<div class=\"grid-2\">' +\n        '<div class=\"field\"><label>프로그램명 *</label><input class=\"input\" name=\"name\" maxlength=\"40\" required value=\"' + esc(p.name) + '\"></div>' +\n        '<div class=\"field\"><label>모집 상태 *</label><select class=\"select\" name=\"recruitMode\"><option value=\"UPCOMING\"' + (rm === 'UPCOMING' ? ' selected' : '') + '>모집예정</option><option value=\"OPEN\"' + (rm === 'OPEN' ? ' selected' : '') + '>모집중</option><option value=\"ALWAYS\"' + (rm === 'ALWAYS' ? ' selected' : '') + '>상시모집</option><option value=\"CLOSED\"' + (rm === 'CLOSED' ? ' selected' : '') + '>모집완료</option></select></div>' +\n        '<div class=\"field\"><label>카테고리 *</label><input class=\"input\" name=\"lifecycle\" list=\"gas-life-opts\" required placeholder=\"예: 영유아·아동, 청·장년, 중·고령, 전연령, 지역사회\" value=\"' + esc(formatLifeLabel(p.lifecycle) === '-' ? '' : formatLifeLabel(p.lifecycle)) + '\"><datalist id=\"gas-life-opts\"><option value=\"영유아·아동\"></option><option value=\"청·장년\"></option><option value=\"중·고령\"></option><option value=\"전연령\"></option><option value=\"지역사회\"></option></datalist></div>' +\n        '<div class=\"field\"><label>사업팀 *</label><select class=\"select\" name=\"team\">' + teamOpts + '</select></div>' +\n        '<div class=\"field\"><label>대상 *</label><input class=\"input\" name=\"target\" required placeholder=\"예: 만 7~12세 발달장애 아동\" value=\"' + esc(p.target) + '\"></div>' +\n        '<div class=\"field\"><label>대상유형 코드 (복수 |)</label><input class=\"input\" name=\"targetTags\" placeholder=\"예: DD|FAMILY\" value=\"' + esc(p.targetTags) + '\"></div>' +\n        '<div class=\"field\"><label>최소연령 / 최대연령</label><div class=\"grid-2\"><input class=\"input\" name=\"ageMin\" type=\"number\" placeholder=\"최소\" value=\"' + esc(p.ageMin) + '\"><input class=\"input\" name=\"ageMax\" type=\"number\" placeholder=\"최대\" value=\"' + esc(p.ageMax) + '\"></div></div>' +\n        '<div class=\"field\"><label>정원 (0 또는 - = 제한없음)</label><input class=\"input\" name=\"capacity\" type=\"text\" placeholder=\"예: 24, 그룹당 3명, -\" value=\"' + esc(p.capacity === 0 || p.capacity == null ? '' : p.capacity) + '\"></div>' +\n        '<div class=\"field\"><label>기간 시작 *</label><input class=\"input\" name=\"periodStart\" type=\"date\" value=\"' + esc(p.periodStart) + '\"></div>' +\n        '<div class=\"field\"><label>기간 종료 *</label><input class=\"input\" name=\"periodEnd\" type=\"date\" value=\"' + esc(p.periodEnd) + '\"></div>' +\n        '<div class=\"field\"><label>모집 시작 (비우면 상시)</label><input class=\"input\" name=\"recruitStart\" type=\"date\" value=\"' + esc(p.recruitStart) + '\"></div>' +\n        '<div class=\"field\"><label>모집 종료</label><input class=\"input\" name=\"recruitEnd\" type=\"date\" value=\"' + esc(p.recruitEnd) + '\"></div>' +\n        '<div class=\"field\"><label>운영 일정</label><input class=\"input\" name=\"schedule\" placeholder=\"예: 매주 화 14:00~16:00\" value=\"' + esc(p.schedule) + '\"></div>' +\n        '<div class=\"field\"><label>장소 / 이용료</label><div class=\"grid-2\"><input class=\"input\" name=\"location\" placeholder=\"장소\" value=\"' + esc(p.location) + '\"><input class=\"input\" name=\"fee\" placeholder=\"이용료(무료 등)\" value=\"' + esc(p.fee) + '\"></div></div>' +\n        '<div class=\"field\"><label>담당자 *</label><input class=\"input\" name=\"managerName\" value=\"' + esc(p.managerName || boot.user.name) + '\"></div>' +\n        '<div class=\"field\"><label>문의 전화 / 내선</label><div class=\"grid-2\"><input class=\"input\" name=\"contactPhone\" value=\"' + esc(p.contactPhone || boot.user.ext || boot.orgPhone) + '\"><input class=\"input\" name=\"contactExt\" placeholder=\"내선\" value=\"' + esc(p.contactExt) + '\"></div></div>' +\n      '</div>' +\n      '<div class=\"field\"><label>한줄 요약 (60자 이내)</label><input class=\"input\" name=\"summary\" maxlength=\"60\" value=\"' + esc(p.summary) + '\"></div>' +\n      '<div class=\"field\"><label>상세 내용 *</label><textarea class=\"textarea\" name=\"content\">' + esc(p.content) + '</textarea></div>' +\n      '<div class=\"field\"><label>쉬운 설명 (발달장애인·어르신용 200자 이내)</label><textarea class=\"textarea\" name=\"easyText\" maxlength=\"200\">' + esc(p.easyText) + '</textarea></div>' +\n      '<div class=\"btn-row\" style=\"justify-content:flex-end;margin-top:16px\">' +\n        '<button type=\"button\" class=\"btn\" data-save-status=\"DRAFT\">임시저장</button>' +\n        '<button type=\"button\" class=\"btn btn--primary\" data-save-status=\"PUBLISHED\">게시하기</button>' +\n      '</div></form></div></div>';\n\n    document.getElementById('close-modal').addEventListener('click', function () { root.innerHTML = ''; });\n    root.querySelectorAll('[data-save-status]').forEach(function (btn) {\n      btn.addEventListener('click', function () {\n        var fd = new FormData(document.getElementById('prog-form'));\n        var obj = { id: p.id || '', status: btn.dataset.saveStatus };\n        fd.forEach(function (v, k) { obj[k] = v; });\n        call('saveProgram', obj, p.updatedAt || '').then(function () {\n          root.innerHTML = '';\n          toast('저장했어요.');\n          if (onDone) onDone();\n          else renderPrograms();\n        }).catch(function (e) { toast(e.message, true); });\n      });\n    });\n  }\n\n  function renderApplications() {\n    var view = document.getElementById('view');\n    var isTeamAdmin = boot.user.role === 'TEAM_ADMIN' || boot.user.role === 'SUPER_ADMIN';\n    view.innerHTML =\n      '<div class=\"page-bar\"><h1>신청 관리</h1><div class=\"btn-row\">' +\n      (isTeamAdmin ? '<button type=\"button\" class=\"btn\" id=\"exp-app-btn\">엑셀(CSV) 내보내기</button>' : '') +\n      '</div></div>' +\n      '<div class=\"card\"><div class=\"btn-row\" style=\"margin-bottom:12px\">' +\n      '<select class=\"select\" id=\"app-st\" style=\"max-width:180px\"><option value=\"PENDING_ONLY\">미처리 (접수·확인중)</option><option value=\"\">전체 상태</option><option value=\"NEW\">접수</option><option value=\"CHECKING\">확인중</option><option value=\"CONTACTED\">연락완료</option><option value=\"CONFIRMED\">참여안내완료</option><option value=\"WAITLIST\">대기</option></select>' +\n      '<input class=\"input\" id=\"app-q\" placeholder=\"접수번호·프로그램명 검색\" style=\"max-width:260px\">' +\n      '</div><div id=\"app-table\" class=\"table-wrap\">불러오는 중…</div></div>';\n\n    function load() {\n      call('listApplications', {\n        status: document.getElementById('app-st').value,\n        q: document.getElementById('app-q').value\n      }).then(function (list) {\n        var el = document.getElementById('app-table');\n        if (!list.length) { el.innerHTML = '<p>해당 신청 내역이 없습니다.</p>'; return; }\n        el.innerHTML = '<table><thead><tr><th>상태</th><th>접수번호</th><th>접수일시</th><th>프로그램명</th><th>신청자</th><th>등록여부</th><th>담당자</th><th></th></tr></thead><tbody>' +\n          list.map(function (a) {\n            return '<tr>' +\n              '<td><span class=\"badge badge--' + esc(a.status) + '\">' + esc(a.status) + '</span></td>' +\n              '<td>' + esc(a.appId) + '</td>' +\n              '<td>' + esc(a.createdAt.slice(0, 16).replace('T', ' ')) + '</td>' +\n              '<td>' + esc(a.programName) + '</td>' +\n              '<td>' + esc(a.nameMasked) + ' (' + esc(a.phoneMasked) + ')</td>' +\n              '<td>' + esc(a.registered) + '</td>' +\n              '<td>' + esc(a.assignee || '-') + '</td>' +\n              '<td><button class=\"btn btn--sm btn--primary\" data-open-app=\"' + esc(a.appId) + '\">상세·처리</button></td>' +\n              '</tr>';\n          }).join('') + '</tbody></table>';\n        el.querySelectorAll('[data-open-app]').forEach(function (b) {\n          b.addEventListener('click', function () { openAppModal(b.dataset.openApp, load); });\n        });\n      }).catch(function (e) { toast(e.message, true); });\n    }\n\n    document.getElementById('app-st').addEventListener('change', load);\n    document.getElementById('app-q').addEventListener('input', load);\n    var exp = document.getElementById('exp-app-btn');\n    if (exp) exp.addEventListener('click', function () {\n      call('exportApplications', { status: document.getElementById('app-st').value }).then(function (csv) {\n        downloadCsv('applications_' + new Date().toISOString().slice(0, 10) + '.csv', csv);\n      }).catch(function (e) { toast(e.message, true); });\n    });\n    load();\n    if (state.initId) {\n      var id = state.initId; state.initId = '';\n      openAppModal(id, load);\n    }\n  }\n\n  function openAppModal(appId, onSaved) {\n    call('getApplication', appId).then(function (a) {\n      var root = document.getElementById('modal-root');\n      var smsBody = encodeURIComponent('[강동어울림복지관] ' + a.programName + ' 신청(접수번호 ' + a.appId + ') 확인되었습니다. 곧 연락드리겠습니다.');\n      root.innerHTML =\n        '<div class=\"modal-bg\"><div class=\"modal\">' +\n        '<div class=\"page-bar\"><h1>신청 상세 · ' + esc(a.appId) + '</h1><button class=\"btn btn--sm\" id=\"close-modal\">닫기</button></div>' +\n        '<div class=\"btn-row\" style=\"margin-bottom:14px\">' +\n          '<a class=\"btn btn--primary\" href=\"tel:' + esc(a.phone) + '\">📞 전화 걸기 (' + esc(a.phone) + ')</a>' +\n          '<a class=\"btn\" href=\"sms:' + esc(a.phone) + '?body=' + smsBody + '\">💬 문자 보내기</a>' +\n        '</div>' +\n        '<div class=\"grid-2\">' +\n          '<div><strong>프로그램</strong>: ' + esc(a.programName) + '</div>' +\n          '<div><strong>사업팀</strong>: ' + esc(a.team) + '</div>' +\n          '<div><strong>이름</strong>: ' + esc(a.name) + ' (' + esc(a.applicantType) + ')</div>' +\n          '<div><strong>생년월일</strong>: ' + esc(a.birthDate) + '</div>' +\n          '<div><strong>장애 정보</strong>: ' + esc(a.hasDisability) + (a.disabilityType ? ' (' + esc(a.disabilityType) + ')' : '') + '</div>' +\n          '<div><strong>복지관 등록</strong>: ' + esc(a.registered) + '</div>' +\n          (a.guardianName ? '<div><strong>보호자</strong>: ' + esc(a.guardianName) + ' (' + esc(a.guardianRelation) + ', ' + esc(a.guardianPhone) + ')</div>' : '') +\n        '</div>' +\n        '<div class=\"field\" style=\"margin-top:12px\"><label>문의 내용</label><div class=\"card\" style=\"padding:10px\">' + esc(a.inquiry || '없음') + '</div></div>' +\n        '<div class=\"grid-2\" style=\"margin-top:12px\">' +\n          '<div class=\"field\"><label>처리 상태</label><select class=\"select\" id=\"m-status\">' +\n            ['NEW','CHECKING','CONTACTED','CONFIRMED','WAITLIST','REJECTED','CANCELED'].map(function (s) {\n              return '<option value=\"' + s + '\"' + (a.status === s ? ' selected' : '') + '>' + s + '</option>';\n            }).join('') +\n          '</select></div>' +\n          '<div class=\"field\"><label>처리 담당자 이메일</label><input class=\"input\" id=\"m-assignee\" value=\"' + esc(a.assignee || boot.user.email) + '\"></div>' +\n        '</div>' +\n        '<div class=\"field\"><label>상담 메모 (내부용)</label><textarea class=\"textarea\" id=\"m-memo\">' + esc(a.staffMemo || '') + '</textarea></div>' +\n        '<div class=\"btn-row\" style=\"justify-content:flex-end\"><button class=\"btn btn--primary\" id=\"save-app-btn\">저장하기</button></div>' +\n        '</div></div>';\n\n      document.getElementById('close-modal').addEventListener('click', function () { root.innerHTML = ''; });\n      document.getElementById('save-app-btn').addEventListener('click', function () {\n        call('updateApplication', appId, {\n          status: document.getElementById('m-status').value,\n          assignee: document.getElementById('m-assignee').value,\n          staffMemo: document.getElementById('m-memo').value,\n        }).then(function () {\n          root.innerHTML = '';\n          toast('저장했어요.');\n          if (onSaved) onSaved();\n        }).catch(function (e) { toast(e.message, true); });\n      });\n    }).catch(function (e) { toast(e.message, true); });\n  }\n\n  function renderCsv() {\n    var view = document.getElementById('view');\n    var parsedRows = [];\n    var currentFileName = '';\n    view.innerHTML =\n      '<div class=\"page-bar\"><h1>CSV 자동 일괄 등록 <small style=\"font-size:13px;color:var(--blue-700);font-weight:600\">(v3.0 내장 파서)</small></h1><div class=\"btn-row\">' +\n        '<button type=\"button\" class=\"btn\" id=\"dl-simple-tpl\">📥 8개 항목 간편 양식 받기</button>' +\n      '</div></div>' +\n      '<div class=\"card\">' +\n      '<p style=\"margin-top:0\"><strong>간편 양식 8개 항목</strong>(<code>생애주기, 프로그램명, 내용, 대상, 정원, 기간, 사업팀명, 문의</code>) 또는 구글 시트에서 내려받은 CSV 파일을 그대로 올리면 상단 제목·안내·예시 행을 자동 제외하고 프로그램으로 자동 등록합니다. (UTF-8 / 엑셀 CP949 자동 인식, 최대 500행)</p>' +\n      '<div id=\"csv-drop\" style=\"border:2px dashed var(--blue-200);border-radius:14px;padding:24px;text-align:center;background:var(--blue-50);margin:14px 0;cursor:pointer\">' +\n        '<div style=\"font-weight:700;color:var(--blue-700);margin-bottom:8px\">CSV 파일을 여기에 끌어다 놓거나 클릭해 선택하세요</div>' +\n        '<input type=\"file\" id=\"csv-file\" accept=\".csv,text/csv\">' +\n      '</div>' +\n      '<div class=\"btn-row\" style=\"margin:12px 0\">' +\n        '<select class=\"select\" id=\"csv-mode\" style=\"max-width:280px\"><option value=\"new_only\" selected>중복 제외 · 신규 프로그램만 추가 (권장)</option><option value=\"upsert\">프로그램명·팀 일치 시 덮어쓰기</option><option value=\"append\">중복 여부 무관 모두 추가</option></select>' +\n        '<select class=\"select\" id=\"csv-status\" style=\"max-width:200px\"><option value=\"PUBLISHED\">바로 게시(홈페이지 노출)</option><option value=\"DRAFT\">임시저장(검토 후 게시)</option></select>' +\n        '<label style=\"display:inline-flex;align-items:center;gap:6px;font-weight:600\"><input type=\"checkbox\" id=\"csv-auto\" checked> 파일 올리면 자동 등록</label>' +\n        '<button type=\"button\" class=\"btn\" id=\"csv-dry-btn\">검증 미리보기</button>' +\n        '<button type=\"button\" class=\"btn btn--primary\" id=\"csv-run-btn\">자동 등록 실행</button>' +\n      '</div><div id=\"csv-out\"></div></div>';\n\n    document.getElementById('dl-simple-tpl').addEventListener('click', function () {\n      var tpl = '\\uFEFF생애주기,프로그램명,내용,대상,정원,기간,사업팀명,문의\\r\\n' +\n        '영유아·아동,성장에너지심리운동,\"아동의 발달 특성에 맞춘 개별 및 그룹 신체놀이를 통해 신체조절 능력을 기르고, 다양한 움직임과 또래와 함께하는 놀이를 경험합니다.\",독립보행이 가능한 5세~13세,24명,\"1월 ~ 12월\\n(주 1, 2회)\",성장지원팀,070-4215-2200\\r\\n' +\n        '영유아·아동,어울림심리운동,\"다양한 감각놀이와 신체활동을 통해 움직임을 경험하고 또래와 함께 놀이하는 즐거움을 느낍니다.\",강동구 통합어린이집 재원아동 5세~7세,그룹당 3명,\"3월 ~ 12월\\n(12회기, 주1회)\",성장지원팀,070-4215-2200\\r\\n';\n      downloadCsv('강동어울림_2027_프로그램_간편양식.csv', tpl);\n    });\n\n    /** RFC 4180 준수 내장 CSV 파서 (외부 CDN 없이 100% 자체 동작, 따옴표 안 줄바꿈·쉼표 완벽 지원) */\n    function parseCsvMatrix(text) {\n      var rows = [];\n      var row = [];\n      var cell = '';\n      var inQuotes = false;\n      var s = String(text || '').replace(/^\\uFEFF/, '');\n      for (var i = 0; i < s.length; i++) {\n        var ch = s[i];\n        if (inQuotes) {\n          if (ch === '\"') {\n            if (s[i + 1] === '\"') { cell += '\"'; i++; }\n            else inQuotes = false;\n          } else {\n            cell += ch;\n          }\n        } else {\n          if (ch === '\"') {\n            inQuotes = true;\n          } else if (ch === ',') {\n            row.push(cell); cell = '';\n          } else if (ch === '\\r') {\n            if (s[i + 1] === '\\n') i++;\n            row.push(cell); rows.push(row); row = []; cell = '';\n          } else if (ch === '\\n') {\n            row.push(cell); rows.push(row); row = []; cell = '';\n          } else {\n            cell += ch;\n          }\n        }\n      }\n      if (cell.length > 0 || row.length > 0) {\n        row.push(cell);\n        rows.push(row);\n      }\n      return rows;\n    }\n\n    function parseSmartCsv(text) {\n      var matrix = parseCsvMatrix(text);\n      var headerIdx = -1;\n      for (var i = 0; i < Math.min(matrix.length, 25); i++) {\n        var row = matrix[i] || [];\n        var compact = row.map(function (c) { return String(c || '').replace(/\\s+/g, ''); }).join('|');\n        if ((compact.indexOf('프로그램명') >= 0 || compact.indexOf('서비스명') >= 0 || compact.indexOf('사업명') >= 0) &&\n            (compact.indexOf('생애주기') >= 0 || compact.indexOf('카테고리') >= 0 || compact.indexOf('사업팀') >= 0 || compact.indexOf('대상') >= 0 || compact.indexOf('내용') >= 0)) {\n          headerIdx = i;\n          break;\n        }\n      }\n      if (headerIdx < 0) headerIdx = 0;\n      var headers = (matrix[headerIdx] || []).map(function (h) { return String(h || '').replace(/\\s*\\r?\\n\\s*/g, ' ').trim(); });\n      var out = [];\n      for (var r = headerIdx + 1; r < matrix.length; r++) {\n        var cells = matrix[r] || [];\n        var hasAny = false;\n        var obj = {};\n        for (var c = 0; c < headers.length; c++) {\n          if (!headers[c]) continue;\n          var val = cells[c] == null ? '' : String(cells[c]);\n          if (val.trim() !== '') hasAny = true;\n          obj[headers[c]] = val;\n        }\n        if (hasAny) out.push(obj);\n      }\n      return out;\n    }\n\n    function decodeCsvBuffer(buf) {\n      var text = new TextDecoder('utf-8').decode(buf);\n      if (text.indexOf('\\uFFFD') >= 0) {\n        try { text = new TextDecoder('euc-kr').decode(buf); }\n        catch (e1) {\n          try { text = new TextDecoder('ks_c_5601-1987').decode(buf); } catch (e2) { /* fallback utf-8 */ }\n        }\n      }\n      return text;\n    }\n\n    function handleFile(file) {\n      if (!file) return;\n      currentFileName = file.name;\n      var outEl = document.getElementById('csv-out');\n      outEl.innerHTML = '<p style=\"color:var(--blue-700);font-weight:600\">📂 파일을 읽고 분석하는 중입니다…</p>';\n      var reader = new FileReader();\n      reader.onload = function () {\n        try {\n          var text = decodeCsvBuffer(reader.result);\n          parsedRows = parseSmartCsv(text);\n          if (!parsedRows.length) {\n            outEl.innerHTML = '<p style=\"color:var(--danger-600);font-weight:600\">읽을 수 있는 프로그램 행이 없습니다. CSV 첫 줄(헤더)에 <strong>생애주기</strong>와 <strong>프로그램명</strong>이 있는지 확인해 주세요.</p>';\n            return;\n          }\n          if (document.getElementById('csv-auto').checked) {\n            outEl.innerHTML = '<p style=\"color:var(--blue-700);font-weight:600\">⏳ <strong>' + parsedRows.length + '행</strong>을 읽었습니다. 스프레드시트에 자동 등록하고 있어요… (잠시만 기다려 주세요)</p>';\n            runImport(false);\n          } else {\n            outEl.innerHTML = '<p style=\"color:var(--blue-700);font-weight:600\">⏳ <strong>' + parsedRows.length + '행</strong>을 읽었습니다. 검증 미리보기를 실행하고 있어요…</p>';\n            runImport(true);\n          }\n        } catch (err) {\n          outEl.innerHTML = '<p style=\"color:var(--danger-600);font-weight:600\">❌ CSV 파일 읽기 오류: ' + esc(err && err.message ? err.message : String(err)) + '</p>';\n          toast('CSV 읽기 오류: ' + (err && err.message ? err.message : err), true);\n        }\n      };\n      reader.onerror = function () {\n        outEl.innerHTML = '<p style=\"color:var(--danger-600);font-weight:600\">❌ 파일을 열 수 없습니다. 다른 프로그램(엑셀 등)에서 열려 있다면 닫고 다시 시도해 주세요.</p>';\n      };\n      reader.readAsArrayBuffer(file);\n    }\n\n    var fileInput = document.getElementById('csv-file');\n    var dropZone = document.getElementById('csv-drop');\n    fileInput.addEventListener('click', function () { fileInput.value = ''; parsedRows = []; });\n    fileInput.addEventListener('change', function (e) { handleFile(e.target.files[0]); });\n    dropZone.addEventListener('click', function (e) { if (e.target !== fileInput) fileInput.click(); });\n    dropZone.addEventListener('dragover', function (e) { e.preventDefault(); dropZone.style.borderColor = 'var(--blue-600)'; });\n    dropZone.addEventListener('dragleave', function () { dropZone.style.borderColor = 'var(--blue-200)'; });\n    dropZone.addEventListener('drop', function (e) {\n      e.preventDefault();\n      dropZone.style.borderColor = 'var(--blue-200)';\n      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {\n        handleFile(e.dataTransfer.files[0]);\n      }\n    });\n\n    function runImport(dryRun) {\n      var mode = document.getElementById('csv-mode').value;\n      var defStatus = document.getElementById('csv-status').value;\n      var outEl = document.getElementById('csv-out');\n      var dryBtn = document.getElementById('csv-dry-btn');\n      var runBtn = document.getElementById('csv-run-btn');\n      if (dryBtn) dryBtn.disabled = true;\n      if (runBtn) runBtn.disabled = true;\n\n      var CHUNK = 200;\n      var chunks = [];\n      for (var i = 0; i < parsedRows.length; i += CHUNK) {\n        chunks.push(parsedRows.slice(i, i + CHUNK));\n      }\n      var agg = { total: 0, success: 0, dupSkipped: 0, skipped: 0, fail: 0, results: [] };\n      var rowOffset = 0;\n\n      function nextChunk(idx) {\n        if (idx >= chunks.length) {\n          if (dryBtn) dryBtn.disabled = false;\n          if (runBtn) runBtn.disabled = false;\n          toast((dryRun ? '검증 완료: ' : '등록 완료: ') + '신규 ' + agg.success + '건 / 중복제외 ' + agg.dupSkipped + '건 / 실패 ' + agg.fail + '건');\n          outEl.innerHTML =\n            '<div class=\"btn-row\" style=\"justify-content:space-between;margin:10px 0\">' +\n              '<p style=\"margin:0\"><strong>총 ' + agg.total + '행</strong> · ' + (dryRun ? '신규 등록 예정 ' : '신규 등록 완료 ') + '<strong style=\"color:var(--success-600)\">' + agg.success + '건</strong> · 기존 중복 제외 <strong style=\"color:var(--blue-700)\">' + agg.dupSkipped + '건</strong> · 안내/예시 제외 ' + agg.skipped + '건 · 실패 <strong style=\"color:var(--danger-600)\">' + agg.fail + '건</strong></p>' +\n              (!dryRun ? '<button type=\"button\" class=\"btn btn--primary btn--sm\" id=\"csv-go-progs\">📋 프로그램 관리에서 바로 보기</button>' : '') +\n            '</div>' +\n            '<div class=\"table-wrap\"><table><thead><tr><th>행</th><th>결과</th><th>프로그램명</th><th>생애주기</th><th>사업팀</th><th>비고</th></tr></thead><tbody>' +\n            agg.results.map(function (x) {\n              var icon = x.duplicate ? '🔁' : (x.skipped ? '⏭️' : (x.ok ? '✅' : '❌'));\n              return '<tr><td>' + x.rowIndex + '</td><td>' + icon + '</td><td>' + esc(x.name) + '</td><td>' + esc(x.lifecycle || '-') + '</td><td>' + esc(x.team || '-') + '</td><td>' + esc((x.errors || []).join(', ')) + '</td></tr>';\n            }).join('') + '</tbody></table></div>';\n          var gp = document.getElementById('csv-go-progs');\n          if (gp) gp.addEventListener('click', function () { state.page = 'programs'; renderShell(); });\n          return;\n        }\n\n        var doneRows = idx * CHUNK;\n        outEl.innerHTML = '<p style=\"color:var(--blue-700);font-weight:600\">⏳ ' + (dryRun ? '검증 미리보기를' : '스프레드시트에 등록을') + ' 진행하고 있습니다… (' + Math.min(doneRows + chunks[idx].length, parsedRows.length) + ' / ' + parsedRows.length + '행)</p>';\n        call('importPrograms', JSON.stringify(chunks[idx]), mode, dryRun, currentFileName, defStatus)\n          .then(function (r) {\n            agg.total += (r.total || 0);\n            agg.success += (r.success || 0);\n            agg.dupSkipped += (r.dupSkipped || 0);\n            agg.skipped += (r.skipped || 0);\n            agg.fail += (r.fail || 0);\n            (r.results || []).forEach(function (item) {\n              item.rowIndex = item.rowIndex + rowOffset;\n              agg.results.push(item);\n            });\n            rowOffset += chunks[idx].length;\n            nextChunk(idx + 1);\n          }).catch(function (e) {\n            if (dryBtn) dryBtn.disabled = false;\n            if (runBtn) runBtn.disabled = false;\n            var msg = e && e.message ? e.message : String(e);\n            outEl.innerHTML = '<p style=\"color:var(--danger-600);font-weight:600\">❌ 등록 실패: ' + esc(msg) + '</p>';\n            toast('등록 실패: ' + msg, true);\n          });\n      }\n      nextChunk(0);\n    }\n    function ensureParsedAndRun(dryRun) {\n      if (parsedRows.length > 0) {\n        runImport(dryRun);\n        return;\n      }\n      var f = fileInput && fileInput.files && fileInput.files[0];\n      if (!f) {\n        toast('먼저 CSV 파일을 선택해 주세요.', true);\n        return;\n      }\n      currentFileName = f.name;\n      var outEl = document.getElementById('csv-out');\n      outEl.innerHTML = '<p style=\"color:var(--blue-700);font-weight:600\">📂 파일을 읽고 분석하는 중입니다…</p>';\n      var reader = new FileReader();\n      reader.onload = function () {\n        try {\n          var text = decodeCsvBuffer(reader.result);\n          parsedRows = parseSmartCsv(text);\n          if (!parsedRows.length) {\n            outEl.innerHTML = '<p style=\"color:var(--danger-600);font-weight:600\">읽을 수 있는 프로그램 행이 없습니다.</p>';\n            return;\n          }\n          runImport(dryRun);\n        } catch (err) {\n          outEl.innerHTML = '<p style=\"color:var(--danger-600);font-weight:600\">❌ CSV 파일 읽기 오류: ' + esc(err && err.message ? err.message : String(err)) + '</p>';\n        }\n      };\n      reader.readAsArrayBuffer(f);\n    }\n    document.getElementById('csv-dry-btn').addEventListener('click', function () { ensureParsedAndRun(true); });\n    document.getElementById('csv-run-btn').addEventListener('click', function () { ensureParsedAndRun(false); });\n  }\n\n  function renderSettings() {\n    var view = document.getElementById('view');\n    call('getSettings').then(function (data) {\n      var html = '<div class=\"page-bar\"><h1>알림 · 사이트 설정</h1></div>';\n      if (data.isSuper && data.site) {\n        var s = data.site;\n        html += '<div class=\"card\"><h2>사이트 설정</h2><form id=\"site-set-form\" class=\"grid-2\">' +\n          '<div class=\"field\"><label>상단 공지 (비우면 숨김)</label><input class=\"input\" name=\"SITE_NOTICE\" value=\"' + esc(s.SITE_NOTICE) + '\"></div>' +\n          '<div class=\"field\"><label>전체 온라인 신청 접수</label><select class=\"select\" name=\"APPLY_OPEN\"><option value=\"Y\"' + (s.APPLY_OPEN !== 'N' ? ' selected' : '') + '>열림 (Y)</option><option value=\"N\"' + (s.APPLY_OPEN === 'N' ? ' selected' : '') + '>일시중지 (N)</option></select></div>' +\n          '<div class=\"field\"><label>대표 전화</label><input class=\"input\" name=\"ORG_PHONE\" value=\"' + esc(s.ORG_PHONE) + '\"></div>' +\n          '<div class=\"field\"><label>보유 기간 (일)</label><input class=\"input\" name=\"RETENTION_DAYS\" type=\"number\" value=\"' + esc(s.RETENTION_DAYS) + '\"></div>' +\n          '<div class=\"field\"><label>총괄 Google Chat 웹훅 (현재: ' + esc(s.GLOBAL_WEBHOOK_MASKED || '미설정') + ')</label><input class=\"input\" name=\"GLOBAL_WEBHOOK\" placeholder=\"변경 시에만 새 웹훅 URL 입력\"></div>' +\n          '<div class=\"field\" style=\"align-self:end\"><button type=\"submit\" class=\"btn btn--primary\">사이트 설정 저장</button></div>' +\n          '</form></div>';\n      }\n      html += '<div class=\"card\"><h2>팀별 Google Chat 알림</h2><div class=\"table-wrap\"><table><thead><tr><th>팀명</th><th>웹훅 URL (변경 시 입력)</th><th>신규알림</th><th>상태알림</th><th>작업</th></tr></thead><tbody>' +\n        data.teams.map(function (t) {\n          return '<tr data-team-row=\"' + esc(t.teamId) + '\">' +\n            '<td><strong>' + esc(t.teamName) + '</strong><br><small>' + esc(t.webhookMasked || '미설정') + '</small></td>' +\n            '<td><input class=\"input\" data-wh placeholder=\"https://chat.googleapis.com/v1/spaces/...\"></td>' +\n            '<td><input type=\"checkbox\" data-nnew' + (t.notifyNew ? ' checked' : '') + '></td>' +\n            '<td><input type=\"checkbox\" data-nst' + (t.notifyStatus ? ' checked' : '') + '></td>' +\n            '<td class=\"btn-row\"><button class=\"btn btn--sm btn--primary\" data-save-wh>저장</button><button class=\"btn btn--sm\" data-test-wh>테스트</button></td>' +\n            '</tr>';\n        }).join('') + '</tbody></table></div></div>';\n      view.innerHTML = html;\n\n      var sf = document.getElementById('site-set-form');\n      if (sf) sf.addEventListener('submit', function (e) {\n        e.preventDefault();\n        var fd = new FormData(sf);\n        var patch = {};\n        fd.forEach(function (v, k) { patch[k] = v; });\n        call('saveSettings', patch).then(function () { toast('저장했어요.'); renderSettings(); }).catch(function (err) { toast(err.message, true); });\n      });\n\n      view.querySelectorAll('[data-team-row]').forEach(function (tr) {\n        var tid = tr.dataset.teamRow;\n        tr.querySelector('[data-save-wh]').addEventListener('click', function () {\n          call('saveTeamNotify', tid, tr.querySelector('[data-wh]').value, tr.querySelector('[data-nnew]').checked, tr.querySelector('[data-nst]').checked)\n            .then(function () { toast('웹훅 설정을 저장했어요.'); renderSettings(); })\n            .catch(function (e) { toast(e.message, true); });\n        });\n        tr.querySelector('[data-test-wh]').addEventListener('click', function () {\n          call('testWebhook', tid).then(function () { toast('테스트 메시지를 보냈어요!'); }).catch(function (e) { toast(e.message, true); });\n        });\n      });\n    }).catch(function (e) { toast(e.message, true); });\n  }\n\n  function renderStaff() {\n    var view = document.getElementById('view');\n    call('listStaff').then(function (list) {\n      view.innerHTML = '<div class=\"page-bar\"><h1>직원 승인 · 권한</h1></div><div class=\"card table-wrap\"><table><thead><tr><th>이메일</th><th>이름</th><th>소속팀</th><th>권한</th><th></th></tr></thead><tbody>' +\n        list.map(function (s) {\n          return '<tr data-em=\"' + esc(s.email) + '\"><td>' + esc(s.email) + '</td><td>' + esc(s.name) + '</td><td>' + esc(s.team) + '</td>' +\n            '<td><select class=\"select\" data-role>' + ['PENDING','STAFF','TEAM_ADMIN','SUPER_ADMIN','DISABLED'].map(function (r) {\n              return '<option value=\"' + r + '\"' + (s.role === r ? ' selected' : '') + '>' + r + '</option>';\n            }).join('') + '</select></td>' +\n            '<td class=\"btn-row\"><button class=\"btn btn--sm btn--primary\" data-save-st>저장</button><button class=\"btn btn--sm\" data-reset-pin>비밀번호 초기화</button></td></tr>';\n        }).join('') + '</tbody></table></div>';\n      view.querySelectorAll('[data-save-st]').forEach(function (btn) {\n        btn.addEventListener('click', function () {\n          var tr = btn.closest('tr');\n          call('updateStaff', tr.dataset.em, { role: tr.querySelector('[data-role]').value })\n            .then(function () { toast('권한을 저장했어요.'); })\n            .catch(function (e) { toast(e.message, true); });\n        });\n      });\n      view.querySelectorAll('[data-reset-pin]').forEach(function (btn) {\n        btn.addEventListener('click', function () {\n          var tr = btn.closest('tr');\n          if (!confirm(tr.dataset.em + ' 계정의 비밀번호를 초기화할까요?')) return;\n          call('resetStaffPin', tr.dataset.em)\n            .then(function () { toast('비밀번호를 초기화했어요. 다음 로그인 시 새 4자리를 설정합니다.'); })\n            .catch(function (e) { toast(e.message, true); });\n        });\n      });\n    }).catch(function (e) { toast(e.message, true); });\n  }\n\n  function renderAudit() {\n    var view = document.getElementById('view');\n    call('getAuditLog', 100).then(function (rows) {\n      view.innerHTML = '<div class=\"page-bar\"><h1>감사 로그 (최근 100건)</h1></div><div class=\"card table-wrap\"><table><thead><tr><th>시각</th><th>작업자</th><th>동작</th><th>대상</th><th>내용</th></tr></thead><tbody>' +\n        rows.map(function (r) {\n          return '<tr><td>' + esc(r.timestamp) + '</td><td>' + esc(r.actor) + '</td><td>' + esc(r.action) + '</td><td>' + esc(r.targetId) + '</td><td>' + esc(r.summary) + '</td></tr>';\n        }).join('') + '</tbody></table></div>';\n    }).catch(function (e) { toast(e.message, true); });\n  }\n\n  function init() {\n    call('getBootstrap').then(function (data) {\n      boot = data;\n      if (['STAFF', 'TEAM_ADMIN', 'SUPER_ADMIN'].indexOf(boot.user.role) >= 0) {\n        if (boot.pinRequired) renderPinGate();\n        else renderShell();\n      } else if (boot.user && boot.user.needEmailInput) {\n        renderStaffLoginGate('');\n      } else {\n        renderGate();\n      }\n    }).catch(function (err) {\n      setAuthToken('');\n      appEl.innerHTML =\n        '<div class=\"card gate\"><h1>연결 확인이 필요해요</h1>' +\n        '<p style=\"color:#b91c1c;font-weight:600\">' + esc(err && err.message ? err.message : String(err)) + '</p>' +\n        '<div class=\"btn-row\"><button type=\"button\" class=\"btn btn--primary\" id=\"init-retry-btn\" style=\"flex:1\">다시 시도</button></div>' +\n        backToMainHtml() + '</div>';\n      var rb = document.getElementById('init-retry-btn');\n      if (rb) rb.addEventListener('click', init);\n    });\n  }\n\n  init();\n})();\n</script>\n\n</body>\n</html>";

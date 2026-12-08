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

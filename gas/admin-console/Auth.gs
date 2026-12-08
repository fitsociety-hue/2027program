/**
 * Auth.gs — 구글 워크스페이스 도메인 인증 · 역할 권한 게이트 · 회원가입
 */
var ROLE_RANK_ = {
  UNREGISTERED: 0,
  PENDING: 0,
  DISABLED: 0,
  STAFF: 1,
  TEAM_ADMIN: 2,
  SUPER_ADMIN: 3,
};

function currentUser_() {
  var email = String(Session.getActiveUser().getEmail() || '').toLowerCase().trim();
  var props = PropertiesService.getScriptProperties();
  var domain = String(props.getProperty('ORG_DOMAIN') || '').toLowerCase().trim();
  if (!email) throw new Error('구글 워크스페이스 계정 이메일을 확인할 수 없습니다. Apps Script [배포 관리]에서 액세스 권한을 "강동어울림복지관(gde.or.kr) 내 모든 사용자"로 설정해 주세요.');
  if (domain && !email.endsWith('@' + domain)) throw new Error('강동어울림복지관(@' + domain + ') 계정으로만 로그인할 수 있습니다.');

  if (isMasterAdminSession_(email)) {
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

  var cache = CacheService.getScriptCache();
  var cacheKey = 'staff:' + email;
  var cached = cache.get(cacheKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { /* ignore */ }
  }

  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Staff');
  var found = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].email || '').toLowerCase().trim() === email) {
      found = rows[i];
      break;
    }
  }

  if (!found) {
    var supers = String(props.getProperty('SUPER_ADMINS') || '')
      .toLowerCase().split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (supers.indexOf(email) >= 0) {
      var sh = ss.getSheetByName('Staff');
      var now = nowISO_();
      sh.appendRow([email, email.split('@')[0], '', '총괄관리자', '', 'SUPER_ADMIN', now, now, 'system', now]);
      found = { email: email, name: email.split('@')[0], team: '', position: '총괄관리자', ext: '', role: 'SUPER_ADMIN' };
    } else {
      return { email: email, role: 'UNREGISTERED' };
    }
  }

  var user = {
    email: email,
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

function invalidateStaffCache_(email) {
  CacheService.getScriptCache().remove('staff:' + String(email || '').toLowerCase().trim());
}

function requireRole_(minRole) {
  var u = currentUser_();
  if ((ROLE_RANK_[u.role] || 0) < (ROLE_RANK_[minRole] || 99)) {
    throw new Error('FORBIDDEN');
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

/** 관리자 대시보드 직접 로그인 (아이디 / 비밀번호 검증, 5회 실패 시 5분 제한) */
function loginMasterAdmin(id, pw) {
  var email = String(Session.getActiveUser().getEmail() || '').toLowerCase().trim() || 'workspace-admin';
  var cache = CacheService.getScriptCache();
  var failKey = 'masterfail:' + email;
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
  cache.put('master_ok:' + email, '1', 21600); // 6시간
  cache.put('pinok:' + email, '1', 21600);
  var masterUser = {
    email: email,
    name: '총괄관리자',
    team: '',
    position: '관리자',
    ext: '',
    role: 'SUPER_ADMIN',
    hasPin: true,
    isMaster: true,
  };
  var ss = getSS_();
  var dash = buildDashboard_(masterUser, ss);
  try {
    var auditSh = ss.getSheetByName('AuditLog');
    if (auditSh) auditSh.appendRow([nowISO_(), safeCell_(email), 'MASTER_ADMIN_LOGIN', safeCell_(email), '관리자 대시보드 로그인']);
  } catch (e) { /* ignore */ }
  return { ok: true, user: masterUser, dashboard: dash };
}

/** 직위(관장/사무국장/팀장/팀원) → 시스템 권한(role) 자동 매핑 */
function roleForPosition_(position) {
  var p = String(position || '').trim();
  if (p === '관장' || p === '사무국장') return 'SUPER_ADMIN';
  if (p === '팀장') return 'TEAM_ADMIN';
  return 'STAFF';
}

/** 미등록 직원 간편 회원가입 (관장/사무국장/팀장/팀원 + 4자리 비밀번호 앞자리 0 지원 + 단일 RPC 즉시 진입) */
function registerStaff(formInput) {
  var form = formInput;
  if (typeof form === 'string') {
    try { form = JSON.parse(form); } catch (e) { throw new Error('회원가입 입력 데이터 오류: ' + e.message); }
  }
  var u = currentUser_();
  if (u.role !== 'UNREGISTERED') {
    throw new Error('이미 가입된 계정(' + u.email + ')입니다. 새로고침 후 로그인해 주세요.');
  }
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
  if (!sh) {
    setupSheetsOn_(ss);
    sh = ss.getSheetByName('Staff');
  }
  ensurePinCol_(sh);
  var now = nowISO_();
  var autoApprove = String(PropertiesService.getScriptProperties().getProperty('AUTO_APPROVE_STAFF') || 'Y').toUpperCase() !== 'N';
  var initRole = autoApprove ? roleForPosition_(position) : 'PENDING';
  var pinHash = hashPin_(u.email, pin);

  sh.appendRow([safeCell_(u.email), safeCell_(name), safeCell_(team), safeCell_(position), safeCell_(ext), initRole, now, autoApprove ? now : '', autoApprove ? 'auto-workspace' : '', now, pinHash]);
  invalidateStaffCache_(u.email);
  markPinVerified_(u.email);
  try {
    var auditSh = ss.getSheetByName('AuditLog');
    if (auditSh) auditSh.appendRow([now, safeCell_(u.email), 'STAFF_SIGNUP', safeCell_(u.email), safeCell_(name + ' / ' + position + ' / ' + team + ' / ' + ext + ' (' + initRole + ')')]);
  } catch (e) { /* ignore */ }

  try {
    notifyStaffSignup_({ email: u.email, name: name, team: team, position: position }, ss);
  } catch (e) { /* ignore */ }

  var newUser = {
    email: u.email,
    name: name,
    team: team,
    position: position,
    ext: ext,
    role: initRole,
    hasPin: true,
  };
  var dash = (ROLE_RANK_[initRole] >= 1) ? buildDashboard_(newUser, ss) : null;
  return { ok: true, role: initRole, position: position, user: newUser, dashboard: dash };
}

/** 4자리 비밀번호 로그인 확인 (앞자리 0 완벽 지원, 5회 실패 시 5분 제한) */
function verifyPin(rawPin) {
  var u = currentUser_();
  if (u.role === 'UNREGISTERED' || u.role === 'DISABLED') throw new Error('FORBIDDEN');
  var pin = validatePin4_(rawPin);

  if (isMasterAdminSession_(u.email)) {
    return { ok: true, dashboard: buildDashboard_(u, getSS_()) };
  }

  var cache = CacheService.getScriptCache();
  var failKey = 'pinfail:' + u.email;
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= 5) {
    throw new Error('비밀번호를 5회 잘못 입력하여 5분간 잠겼습니다. 잠시 후 다시 시도해 주세요.');
  }

  var ss = getSS_();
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
  if (!stored) throw new Error('먼저 비밀번호 4자리를 설정해 주세요.');

  var expected = hashPin_(u.email, pin);
  if (stored !== expected) {
    cache.put(failKey, String(fails + 1), 300);
    throw new Error('비밀번호 4자리가 일치하지 않습니다. (' + (fails + 1) + '/5)');
  }

  cache.remove(failKey);
  markPinVerified_(u.email);
  return { ok: true, dashboard: buildDashboard_(u, ss) };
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
  clearPinVerified_(u.email);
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

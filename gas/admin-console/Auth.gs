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
  if (!email) throw new Error('UNAUTHORIZED');
  if (domain && !email.endsWith('@' + domain)) throw new Error('UNAUTHORIZED');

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

/** 미등록 직원 간편 회원가입 (구글 워크스페이스 계정 자동 승인 기본 지원) */
function registerStaff(form) {
  var u = currentUser_();
  if (u.role !== 'UNREGISTERED') {
    throw new Error('이미 가입된 계정입니다.');
  }
  var name = String((form && form.name) || '').trim();
  var team = String((form && form.team) || '').trim();
  var position = String((form && form.position) || '').trim();
  var ext = String((form && form.ext) || '').replace(/-{2,}/g, '-').trim();
  if (name.length < 2 || !team) {
    throw new Error('이름과 소속 사업팀을 입력해 주세요.');
  }

  var ss = getSS_();
  var sh = ss.getSheetByName('Staff');
  var now = nowISO_();
  var autoApprove = String(PropertiesService.getScriptProperties().getProperty('AUTO_APPROVE_STAFF') || 'Y').toUpperCase() !== 'N';
  var initRole = autoApprove ? 'STAFF' : 'PENDING';

  sh.appendRow([safeCell_(u.email), safeCell_(name), safeCell_(team), safeCell_(position), safeCell_(ext), initRole, now, autoApprove ? now : '', autoApprove ? 'auto-workspace' : '', now]);
  invalidateStaffCache_(u.email);
  logAudit_(u.email, 'STAFF_SIGNUP', u.email, name + ' / ' + team + ' / ' + ext + ' (' + initRole + ')');

  try {
    notifyStaffSignup_({ email: u.email, name: name, team: team, position: position }, ss);
  } catch (e) { /* ignore */ }

  return { ok: true, role: initRole };
}

/** 로그인한 직원 본인의 개인 정보(이름 · 사업팀명 · 직통전화번호) 추가 · 수정 · 삭제 */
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
  var nextExt  = p.ext  !== undefined ? String(p.ext  || '').trim() : String(targetRow.ext  || '').trim();

  if (nextName && (nextName.length < 2 || nextName.length > 20)) {
    throw new Error('이름은 2~20자로 입력해 주세요.');
  }
  if (nextExt && !/^[0-9\-\s()]{2,20}$/.test(nextExt)) {
    throw new Error('직통전화번호는 숫자와 하이픈(-)으로 입력해 주세요.');
  }
  if (nextTeam) {
    var teams = readSheetObjects_(ss, 'Teams').map(function (t) { return String(t.teamName || '').trim(); });
    if (teams.length && teams.indexOf(nextTeam) < 0) {
      throw new Error('등록된 사업팀을 선택해 주세요.');
    }
  }

  sh.getRange(targetRow._row, 2).setValue(safeCell_(nextName));
  sh.getRange(targetRow._row, 3).setValue(safeCell_(nextTeam));
  sh.getRange(targetRow._row, 5).setValue(safeCell_(nextExt));

  invalidateStaffCache_(u.email);
  logAudit_(u.email, 'PROFILE_UPDATE', u.email,
    '이름:' + (nextName || '(삭제)') + ' / 팀:' + (nextTeam || '(삭제)') + ' / 직통전화:' + (nextExt || '(삭제)'));

  return {
    email: u.email,
    name: nextName,
    team: nextTeam,
    position: String(targetRow.position || '').trim(),
    ext: nextExt,
    role: u.role,
  };
}

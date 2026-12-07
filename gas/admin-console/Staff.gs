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

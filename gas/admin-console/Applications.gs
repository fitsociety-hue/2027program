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

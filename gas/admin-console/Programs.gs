/**
 * Programs.gs — 프로그램 CRUD · 상태 변경(보류/종결/삭제/복원) · 복제 · 낙관적 잠금
 */
var PROG_COLS_ = [
  'id','status','lifecycle','name','nameShort','summary','content','easyText','target','targetTags',
  'ageMin','ageMax','capacity','periodStart','periodEnd','schedule','recruitStart','recruitEnd',
  'team','managerName','contactPhone','contactExt','location','fee','imageKey','featured','sortOrder',
  'holdReason','createdAt','createdBy','updatedAt','updatedBy'
];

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
    if (u.role !== 'SUPER_ADMIN' && String(p.team || '').trim() !== u.team) return false;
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
      lifecycle: String(p.lifecycle || ''),
      name: String(p.name || ''),
      nameShort: String(p.nameShort || ''),
      summary: String(p.summary || ''),
      target: String(p.target || ''),
      capacity: p.capacity,
      periodStart: fmtDateVal_(p.periodStart),
      periodEnd: fmtDateVal_(p.periodEnd),
      recruitStart: fmtDateVal_(p.recruitStart),
      recruitEnd: fmtDateVal_(p.recruitEnd),
      team: String(p.team || ''),
      managerName: String(p.managerName || ''),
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
      assertTeamScope_(u, String(rows[i].team || '').trim());
      var p = rows[i];
      p.periodStart = fmtDateVal_(p.periodStart);
      p.periodEnd = fmtDateVal_(p.periodEnd);
      p.recruitStart = fmtDateVal_(p.recruitStart);
      p.recruitEnd = fmtDateVal_(p.recruitEnd);
      return p;
    }
  }
  throw new Error('프로그램을 찾을 수 없습니다.');
}

function saveProgram(p, expectedUpdatedAt) {
  var u = requireRole_('STAFF');
  if (!p || !String(p.name || '').trim()) throw new Error('프로그램명을 입력해 주세요.');
  if (!String(p.lifecycle || '').trim()) throw new Error('생애주기를 선택해 주세요.');
  var team = u.role === 'SUPER_ADMIN' ? String(p.team || u.team || '').trim() : u.team;
  if (!team) throw new Error('사업팀을 선택해 주세요.');
  assertTeamScope_(u, team);

  var ss = getSS_();
  var sh = ss.getSheetByName('Programs');
  var now = nowISO_();
  var isNew = !String(p.id || '').trim();
  var status = ['DRAFT', 'PUBLISHED'].indexOf(String(p.status || 'DRAFT')) >= 0 ? p.status : 'DRAFT';

  if (isNew) {
    var newId = nextProgramId_(ss);
    var row = [
      newId, status, safeCell_(p.lifecycle), safeCell_(p.name), safeCell_(p.nameShort || ''),
      safeCell_(p.summary || ''), safeCell_(p.content || ''), safeCell_(p.easyText || ''),
      safeCell_(p.target || ''), safeCell_(p.targetTags || ''),
      p.ageMin === '' || p.ageMin == null ? '' : Number(p.ageMin),
      p.ageMax === '' || p.ageMax == null ? '' : Number(p.ageMax),
      p.capacity === '' || p.capacity == null ? 0 : (/^\d+$/.test(String(p.capacity).trim()) ? Number(p.capacity) : safeCell_(String(p.capacity).trim())),
      fmtDateVal_(p.periodStart), fmtDateVal_(p.periodEnd), safeCell_(p.schedule || ''),
      fmtDateVal_(p.recruitStart), fmtDateVal_(p.recruitEnd),
      safeCell_(team), safeCell_(p.managerName || u.name), safeCell_(p.contactPhone || ''),
      safeCell_(p.contactExt || ''), safeCell_(p.location || ''), safeCell_(p.fee || ''),
      safeCell_(p.imageKey || ''), p.featured ? 'Y' : '',
      p.sortOrder === '' || p.sortOrder == null ? '' : Number(p.sortOrder),
      '', now, u.email, now, u.email
    ];
    sh.appendRow(row);
    bumpDataVersion_(ss);
    logAudit_(u.email, 'CREATE', newId, p.name);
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
  if (!targetRow) throw new Error('수정할 프로그램을 찾을 수 없습니다.');
  assertTeamScope_(u, String(targetRow.team || '').trim());

  // 낙관적 잠금 확인
  if (expectedUpdatedAt && String(targetRow.updatedAt || '') !== String(expectedUpdatedAt)) {
    throw new Error('CONFLICT: 다른 직원이 먼저 수정했습니다. 새로 불러온 뒤 다시 저장해 주세요.');
  }

  var updated = [
    targetRow.id, status, safeCell_(p.lifecycle), safeCell_(p.name), safeCell_(p.nameShort || ''),
    safeCell_(p.summary || ''), safeCell_(p.content || ''), safeCell_(p.easyText || ''),
    safeCell_(p.target || ''), safeCell_(p.targetTags || ''),
    p.ageMin === '' || p.ageMin == null ? '' : Number(p.ageMin),
    p.ageMax === '' || p.ageMax == null ? '' : Number(p.ageMax),
    p.capacity === '' || p.capacity == null ? 0 : Number(p.capacity),
    fmtDateVal_(p.periodStart), fmtDateVal_(p.periodEnd), safeCell_(p.schedule || ''),
    fmtDateVal_(p.recruitStart), fmtDateVal_(p.recruitEnd),
    safeCell_(team), safeCell_(p.managerName || ''), safeCell_(p.contactPhone || ''),
    safeCell_(p.contactExt || ''), safeCell_(p.location || ''), safeCell_(p.fee || ''),
    safeCell_(p.imageKey || ''), p.featured ? 'Y' : '',
    p.sortOrder === '' || p.sortOrder == null ? '' : Number(p.sortOrder),
    targetRow.holdReason || '', targetRow.createdAt || now, targetRow.createdBy || u.email, now, u.email
  ];
  sh.getRange(targetRow._row, 1, 1, PROG_COLS_.length).setValues([updated]);
  bumpDataVersion_(ss);
  logAudit_(u.email, 'UPDATE', targetRow.id, p.name);
  return { id: targetRow.id, updatedAt: now };
}

function setProgramStatus(id, newStatus, reason) {
  var u = requireRole_('TEAM_ADMIN');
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
      assertTeamScope_(u, String(rows[i].team || '').trim());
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

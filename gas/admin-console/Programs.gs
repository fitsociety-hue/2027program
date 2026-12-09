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
    // 정적 카탈로그(P27-XXXX) 항목을 최초 수정하는 경우 해당 ID 그대로 시트에 자동 생성(Upsert)
    var seedId = String(p.id).trim();
    var seedRow = [
      seedId, status === 'DRAFT' ? 'PUBLISHED' : status, safeCell_(lifecycleNorm), safeCell_(p.name), safeCell_(p.nameShort || ''),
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
    sh.appendRow(seedRow);
    bumpDataVersion_(ss);
    logAudit_(u.email, 'UPSERT_CREATE', seedId, p.name + ' (' + recruitMode + ')');
    return { id: seedId, updatedAt: now };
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

/** 모집 상태 즉시 변경: 모집예정(UPCOMING) / 모집중(OPEN) / 상시모집(ALWAYS) / 모집완료(CLOSED) — 시트에 미존재 시 자동 업서트 지원 */
function setRecruitMode(id, recruitMode, snapshot) {
  var u = requireRole_('STAFF');
  var mode = String(recruitMode || '').trim().toUpperCase();
  if (['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].indexOf(mode) < 0) {
    throw new Error('모집 상태는 모집예정, 모집중, 상시모집, 모집완료 중 하나여야 합니다.');
  }
  var ss = getSS_();
  var sh = ss.getSheetByName('Programs');
  ensureRecruitModeCol_(sh);
  var rows = readSheetObjects_(ss, 'Programs');
  var labels = { UPCOMING: '모집예정', OPEN: '모집중', ALWAYS: '상시모집', CLOSED: '모집완료' };
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id || '').trim() === id) {
      if (!canManageProgram_(u, rows[i])) throw new Error('FORBIDDEN: 담당 권한이 없는 프로그램입니다.');
      var now = nowISO_();
      sh.getRange(rows[i]._row, 33).setValue(mode);
      sh.getRange(rows[i]._row, 31).setValue(now);
      sh.getRange(rows[i]._row, 32).setValue(u.email);
      bumpDataVersion_(ss);
      logAudit_(u.email, 'RECRUIT_MODE', id, rows[i].name + ' -> ' + labels[mode]);
      return { ok: true, recruitMode: mode, updatedAt: now };
    }
  }
  if (snapshot && typeof snapshot === 'object' && String(snapshot.name || '').trim()) {
    var saved = saveProgram({
      id: id,
      status: 'PUBLISHED',
      lifecycle: Array.isArray(snapshot.lifecycle) ? snapshot.lifecycle.join('|') : (snapshot.lifecycleRaw || snapshot.lifecycle || 'ALL_AGE'),
      name: snapshot.name,
      nameShort: snapshot.nameShort || '',
      summary: snapshot.summary || '',
      content: snapshot.content || '',
      easyText: snapshot.easyText || '',
      target: snapshot.target || '',
      targetTags: Array.isArray(snapshot.targetTags) ? snapshot.targetTags.join('|') : '',
      ageMin: snapshot.ageMin,
      ageMax: snapshot.ageMax,
      capacity: snapshot.capacity,
      periodStart: snapshot.periodStart || '',
      periodEnd: snapshot.periodEnd || '',
      schedule: snapshot.schedule || snapshot.periodText || '',
      team: snapshot.teamName || snapshot.team || u.team,
      managerName: snapshot.managerName || '',
      contactPhone: snapshot.contactPhone || '',
      location: snapshot.location || '',
      fee: snapshot.fee || '',
      sortOrder: snapshot.sortOrder || '',
      recruitMode: mode,
    }, '');
    return { ok: true, recruitMode: mode, updatedAt: saved.updatedAt };
  }
  throw new Error('프로그램을 찾을 수 없습니다.');
}

/** 선택한 여러 프로그램의 모집 상태 일괄 변경 (스냅샷 업서트 지원) */
function bulkSetRecruitMode(ids, recruitMode, snapshots) {
  var u = requireRole_('STAFF');
  var mode = String(recruitMode || '').trim().toUpperCase();
  if (['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].indexOf(mode) < 0) {
    throw new Error('올바른 모집 상태를 선택해 주세요.');
  }
  if (!Array.isArray(ids) || !ids.length) throw new Error('선택된 프로그램이 없습니다.');
  var idSet = {};
  ids.forEach(function (x) { idSet[String(x || '').trim()] = true; });
  var snapMap = {};
  if (Array.isArray(snapshots)) {
    snapshots.forEach(function (s) { if (s && s.id) snapMap[String(s.id).trim()] = s; });
  }

  var ss = getSS_();
  var sh = ss.getSheetByName('Programs');
  ensureRecruitModeCol_(sh);
  var rows = readSheetObjects_(ss, 'Programs');
  var foundIds = {};
  var now = nowISO_();
  var updated = 0;
  for (var i = 0; i < rows.length; i++) {
    var rid = String(rows[i].id || '').trim();
    if (!idSet[rid]) continue;
    foundIds[rid] = true;
    if (!canManageProgram_(u, rows[i])) continue;
    sh.getRange(rows[i]._row, 33).setValue(mode);
    sh.getRange(rows[i]._row, 31).setValue(now);
    sh.getRange(rows[i]._row, 32).setValue(u.email);
    updated++;
  }
  Object.keys(idSet).forEach(function ( targetId ) {
    if (!foundIds[targetId] && snapMap[targetId]) {
      try {
        setRecruitMode(targetId, mode, snapMap[targetId]);
        updated++;
      } catch (e) { /* ignore forbidden */ }
    }
  });
  if (updated > 0) {
    bumpDataVersion_(ss);
    logAudit_(u.email, 'BULK_RECRUIT_MODE', mode, updated + '건 일괄 변경');
  }
  return { ok: true, updated: updated, updatedAt: now };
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

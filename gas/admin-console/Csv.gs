/**
 * Csv.gs — CSV 일괄 업로드(검증 · 업서트 · 일괄 setValues) 및 내보내기
 */
var STATUS_LABEL_TO_CODE_ = {
  '작성중': 'DRAFT', '게시': 'PUBLISHED', '보류': 'ON_HOLD', '종결': 'CLOSED',
  'DRAFT': 'DRAFT', 'PUBLISHED': 'PUBLISHED', 'ON_HOLD': 'ON_HOLD', 'CLOSED': 'CLOSED',
};

function importPrograms(rows, mode, dryRun, fileName) {
  var u = requireRole_('TEAM_ADMIN');
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('가져올 데이터가 없습니다.');
  if (rows.length > 500) throw new Error('한 번에 최대 500행까지 가져올 수 있습니다.');

  var ss = getSS_();
  var codes = readSheetObjects_(ss, 'Codes');
  var lifeMap = {};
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

  var teamNames = {};
  readSheetObjects_(ss, 'Teams').forEach(function (t) { teamNames[t.teamName] = t.teamName; });

  var existingRows = readSheetObjects_(ss, 'Programs');
  var existingById = {};
  existingRows.forEach(function (r) { existingById[String(r.id || '').trim()] = r; });

  var results = [];
  var validItems = [];

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    var errs = [];
    var name = String(r.name || r['프로그램명'] || '').trim();
    if (!name) errs.push('프로그램명 누락');

    var rawLife = String(r.lifecycle || r['생애주기'] || '').trim();
    var mappedLife = rawLife.split(/[|·,\/]/).map(function (s) { return lifeMap[s.trim()] || ''; }).filter(Boolean);
    if (!mappedLife.length) errs.push('생애주기 값 오류: ' + rawLife);

    var rawTargetTags = String(r.targetTags || r['대상유형'] || '').trim();
    var mappedTags = rawTargetTags
      ? rawTargetTags.split(/[|·,\/]/).map(function (s) { return targetMap[s.trim()] || ''; }).filter(Boolean)
      : [];

    var rawTeam = String(r.team || r['사업팀명'] || u.team || '').trim();
    if (!rawTeam || (!teamNames[rawTeam] && u.role !== 'SUPER_ADMIN')) errs.push('등록되지 않은 사업팀: ' + rawTeam);
    if (u.role !== 'SUPER_ADMIN' && rawTeam !== u.team) errs.push('본인 소속팀(' + u.team + ')만 업로드 가능');

    var rawStatus = String(r.status || r['상태'] || 'DRAFT').trim();
    var status = STATUS_LABEL_TO_CODE_[rawStatus] || 'DRAFT';

    var item = {
      id: String(r.id || r['프로그램ID'] || '').trim(),
      status: status,
      lifecycle: mappedLife.join('|'),
      name: name,
      nameShort: String(r.nameShort || r['모바일용제목'] || '').trim(),
      summary: String(r.summary || r['한줄요약'] || '').trim(),
      content: String(r.content || r['내용'] || '').trim(),
      easyText: String(r.easyText || r['쉬운설명'] || '').trim(),
      target: String(r.target || r['대상'] || '').trim(),
      targetTags: mappedTags.join('|'),
      ageMin: r.ageMin !== undefined ? r.ageMin : (r['최소연령'] || ''),
      ageMax: r.ageMax !== undefined ? r.ageMax : (r['최대연령'] || ''),
      capacity: r.capacity !== undefined ? r.capacity : (r['정원'] || 0),
      periodStart: fmtDateVal_(r.periodStart || r['기간시작']),
      periodEnd: fmtDateVal_(r.periodEnd || r['기간종료']),
      schedule: String(r.schedule || r['운영일정'] || '').trim(),
      recruitStart: fmtDateVal_(r.recruitStart || r['모집시작']),
      recruitEnd: fmtDateVal_(r.recruitEnd || r['모집종료']),
      team: rawTeam,
      managerName: String(r.managerName || r['담당자'] || u.name).trim(),
      contactPhone: String(r.contactPhone || r['문의전화'] || '').trim(),
      contactExt: String(r.contactExt || r['내선'] || '').trim(),
      location: String(r.location || r['장소'] || '').trim(),
      fee: String(r.fee || r['이용료'] || '').trim(),
      imageKey: String(r.imageKey || r['대표이미지'] || '').trim(),
      featured: String(r.featured || r['추천'] || '').trim().toUpperCase() === 'Y' ? 'Y' : '',
      sortOrder: r.sortOrder !== undefined ? r.sortOrder : (r['정렬순서'] || ''),
    };

    if (errs.length) {
      results.push({ rowIndex: i + 1, ok: false, name: name, errors: errs });
    } else {
      results.push({ rowIndex: i + 1, ok: true, name: name, errors: [] });
      validItems.push(item);
    }
  }

  var successCount = validItems.length;
  var failCount = rows.length - successCount;

  if (!dryRun && validItems.length > 0) {
    var sh = ss.getSheetByName('Programs');
    var now = nowISO_();
    var toAppend = [];

    for (var j = 0; j < validItems.length; j++) {
      var it = validItems[j];
      var ex = it.id ? existingById[it.id] : null;
      var rawCap = String(it.capacity == null ? '' : it.capacity).trim();
      var capCell = rawCap === '' ? 0 : (/^\d+$/.test(rawCap) ? Number(rawCap) : safeCell_(rawCap));
      if (ex && mode === 'upsert') {
        var upd = [
          ex.id, it.status, safeCell_(it.lifecycle), safeCell_(it.name), safeCell_(it.nameShort),
          safeCell_(it.summary), safeCell_(it.content), safeCell_(it.easyText), safeCell_(it.target), safeCell_(it.targetTags),
          it.ageMin === '' ? '' : Number(it.ageMin), it.ageMax === '' ? '' : Number(it.ageMax), capCell,
          it.periodStart, it.periodEnd, safeCell_(it.schedule), it.recruitStart, it.recruitEnd,
          safeCell_(it.team), safeCell_(it.managerName), safeCell_(it.contactPhone), safeCell_(it.contactExt),
          safeCell_(it.location), safeCell_(it.fee), safeCell_(it.imageKey), it.featured,
          it.sortOrder === '' ? '' : Number(it.sortOrder), ex.holdReason || '',
          ex.createdAt || now, ex.createdBy || u.email, now, u.email
        ];
        sh.getRange(ex._row, 1, 1, PROG_COLS_.length).setValues([upd]);
      } else {
        var newId = nextProgramId_(ss);
        toAppend.push([
          newId, it.status, safeCell_(it.lifecycle), safeCell_(it.name), safeCell_(it.nameShort),
          safeCell_(it.summary), safeCell_(it.content), safeCell_(it.easyText), safeCell_(it.target), safeCell_(it.targetTags),
          it.ageMin === '' ? '' : Number(it.ageMin), it.ageMax === '' ? '' : Number(it.ageMax), capCell,
          it.periodStart, it.periodEnd, safeCell_(it.schedule), it.recruitStart, it.recruitEnd,
          safeCell_(it.team), safeCell_(it.managerName), safeCell_(it.contactPhone), safeCell_(it.contactExt),
          safeCell_(it.location), safeCell_(it.fee), safeCell_(it.imageKey), it.featured,
          it.sortOrder === '' ? '' : Number(it.sortOrder), '', now, u.email, now, u.email
        ]);
      }
    }

    if (toAppend.length > 0) {
      sh.getRange(sh.getLastRow() + 1, 1, toAppend.length, PROG_COLS_.length).setValues(toAppend);
    }
    bumpDataVersion_(ss);
    var impSh = ss.getSheetByName('ImportLog');
    if (impSh) {
      impSh.appendRow([now, u.email, safeCell_(fileName || 'upload.csv'), rows.length, successCount, failCount, mode]);
    }
    logAudit_(u.email, 'IMPORT', '', '성공 ' + successCount + '건 / 실패 ' + failCount + '건');
  }

  return { dryRun: !!dryRun, total: rows.length, success: successCount, fail: failCount, results: results };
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

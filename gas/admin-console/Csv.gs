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

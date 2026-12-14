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

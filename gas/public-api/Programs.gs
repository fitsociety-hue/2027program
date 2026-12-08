/**
 * Programs.gs — 공개 메타 및 프로그램 목록/단건 조회 (개인정보·내부필드 완전 제외)
 */
var DEFAULT_AGE_GROUPS_ = [
  { code: '0-6',   label: '미취학(0~6세)',   min: 0,  max: 6 },
  { code: '7-12',  label: '초등(7~12세)',    min: 7,  max: 12 },
  { code: '13-18', label: '중고등(13~18세)', min: 13, max: 18 },
  { code: '20s',   label: '20대',            min: 20, max: 29 },
  { code: '30s',   label: '30대',            min: 30, max: 39 },
  { code: '40s',   label: '40대',            min: 40, max: 49 },
  { code: '50s',   label: '50대',            min: 50, max: 59 },
  { code: '60p',   label: '60대 이상',       min: 60, max: 120 },
];

function getMeta_() {
  var ss = getSS_();
  var settings = getSettingsMap_(ss);
  var ver = Number(settings.DATA_VERSION || 1);
  var cacheKey = 'meta:v' + ver;
  var cached = cacheGetBig_(cacheKey);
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

  // 공개용 팀 정보만 반환 (chatWebhookUrl 절대 제외!)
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
    ageGroups: DEFAULT_AGE_GROUPS_,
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

  cachePutBig_(cacheKey, out, 21600);
  return out;
}

function computeDisplayState_(status, recruitStart, recruitEnd, today, recruitMode) {
  if (status === 'ON_HOLD') {
    return { displayStatus: 'ON_HOLD', dday: null, canApply: false, applyBlockedReason: '잠시 접수를 중단했어요' };
  }
  if (status === 'CLOSED') {
    return { displayStatus: 'CLOSED', dday: null, canApply: false, applyBlockedReason: '종결된 프로그램이에요' };
  }
  // 관리 콘솔에서 지정한 모집 상태(모집예정 / 모집중 / 상시모집 / 모집완료) 우선 반영
  var mode = String(recruitMode || '').trim().toUpperCase();
  if (mode === 'UPCOMING') {
    return { displayStatus: 'UPCOMING', dday: null, canApply: false, applyBlockedReason: '모집 예정이에요' };
  }
  if (mode === 'OPEN') {
    return { displayStatus: 'OPEN', dday: null, canApply: true, applyBlockedReason: '' };
  }
  if (mode === 'CLOSED') {
    return { displayStatus: 'CLOSED', dday: null, canApply: false, applyBlockedReason: '모집이 완료되었어요' };
  }
  if (mode === 'ALWAYS') {
    return { displayStatus: 'ALWAYS', dday: null, canApply: true, applyBlockedReason: '' };
  }
  if (recruitStart && today < recruitStart) {
    var untilStart = daysBetween_(today, recruitStart);
    var p = recruitStart.split('-').map(Number);
    return {
      displayStatus: 'UPCOMING',
      dday: untilStart,
      canApply: false,
      applyBlockedReason: p[1] + '월 ' + p[2] + '일부터 신청할 수 있어요',
    };
  }
  if (recruitEnd && today > recruitEnd) {
    return { displayStatus: 'CLOSED', dday: null, canApply: false, applyBlockedReason: '모집이 마감되었어요' };
  }
  if (recruitEnd) {
    var left = daysBetween_(today, recruitEnd);
    return {
      displayStatus: left <= 7 ? 'CLOSING_SOON' : 'OPEN',
      dday: left,
      canApply: true,
      applyBlockedReason: '',
    };
  }
  // 별도 모집기간·모집상태 미지정 시 기본값: 모집예정 (신청 비활성, 담당자가 모집중으로 변경 시 활성)
  return { displayStatus: 'UPCOMING', dday: null, canApply: false, applyBlockedReason: '모집 예정이에요' };
}

function buildPublicPrograms_(ss, settings) {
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
    var state = computeDisplayState_(st, recruitStart, recruitEnd, today, p.recruitMode);

    var rawTeam = String(p.team || '').trim();
    var teamId = teamById[rawTeam] ? rawTeam : (teamByName[rawTeam] || rawTeam);
    var teamName = teamById[rawTeam] || rawTeam;

    var lifeNameToCode = {
      'INFANT_CHILD': 'INFANT_CHILD', '영유아·아동': 'INFANT_CHILD', '영유아아동': 'INFANT_CHILD', '영유아': 'INFANT_CHILD', '아동': 'INFANT_CHILD',
      'YOUTH_ADULT': 'YOUTH_ADULT', '청·장년': 'YOUTH_ADULT', '청장년': 'YOUTH_ADULT', '청소년': 'YOUTH_ADULT', '청년': 'YOUTH_ADULT', '장년': 'YOUTH_ADULT', '성인': 'YOUTH_ADULT',
      'MIDDLE_SENIOR': 'MIDDLE_SENIOR', '중·고령': 'MIDDLE_SENIOR', '중고령': 'MIDDLE_SENIOR', '중장년': 'MIDDLE_SENIOR', '어르신': 'MIDDLE_SENIOR', '고령': 'MIDDLE_SENIOR', '노인': 'MIDDLE_SENIOR',
      'ALL_AGE': 'ALL_AGE', '전연령': 'ALL_AGE', '전생애': 'ALL_AGE', '가족': 'ALL_AGE', '가족·전생애': 'ALL_AGE', '전체': 'ALL_AGE',
      'COMMUNITY': 'COMMUNITY', '지역사회': 'COMMUNITY', '지역주민': 'COMMUNITY'
    };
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
      displayStatus: state.displayStatus,
      dday: state.dday,
      canApply: state.canApply,
      applyBlockedReason: state.applyBlockedReason,
    });
  }
  return list;
}

function getPrograms_(clientVersion) {
  var ss = getSS_();
  var settings = getSettingsMap_(ss);
  var version = Number(settings.DATA_VERSION || 1);
  var today = todayKST_();
  var cacheKey = 'programs:v' + version + ':' + today;

  if (clientVersion && clientVersion === version) {
    // 날짜가 바뀌었을 수 있으므로 서버 캐시 키는 today 포함, 클라이언트 버전만 같으면 notModified 반환
    return { notModified: true, version: version };
  }

  var cached = cacheGetBig_(cacheKey);
  if (cached) return cached;

  var payload = {
    version: version,
    updatedAt: nowISO_(),
    programs: buildPublicPrograms_(ss, settings),
  };
  cachePutBig_(cacheKey, payload, 21600);
  return payload;
}

function getProgram_(id) {
  var cleanId = String(id || '').trim();
  if (!cleanId) throw apiError_('NOT_FOUND', '프로그램을 찾을 수 없습니다.');
  var res = getPrograms_(0);
  var list = res.programs || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === cleanId) return list[i];
  }
  throw apiError_('NOT_FOUND', '프로그램을 찾을 수 없습니다.');
}

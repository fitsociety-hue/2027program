// 강동어울림 공개 API v3.0 (단일 파일 통합본) — Code.gs 하나에 전체 붙여넣기
// ===== Util.gs =====
/**
 * Util.gs — 시트 접근 · 캐시(90KB 분할) · 날짜(KST) · 수식 주입 방지 · 해시
 */
function getSS_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  throw apiError_('SERVER', '서버 설정(SPREADSHEET_ID)이 완료되지 않았습니다.');
}

function apiError_(code, publicMessage) {
  var err = new Error(publicMessage || code);
  err.code = code;
  err.publicMessage = publicMessage || '요청을 처리하지 못했습니다.';
  return err;
}

function todayKST_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

function nowISO_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', "yyyy-MM-dd'T'HH:mm:ss'+09:00'");
}

function fmtDateVal_(v) {
  if (!v) return '';
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  }
  var s = String(v).trim();
  var m = /^(\d{4})[.\-\/](\d{1,2})[.\-\/](\d{1,2})/.exec(s);
  if (!m) return '';
  var mo = ('0' + m[2]).slice(-2);
  var d = ('0' + m[3]).slice(-2);
  return m[1] + '-' + mo + '-' + d;
}

function daysBetween_(a, b) {
  if (!a || !b) return NaN;
  var pa = a.split('-').map(Number);
  var pb = b.split('-').map(Number);
  if (pa.length !== 3 || pb.length !== 3) return NaN;
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}

/** 스프레드시트 수식 주입 방지 */
function safeCell_(val) {
  var s = String(val == null ? '' : val);
  if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
  return s;
}

function sha256Hex_(str) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(str || ''), Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    return ('0' + ((b + 256) % 256).toString(16)).slice(-2);
  }).join('');
}

function readSheetObjects_(ss, sheetName) {
  var sh = ss.getSheetByName(sheetName);
  if (!sh) return [];
  var vals = sh.getDataRange().getValues();
  if (vals.length < 2) return [];
  var headers = vals[0].map(function (h) { return String(h || '').trim(); });
  var out = [];
  for (var i = 1; i < vals.length; i++) {
    var row = vals[i];
    var empty = true;
    var obj = {};
    for (var j = 0; j < headers.length; j++) {
      if (!headers[j]) continue;
      var v = row[j];
      if (v !== '' && v !== null && v !== undefined) empty = false;
      obj[headers[j]] = v;
    }
    if (!empty) out.push(obj);
  }
  return out;
}

function getSettingsMap_(ss) {
  var rows = readSheetObjects_(ss, 'Settings');
  var map = {};
  for (var i = 0; i < rows.length; i++) {
    var k = String(rows[i].key || '').trim();
    if (k) map[k] = rows[i].value == null ? '' : String(rows[i].value).trim();
  }
  return map;
}

/** CacheService 90KB 단위 분할 저장 (TTL 6시간 = 21600초) */
function cachePutBig_(key, obj, ttlSec) {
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
}

function cacheGetBig_(key) {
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
  try {
    return JSON.parse(buf);
  } catch (e) {
    return null;
  }
}

function logAuditPublic_(actor, action, targetId, summary) {
  try {
    var ss = getSS_();
    var sh = ss.getSheetByName('AuditLog');
    if (sh) {
      sh.appendRow([nowISO_(), safeCell_(actor), safeCell_(action), safeCell_(targetId), safeCell_(summary)]);
    }
  } catch (e) {
    // 로그 실패가 본 요청을 막지 않음
  }
}


// ===== Notify.gs =====
/**
 * Notify.gs — Google Chat 웹훅 알림 (개인정보 마스킹, 민감정보 미전송, 3회 지수 백오프)
 */
function notifyNewApplication_(app, team, settings) {
  var webhookUrl = String(team.chatWebhookUrl || '').trim();
  if (!webhookUrl || String(team.notifyNew || 'Y').toUpperCase() === 'N') return;

  var sep = webhookUrl.indexOf('?') >= 0 ? '&' : '?';
  var url = webhookUrl + sep + 'messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD';
  var consoleUrl = PropertiesService.getScriptProperties().getProperty('ADMIN_CONSOLE_URL') || '';
  var regMap = { Y: '등록', N: '미등록', U: '잘 모름' };

  var widgets = [
    { decoratedText: { topLabel: '접수번호', text: app.appId } },
    { decoratedText: { topLabel: '신청자', text: maskName_(app.name) + ' · ' + maskPhone_(app.phone) } },
    { decoratedText: { topLabel: '복지관 등록', text: regMap[app.registered] || '-' } },
  ];
  if (consoleUrl) {
    widgets.push({
      buttonList: {
        buttons: [{
          text: '관리 화면에서 확인',
          onClick: { openLink: { url: consoleUrl + '?page=app&id=' + encodeURIComponent(app.appId) } },
        }],
      },
    });
  }

  var payload = {
    thread: { threadKey: app.appId },
    cardsV2: [{
      cardId: 'app-' + app.appId,
      card: {
        header: { title: '🔔 새 프로그램 신청', subtitle: app.programName },
        sections: [{ widgets: widgets }],
      },
    }],
  };

  var ok = postWithRetry_(url, payload);
  if (!ok && settings && settings.GLOBAL_WEBHOOK) {
    postWithRetry_(settings.GLOBAL_WEBHOOK, {
      text: '⚠️ 팀 알림 전송 실패 (접수번호: ' + app.appId + ', 팀: ' + (team.teamName || '') + ')',
    });
  }
}

function logServerError_(err) {
  try {
    var ss = getSS_();
    var settings = getSettingsMap_(ss);
    var msg = String(err && err.message || err || 'Unknown error').slice(0, 300);
    logAuditPublic_('system', 'SERVER_ERROR', 'public-api', msg);
    if (settings.GLOBAL_WEBHOOK) {
      postWithRetry_(settings.GLOBAL_WEBHOOK, {
        text: '🚨 [공개 API 오류] ' + msg,
      });
    }
  } catch (e) { /* ignore */ }
}

function postWithRetry_(url, payload) {
  var opt = {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  };
  var wait = 1000;
  for (var i = 0; i < 3; i++) {
    try {
      var res = UrlFetchApp.fetch(url, opt);
      if (res.getResponseCode() < 300) return true;
    } catch (e) { /* retry */ }
    if (i < 2) Utilities.sleep(wait);
    wait *= 3;
  }
  logAuditPublic_('system', 'NOTIFY_FAIL', '', String(url).replace(/token=.*/, 'token=***'));
  return false;
}

function maskName_(n) {
  var s = String(n || '');
  if (s.length <= 1) return s;
  if (s.length === 2) return s.charAt(0) + '*';
  return s.charAt(0) + Array(s.length - 1).join('*') + s.charAt(s.length - 1);
}

function maskPhone_(p) {
  var d = String(p || '').replace(/\D/g, '');
  if (/^02\d{7,8}$/.test(d)) return '02-****-' + d.slice(-4);
  if (d.length >= 10) return d.slice(0, 3) + '-****-' + d.slice(-4);
  return '****';
}


// ===== Programs.gs =====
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


// ===== Apply.gs =====
/**
 * Apply.gs — 프로그램 참여 희망 신청 접수 (검증 · 레이트리밋 · LockService · 챗 알림)
 */
function submitApplication_(body) {
  // 1. 스팸 방지: 허니팟 & 최소 입력 시간(3초)
  if (body.hp && String(body.hp).trim() !== '') {
    throw apiError_('VALIDATION', '정상적인 신청 요청이 아닙니다.');
  }
  if (body.elapsedMs !== undefined) {
    if (Number(body.elapsedMs) < 1200) {
      throw apiError_('VALIDATION', '잠시 후 다시 신청해 주세요.');
    }
  } else {
    var t0 = Number(body.t0 || 0);
    if (t0 && t0 <= Date.now() && (Date.now() - t0) < 1500) {
      throw apiError_('VALIDATION', '잠시 후 다시 신청해 주세요.');
    }
  }

  var p = body.payload || {};
  var programId = String(p.programId || '').trim();
  var name = String(p.name || '').trim();
  var phone = String(p.phone || '').replace(/\D/g, '');
  var birthDate = fmtDateVal_(p.birthDate);
  var hasDisability = String(p.hasDisability || '').trim().toUpperCase();
  var disabilityType = String(p.disabilityType || '').trim();
  var registered = String(p.registered || '').trim().toUpperCase();
  var applicantType = String(p.applicantType || 'SELF').trim().toUpperCase();
  var inquiry = String(p.inquiry || '').trim().slice(0, 500);
  var guardianName = String(p.guardianName || '').trim();
  var guardianPhone = String(p.guardianPhone || '').replace(/\D/g, '');
  var guardianRelation = String(p.guardianRelation || '').trim();
  var consentPrivacy = String(p.consentPrivacy || '').trim().toUpperCase();
  var consentSensitive = String(p.consentSensitive || '').trim().toUpperCase();

  // 2. 서버 검증
  if (!programId) throw apiError_('VALIDATION', '프로그램을 선택해 주세요.');
  if (name.length < 2 || name.length > 20) throw apiError_('VALIDATION', '이름은 2~20자로 입력해 주세요.');
  if (!/^(01[016789]|02|0[3-6][1-5]|070)\d{7,8}$/.test(phone)) {
    throw apiError_('VALIDATION', '전화번호를 정확히 입력해 주세요.');
  }
  if (!birthDate) throw apiError_('VALIDATION', '생년월일을 정확히 입력해 주세요.');
  if (['Y', 'N', 'U'].indexOf(hasDisability) === -1) throw apiError_('VALIDATION', '장애 유무를 선택해 주세요.');
  if (hasDisability === 'Y' && !disabilityType) throw apiError_('VALIDATION', '장애 유형을 선택해 주세요.');
  if (['Y', 'N', 'U'].indexOf(registered) === -1) throw apiError_('VALIDATION', '복지관 등록 여부를 선택해 주세요.');
  if (['SELF', 'FAMILY', 'ORG'].indexOf(applicantType) === -1) applicantType = 'SELF';
  if (consentPrivacy !== 'Y') throw apiError_('VALIDATION', '개인정보 수집·이용 동의가 필요합니다.');
  if (hasDisability === 'Y' && consentSensitive !== 'Y') {
    throw apiError_('VALIDATION', '장애 정보 입력 시 민감정보 처리 동의가 필요합니다.');
  }

  // 만 14세 미만 법정대리인 확인
  var today = todayKST_();
  var bp = birthDate.split('-').map(Number);
  var tp = today.split('-').map(Number);
  var age = tp[0] - bp[0] - (tp[1] < bp[1] || (tp[1] === bp[1] && tp[2] < bp[2]) ? 1 : 0);
  if (age < 14) {
    if (guardianName.length < 2 || !/^(01[016789]|02|0[3-6][1-5]|070)\d{7,8}$/.test(guardianPhone) || !guardianRelation) {
      throw apiError_('VALIDATION', '만 14세 미만 참여자는 보호자 정보를 모두 입력해 주세요.');
    }
  } else {
    guardianName = '';
    guardianPhone = '';
    guardianRelation = '';
  }

  // 3. 프로그램 상태 및 전체 접수 여부 재확인
  var ss = getSS_();
  var settings = getSettingsMap_(ss);
  if (String(settings.APPLY_OPEN || 'Y').toUpperCase() === 'N') {
    throw apiError_('CLOSED', '현재 온라인 신청을 잠시 중단하고 있어요. 전화로 문의해 주세요.');
  }
  var prog = getProgram_(programId);
  if (!prog.canApply) {
    throw apiError_('CLOSED', prog.applyBlockedReason || '현재 신청할 수 없는 프로그램이에요.');
  }

  // 4. 레이트리밋 (같은 번호+프로그램 10분 중복 차단, 하루 10건 제한)
  var cache = CacheService.getScriptCache();
  var phoneHash = sha256Hex_(phone);
  var dupKey = 'rl:' + phoneHash + ':' + programId;
  if (cache.get(dupKey)) {
    throw apiError_('DUPLICATE', '이미 접수되었어요. 담당자가 곧 연락드릴게요.');
  }
  var dayKey = 'rl:' + phoneHash + ':' + today;
  var dayCnt = Number(cache.get(dayKey) || 0);
  if (dayCnt >= 10) {
    throw apiError_('RATE_LIMIT', '하루 신청 가능 횟수를 초과했어요. 전화로 문의해 주세요.');
  }

  // 5. LockService로 접수번호 생성 및 시트 기록
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw apiError_('SERVER', '접수가 몰리고 있어요. 잠시 후 다시 시도해 주세요.');
  }

  var appId = '';
  var nowIso = nowISO_();
  var retentionDays = Number(settings.RETENTION_DAYS || 365);
  var purgeDate = Utilities.formatDate(new Date(Date.now() + retentionDays * 86400000), 'Asia/Seoul', 'yyyy-MM-dd');

  try {
    var sh = ss.getSheetByName('Applications');
    if (!sh) throw apiError_('SERVER', '신청 저장소를 찾을 수 없습니다.');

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

    // 담당자 자동 매칭: 프로그램의 사업팀명 + 문의(직통전화번호) ↔ Staff 시트(team + ext)
    var matchedAssignee = matchStaffForProgram_(ss, prog.teamName || prog.team, prog.contactPhone || '');

    // 6. 수식 주입 방지 적용 후 행 추가
    sh.appendRow([
      safeCell_(appId),
      nowIso,
      safeCell_(prog.id),
      safeCell_(prog.name),
      safeCell_(prog.teamName || prog.team),
      safeCell_(applicantType),
      safeCell_(name),
      safeCell_(phone),
      safeCell_(birthDate),
      safeCell_(hasDisability),
      safeCell_(hasDisability === 'Y' ? disabilityType : ''),
      safeCell_(registered),
      safeCell_(inquiry),
      safeCell_(guardianName),
      safeCell_(guardianPhone),
      safeCell_(guardianRelation),
      consentPrivacy,
      hasDisability === 'Y' ? consentSensitive : '',
      nowIso,
      'NEW',
      safeCell_(matchedAssignee),
      '',
      '',
      nowIso,
      'public-web',
      purgeDate,
    ]);
  } finally {
    lock.releaseLock();
  }

  // 레이트리밋 기록
  cache.put(dupKey, '1', 600);
  cache.put(dayKey, String(dayCnt + 1), 86400);

  // 7. 팀 Google Chat 알림 (실패해도 접수는 성공 처리)
  var teamObj = findTeamForNotify_(ss, prog.team, prog.teamName);
  try {
    if (teamObj) {
      notifyNewApplication_({
        appId: appId,
        programName: prog.name,
        name: name,
        phone: phone,
        registered: registered,
      }, teamObj, settings);
    }
  } catch (notifyErr) {
    logAuditPublic_('system', 'NOTIFY_FAIL', appId, String(notifyErr && notifyErr.message || notifyErr));
  }

  return {
    appId: appId,
    teamName: prog.teamName || '강동어울림복지관',
    teamPhone: prog.contactPhone || (teamObj && teamObj.phone) || settings.ORG_PHONE || '02-478-0741',
  };
}

function findTeamForNotify_(ss, teamId, teamName) {
  var rows = readSheetObjects_(ss, 'Teams');
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.teamId || '').trim() === teamId || String(r.teamName || '').trim() === teamName) {
      return r;
    }
  }
  return null;
}

/** 프로그램의 사업팀명 + 직통전화번호(문의)로 Staff 시트에서 담당 직원 이메일 자동 매칭 */
function matchStaffForProgram_(ss, teamName, contactPhone) {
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

    if (teamMatch && phoneMatch) {
      exactBoth = String(s.email || '').trim();
      break;
    }
    if (phoneMatch && !phoneOnly) {
      phoneOnly = String(s.email || '').trim();
    }
  }
  return exactBoth || phoneOnly || '';
}


// ===== Code.gs =====
/**
 * Code.gs — 공개 API 진입점 (GAS 웹앱 A · 액세스: 모든 사용자)
 * 스크립트 속성 필요: SPREADSHEET_ID, ADMIN_CONSOLE_URL
 */
function doGet(e) {
  return handle_(function () {
    var p = (e && e.parameter) || {};
    var a = String(p.action || '').trim();
    if (a === 'meta')     return getMeta_();
    if (a === 'programs') return getPrograms_(Number(p.v || 0));
    if (a === 'program')  return getProgram_(p.id);
    if (a === 'ping')     return { time: new Date().toISOString() };
    throw apiError_('NOT_FOUND', '알 수 없는 요청입니다.');
  });
}

function doPost(e) {
  return handle_(function () {
    var raw = (e && e.postData && e.postData.contents) || '{}';
    var body;
    try {
      body = JSON.parse(raw);
    } catch (err) {
      throw apiError_('VALIDATION', '요청 형식이 올바르지 않습니다.');
    }
    if (body && body.action === 'apply') {
      return submitApplication_(body);
    }
    throw apiError_('NOT_FOUND', '알 수 없는 요청입니다.');
  });
}

function handle_(fn) {
  var out;
  try {
    out = { ok: true, data: fn() };
  } catch (err) {
    var code = (err && err.code) || 'SERVER';
    if (code === 'SERVER') {
      logServerError_(err);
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

/** 30분 주기 예열용 트리거 대상 (선택) */
function warmUp() {
  getPrograms_(0);
  getMeta_();
}

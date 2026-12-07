// ==================== Code.gs ====================
/**
 * Code.gs — 관리 콘솔 진입점 · 시트 자동 설치 · 트리거 · 시트 메뉴 · 대시보드
 */
function doGet(e) {
  var tpl = HtmlService.createTemplateFromFile('index');
  tpl.initialPage = (e && e.parameter && e.parameter.page) || 'dashboard';
  tpl.initialId = (e && e.parameter && e.parameter.id) || '';
  return tpl.evaluate()
    .setTitle('어울림 프로그램 관리 · 강동어울림복지관 2027')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/** 부트스트랩: 내 정보 · 팀 · 코드 · 기본 설정 (웹훅 제외) */
function getBootstrap() {
  var u = currentUser_();
  var ss = getSS_();

  // lastLoginAt 갱신
  if (ROLE_RANK_[u.role] >= 1) {
    var sh = ss.getSheetByName('Staff');
    var rows = readSheetObjects_(ss, 'Staff');
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].email || '').toLowerCase().trim() === u.email) {
        sh.getRange(rows[i]._row, 10).setValue(nowISO_());
        break;
      }
    }
  }

  var teams = readSheetObjects_(ss, 'Teams').map(function (t) {
    return {
      teamId: String(t.teamId || ''),
      teamName: String(t.teamName || ''),
      shortName: String(t.shortName || ''),
      phone: String(t.phone || ''),
      active: String(t.active || 'Y'),
    };
  });
  var codes = readSheetObjects_(ss, 'Codes').map(function (c) {
    return {
      group: String(c.group || ''),
      code: String(c.code || ''),
      label: String(c.label || ''),
      shortLabel: String(c.shortLabel || ''),
      icon: String(c.icon || ''),
      extra: String(c.extra || ''),
    };
  });
  var settings = getSettingsMap_(ss);

  return {
    user: u,
    teams: teams,
    codes: codes,
    sheetUrl: ss.getUrl(),
    publicSiteUrl: PropertiesService.getScriptProperties().getProperty('PUBLIC_SITE_URL') || '',
    orgPhone: settings.ORG_PHONE || '02-478-0741',
  };
}

/** 대시보드 통계 */
function getDashboard() {
  var u = requireRole_('STAFF');
  var ss = getSS_();
  var apps = readSheetObjects_(ss, 'Applications');
  var progs = readSheetObjects_(ss, 'Programs');
  var today = todayKST_();
  var weekAgo = Utilities.formatDate(new Date(Date.now() - 7 * 86400000), 'Asia/Seoul', 'yyyy-MM-dd');

  var todayNew = 0, pending = 0, weekContacted = 0;
  var totalHours = 0, contactedCnt = 0;
  var byTeam = {};

  for (var i = 0; i < apps.length; i++) {
    var a = apps[i];
    if (u.role !== 'SUPER_ADMIN' && String(a.team || '').trim() !== u.team) continue;
    var createdDay = String(a.createdAt || '').slice(0, 10);
    var st = String(a.status || 'NEW');
    if (createdDay === today) todayNew++;
    if (st === 'NEW' || st === 'CHECKING') pending++;
    if (a.contactedAt && String(a.contactedAt).slice(0, 10) >= weekAgo) weekContacted++;
    if (a.contactedAt && a.createdAt) {
      var diff = (new Date(a.contactedAt).getTime() - new Date(a.createdAt).getTime()) / 3600000;
      if (isFinite(diff) && diff >= 0) {
        totalHours += diff;
        contactedCnt++;
      }
    }
    var tn = String(a.team || '미분류');
    byTeam[tn] = (byTeam[tn] || 0) + 1;
  }

  var progCount = progs.filter(function (p) {
    if (String(p.status || '') === 'DELETED') return false;
    return u.role === 'SUPER_ADMIN' || String(p.team || '').trim() === u.team;
  }).length;

  return {
    todayNew: todayNew,
    pending: pending,
    weekContacted: weekContacted,
    avgContactDays: contactedCnt ? Math.round((totalHours / contactedCnt / 24) * 10) / 10 : 0,
    progCount: progCount,
    byTeam: byTeam,
  };
}

/** 스프레드시트 초기 설치 (시트·헤더·기본 코드·팀·설정 자동 생성) — 최초 1회 실행 */
function setupSheets() {
  var ss = getSS_();
  var specs = {
    Programs: [
      'id','status','lifecycle','name','nameShort','summary','content','easyText','target','targetTags',
      'ageMin','ageMax','capacity','periodStart','periodEnd','schedule','recruitStart','recruitEnd',
      'team','managerName','contactPhone','contactExt','location','fee','imageKey','featured','sortOrder',
      'holdReason','createdAt','createdBy','updatedAt','updatedBy'
    ],
    Applications: [
      'appId','createdAt','programId','programName','team','applicantType','name','phone','birthDate',
      'hasDisability','disabilityType','registered','inquiry','guardianName','guardianPhone','guardianRelation',
      'consentPrivacy','consentSensitive','consentAt','status','assignee','staffMemo','contactedAt',
      'updatedAt','updatedBy','purgeAt'
    ],
    Staff: ['email','name','team','position','ext','role','createdAt','approvedAt','approvedBy','lastLoginAt'],
    Teams: ['teamId','teamName','shortName','color','icon','phone','chatWebhookUrl','notifyNew','notifyStatus','active','order'],
    Codes: ['group','code','label','shortLabel','icon','extra','order'],
    Settings: ['key','value'],
    AuditLog: ['timestamp','actor','action','targetId','summary'],
    ImportLog: ['timestamp','actor','fileName','totalRows','successRows','failRows','summary'],
  };

  Object.keys(specs).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, specs[name].length).setValues([specs[name]]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, specs[name].length).setBackground('#DCE8F8').setFontWeight('bold');
    }
  });

  // 기본 Teams 시드
  var teamSh = ss.getSheetByName('Teams');
  if (teamSh.getLastRow() < 2) {
    teamSh.getRange(2, 1, 5, 11).setValues([
      ['T01','전략기획팀','전략기획','#2F62B8','planning','070-4215-1664','','Y','Y','Y',1],
      ['T02','성장지원팀','성장지원','#3C76C8','child','070-4215-2200','','Y','Y','Y',2],
      ['T03','성인지원팀','성인지원','#2869A8','adult','02-478-0741','','Y','Y','Y',3],
      ['T04','직업재활팀','직업재활','#38689E','work','02-478-0741','','Y','Y','Y',4],
      ['T05','지역연계팀','지역연계','#4574B5','community','02-478-0741','','Y','Y','Y',5],
    ]);
  }

  // 기본 Codes 시드
  var codeSh = ss.getSheetByName('Codes');
  if (codeSh.getLastRow() < 2) {
    var seedCodes = [
      ['LIFECYCLE','INFANT','영유아','영유아','infant','0~6세',1],
      ['LIFECYCLE','CHILD','아동','아동','child','7~12세',2],
      ['LIFECYCLE','YOUTH','청소년','청소년','youth','13~18세',3],
      ['LIFECYCLE','YOUNG_ADULT','청년','청년','young_adult','19~34세',4],
      ['LIFECYCLE','MIDDLE','중장년','중장년','middle','35~64세',5],
      ['LIFECYCLE','SENIOR','어르신','어르신','senior','65세~',6],
      ['LIFECYCLE','FAMILY','가족·전생애','가족','family','전 연령',7],
      ['TARGET','DD','발달장애','발달장애','dd','',1],
      ['TARGET','PD','지체·뇌병변','지체·뇌병변','pd','',2],
      ['TARGET','VI','시각장애','시각','vi','',3],
      ['TARGET','HI','청각·언어','청각·언어','hi','',4],
      ['TARGET','MH','정신장애','정신','mh','',5],
      ['TARGET','ETC','기타장애','기타장애','etc','',6],
      ['TARGET','FAMILY','가족·보호자','가족·보호자','family','',7],
      ['TARGET','RESIDENT','지역주민','지역주민','resident','',8],
      ['TARGET','ALL','누구나','누구나','all','',9],
      ['DISABILITY','지체','지체','지체','','',1],
      ['DISABILITY','뇌병변','뇌병변','뇌병변','','',2],
      ['DISABILITY','시각','시각','시각','','',3],
      ['DISABILITY','청각','청각','청각','','',4],
      ['DISABILITY','언어','언어','언어','','',5],
      ['DISABILITY','지적','지적','지적','','',6],
      ['DISABILITY','자폐성','자폐성','자폐성','','',7],
      ['DISABILITY','정신','정신','정신','','',8],
      ['DISABILITY','신장','신장','신장','','',9],
      ['DISABILITY','심장','심장','심장','','',10],
      ['DISABILITY','호흡기','호흡기','호흡기','','',11],
      ['DISABILITY','간','간','간','','',12],
      ['DISABILITY','안면','안면','안면','','',13],
      ['DISABILITY','장루·요루','장루·요루','장루·요루','','',14],
      ['DISABILITY','뇌전증','뇌전증','뇌전증','','',15],
      ['DISABILITY','잘 모름/기타','잘 모름/기타','기타','','',16],
    ];
    codeSh.getRange(2, 1, seedCodes.length, 7).setValues(seedCodes);
  }

  // 기본 Settings 시드
  var setSh = ss.getSheetByName('Settings');
  if (setSh.getLastRow() < 2) {
    setSh.getRange(2, 1, 9, 2).setValues([
      ['SITE_NOTICE', ''],
      ['APPLY_OPEN', 'Y'],
      ['GLOBAL_WEBHOOK', ''],
      ['RETENTION_DAYS', '365'],
      ['SHOW_CLOSED', 'N'],
      ['ORG_PHONE', '02-478-0741'],
      ['ORG_ADDRESS', '서울특별시 강동구 올림픽로 741'],
      ['ORG_HOURS', '평일 09:00~18:00 (주말·공휴일 휴관)'],
      ['DATA_VERSION', '1'],
    ]);
  }
}

/** 트리거 자동 설치 (최초 1회 실행) */
function setupTriggers() {
  var ss = getSS_();
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('onProgramsEdit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('purgeExpiredApplications').timeBased().everyDays(1).atHour(2).create();
  ScriptApp.newTrigger('dailyPendingSummary').timeBased().everyDays(1).atHour(9).create();
}

/** 시트 커스텀 메뉴 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🔵 어울림 관리')
    .addItem('공개 캐시 새로고침', 'menuRefreshCache_')
    .addItem('선택 행 게시(PUBLISHED)', 'menuPublishRow_')
    .addItem('선택 행 보류(ON_HOLD)', 'menuHoldRow_')
    .addToUi();
}

function menuRefreshCache_() {
  var ver = bumpDataVersion_(getSS_());
  SpreadsheetApp.getUi().alert('공개 사이트 캐시가 갱신되었습니다. (버전 ' + ver + ')');
}

function menuPublishRow_() {
  var sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== 'Programs') return;
  var row = sh.getActiveCell().getRow();
  if (row < 2) return;
  sh.getRange(row, 2).setValue('PUBLISHED');
  sh.getRange(row, 31).setValue(nowISO_());
  bumpDataVersion_(getSS_());
}

function menuHoldRow_() {
  var sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== 'Programs') return;
  var row = sh.getActiveCell().getRow();
  if (row < 2) return;
  sh.getRange(row, 2).setValue('ON_HOLD');
  sh.getRange(row, 31).setValue(nowISO_());
  bumpDataVersion_(getSS_());
}

/** 설치형 onEdit 트리거: 시트 직접 편집 시 ID/상태/수정일 자동 기록 및 캐시 무효화 */
function onProgramsEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  if (sh.getName() !== 'Programs') return;
  var row = e.range.getRow();
  if (row < 2) return;

  var ss = e.source;
  var idCell = sh.getRange(row, 1);
  if (!String(idCell.getValue() || '').trim()) {
    idCell.setValue(nextProgramId_(ss));
  }
  var stCell = sh.getRange(row, 2);
  if (!String(stCell.getValue() || '').trim()) {
    stCell.setValue('DRAFT');
  }
  var now = nowISO_();
  var editor = '';
  try { editor = Session.getActiveUser().getEmail() || 'sheet-edit'; } catch (err) { editor = 'sheet-edit'; }
  if (!sh.getRange(row, 29).getValue()) {
    sh.getRange(row, 29).setValue(now);
    sh.getRange(row, 30).setValue(editor);
  }
  sh.getRange(row, 31).setValue(now);
  sh.getRange(row, 32).setValue(editor);
  bumpDataVersion_(ss);
}

/** 매일 02:00 보유기간 경과 신청 개인정보 익명화 */
function purgeExpiredApplications() {
  var ss = getSS_();
  var sh = ss.getSheetByName('Applications');
  if (!sh || sh.getLastRow() < 2) return;
  var today = todayKST_();
  var vals = sh.getDataRange().getValues();
  var purged = 0;
  for (var i = 1; i < vals.length; i++) {
    var purgeAt = fmtDateVal_(vals[i][25]);
    var name = String(vals[i][6] || '');
    if (purgeAt && purgeAt <= today && name !== '(파기됨)') {
      // 이름(7), 전화(8), 생년월일(9), 장애명(11), 문의(13), 보호자(14~16) 익명화
      sh.getRange(i + 1, 7, 1, 10).setValues([['(파기됨)', '', '', '', '', vals[i][11], '', '', '', '']]);
      purged++;
    }
  }
  if (purged > 0) logAudit_('system', 'PURGE_PII', '', '만료 신청 ' + purged + '건 익명화 완료');
}

/** 평일 09:00 미처리 신청 요약 알림 */
function dailyPendingSummary() {
  var day = new Date().getDay();
  if (day === 0 || day === 6) return;
  var ss = getSS_();
  var apps = readSheetObjects_(ss, 'Applications');
  var teams = readSheetObjects_(ss, 'Teams');
  var counts = {};
  for (var i = 0; i < apps.length; i++) {
    if (apps[i].status === 'NEW' || apps[i].status === 'CHECKING') {
      var tn = String(apps[i].team || '').trim();
      counts[tn] = (counts[tn] || 0) + 1;
    }
  }
  for (var j = 0; j < teams.length; j++) {
    var t = teams[j];
    var cnt = counts[t.teamName] || 0;
    if (cnt > 0 && t.chatWebhookUrl) {
      postWithRetry_(t.chatWebhookUrl, {
        text: '📋 [' + t.teamName + '] 미처리 프로그램 신청이 ' + cnt + '건 있어요. 관리 콘솔에서 확인해 주세요.',
      });
    }
  }
}

// ==================== Util.gs ====================
/**
 * Util.gs — 관리 콘솔 공통 유틸리티
 */
function getSS_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  return SpreadsheetApp.getActiveSpreadsheet();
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
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

function safeCell_(val) {
  var s = String(val == null ? '' : val);
  if (/^[=+\-@\t\r]/.test(s)) return "'" + s;
  return s;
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
    var obj = { _row: i + 1 };
    for (var j = 0; j < headers.length; j++) {
      if (!headers[j]) continue;
      if (row[j] !== '' && row[j] !== null && row[j] !== undefined) empty = false;
      obj[headers[j]] = row[j];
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

function setSetting_(ss, key, value) {
  var sh = ss.getSheetByName('Settings');
  if (!sh) return;
  var vals = sh.getDataRange().getValues();
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || '').trim() === key) {
      sh.getRange(i + 1, 2).setValue(value);
      return;
    }
  }
  sh.appendRow([key, value]);
}

function bumpDataVersion_(ss) {
  var settings = getSettingsMap_(ss);
  var next = (Number(settings.DATA_VERSION || 1) || 1) + 1;
  setSetting_(ss, 'DATA_VERSION', String(next));
  return next;
}

function logAudit_(actor, action, targetId, summary) {
  try {
    var ss = getSS_();
    var sh = ss.getSheetByName('AuditLog');
    if (sh) {
      sh.appendRow([nowISO_(), safeCell_(actor), safeCell_(action), safeCell_(targetId), safeCell_(String(summary || '').slice(0, 500))]);
    }
  } catch (e) { /* ignore */ }
}

function toCsvLine_(arr) {
  return arr.map(function (v) {
    var s = String(v == null ? '' : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }).join(',');
}

// ==================== Auth.gs ====================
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

/** 미등록 직원 회원가입 (role=PENDING) */
function registerStaff(form) {
  var u = currentUser_();
  if (u.role !== 'UNREGISTERED') {
    throw new Error('이미 가입된 계정입니다.');
  }
  var name = String((form && form.name) || '').trim();
  var team = String((form && form.team) || '').trim();
  var position = String((form && form.position) || '').trim();
  var ext = String((form && form.ext) || '').trim();
  if (name.length < 2 || !team) {
    throw new Error('이름과 소속 팀을 입력해 주세요.');
  }

  var ss = getSS_();
  var sh = ss.getSheetByName('Staff');
  var now = nowISO_();
  sh.appendRow([safeCell_(u.email), safeCell_(name), safeCell_(team), safeCell_(position), safeCell_(ext), 'PENDING', now, '', '', now]);
  invalidateStaffCache_(u.email);
  logAudit_(u.email, 'STAFF_SIGNUP', u.email, name + ' / ' + team);

  try {
    notifyStaffSignup_({ email: u.email, name: name, team: team, position: position }, ss);
  } catch (e) { /* ignore */ }

  return { ok: true, role: 'PENDING' };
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

// ==================== Programs.gs ====================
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

// ==================== Csv.gs ====================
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

// ==================== Applications.gs ====================
/**
 * Applications.gs — 신청 목록(마스킹) · 상세(열람 로그 기록) · 상태 변경(챗 스레드 알림) · 내보내기
 */
function listApplications(filter) {
  var u = requireRole_('STAFF');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Applications');
  var f = filter || {};

  return rows.filter(function (a) {
    if (u.role !== 'SUPER_ADMIN' && String(a.team || '').trim() !== u.team) return false;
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
      assertTeamScope_(u, String(rows[i].team || '').trim());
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
      assertTeamScope_(u, String(a.team || '').trim());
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

// ==================== Staff.gs ====================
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

function getAuditLog(limit) {
  requireRole_('SUPER_ADMIN');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'AuditLog');
  var max = Math.min(200, Number(limit) || 100);
  return rows.slice(-max).reverse();
}

// ==================== Settings.gs ====================
/**
 * Settings.gs — 사이트 설정 및 팀별 Google Chat 웹훅 관리
 */
var WEBHOOK_RE_ = /^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[^\/]+\/messages\?.*key=.+&token=.+/;

function maskWebhook_(url) {
  var s = String(url || '').trim();
  if (!s) return '';
  return s.replace(/(token=[^&]{4})[^&]*/i, '$1****');
}

function getSettings() {
  var u = requireRole_('TEAM_ADMIN');
  var ss = getSS_();
  var settings = getSettingsMap_(ss);
  var teams = readSheetObjects_(ss, 'Teams')
    .filter(function (t) { return u.role === 'SUPER_ADMIN' || String(t.teamName || '').trim() === u.team; })
    .map(function (t) {
      return {
        teamId: String(t.teamId || ''),
        teamName: String(t.teamName || ''),
        phone: String(t.phone || ''),
        webhookMasked: maskWebhook_(t.chatWebhookUrl),
        hasWebhook: !!String(t.chatWebhookUrl || '').trim(),
        notifyNew: String(t.notifyNew || 'Y') !== 'N',
        notifyStatus: String(t.notifyStatus || 'Y') !== 'N',
      };
    });

  return {
    isSuper: u.role === 'SUPER_ADMIN',
    site: u.role === 'SUPER_ADMIN' ? {
      SITE_NOTICE: settings.SITE_NOTICE || '',
      APPLY_OPEN: settings.APPLY_OPEN || 'Y',
      RETENTION_DAYS: settings.RETENTION_DAYS || '365',
      SHOW_CLOSED: settings.SHOW_CLOSED || 'N',
      ORG_PHONE: settings.ORG_PHONE || '02-478-0741',
      ORG_ADDRESS: settings.ORG_ADDRESS || '',
      ORG_HOURS: settings.ORG_HOURS || '',
      GLOBAL_WEBHOOK_MASKED: maskWebhook_(settings.GLOBAL_WEBHOOK),
    } : null,
    teams: teams,
  };
}

function saveSettings(patch) {
  var u = requireRole_('SUPER_ADMIN');
  var ss = getSS_();
  var allowedKeys = ['SITE_NOTICE', 'APPLY_OPEN', 'RETENTION_DAYS', 'SHOW_CLOSED', 'ORG_PHONE', 'ORG_ADDRESS', 'ORG_HOURS'];
  allowedKeys.forEach(function (k) {
    if (patch[k] !== undefined) setSetting_(ss, k, String(patch[k]).trim());
  });
  if (patch.GLOBAL_WEBHOOK !== undefined && String(patch.GLOBAL_WEBHOOK).trim() !== '') {
    var gw = String(patch.GLOBAL_WEBHOOK).trim();
    if (!WEBHOOK_RE_.test(gw)) throw new Error('총괄 Google Chat 웹훅 URL 형식이 올바르지 않습니다.');
    setSetting_(ss, 'GLOBAL_WEBHOOK', gw);
  }
  bumpDataVersion_(ss);
  logAudit_(u.email, 'SETTINGS_UPDATE', 'Settings', '사이트 설정 저장');
  return { ok: true };
}

function saveTeamNotify(teamId, webhookUrl, notifyNew, notifyStatus) {
  var u = requireRole_('TEAM_ADMIN');
  var ss = getSS_();
  var sh = ss.getSheetByName('Teams');
  var rows = readSheetObjects_(ss, 'Teams');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].teamId || '').trim() === teamId) {
      assertTeamScope_(u, String(rows[i].teamName || '').trim());
      if (webhookUrl !== undefined && String(webhookUrl).trim() !== '') {
        var clean = String(webhookUrl).trim();
        if (!WEBHOOK_RE_.test(clean)) {
          throw new Error('Google Chat 웹훅 URL 형식이 올바르지 않습니다. (https://chat.googleapis.com/v1/spaces/...)');
        }
        sh.getRange(rows[i]._row, 7).setValue(clean);
      }
      sh.getRange(rows[i]._row, 8).setValue(notifyNew ? 'Y' : 'N');
      sh.getRange(rows[i]._row, 9).setValue(notifyStatus ? 'Y' : 'N');
      logAudit_(u.email, 'WEBHOOK_UPDATE', teamId, rows[i].teamName);
      return { ok: true };
    }
  }
  throw new Error('팀을 찾을 수 없습니다.');
}

function testWebhook(teamId) {
  var u = requireRole_('TEAM_ADMIN');
  var ss = getSS_();
  var rows = readSheetObjects_(ss, 'Teams');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].teamId || '').trim() === teamId) {
      assertTeamScope_(u, String(rows[i].teamName || '').trim());
      var url = String(rows[i].chatWebhookUrl || '').trim();
      if (!url) throw new Error('먼저 웹훅 URL을 저장해 주세요.');
      var ok = postWithRetry_(url, {
        cardsV2: [{
          cardId: 'test-' + Date.now(),
          card: {
            header: { title: '🔔 알림 테스트 성공', subtitle: rows[i].teamName + ' · 강동어울림복지관 2027' },
            sections: [{ widgets: [{ textParagraph: { text: (u.name || u.email) + '님이 보낸 테스트 메시지입니다.' } }] }],
          },
        }],
      });
      if (!ok) throw new Error('챗 스페이스 전송에 실패했습니다. 웹훅 URL을 확인해 주세요.');
      return { ok: true };
    }
  }
  throw new Error('팀을 찾을 수 없습니다.');
}

// ==================== Notify.gs ====================
/**
 * Notify.gs — 관리 콘솔용 Google Chat 알림 (가입 승인 요청, 신청 상태 변경 스레드 답글, 일일 요약)
 */
function notifyStaffSignup_(staff, ss) {
  var settings = getSettingsMap_(ss);
  var webhook = settings.GLOBAL_WEBHOOK || '';
  if (!webhook) return;
  var consoleUrl = PropertiesService.getScriptProperties().getProperty('ADMIN_CONSOLE_URL') || '';
  var widgets = [
    { decoratedText: { topLabel: '이름 / 소속팀', text: staff.name + ' (' + staff.team + ')' } },
    { decoratedText: { topLabel: '이메일', text: staff.email } },
  ];
  if (consoleUrl) {
    widgets.push({
      buttonList: {
        buttons: [{ text: '승인하러 가기', onClick: { openLink: { url: consoleUrl + '?page=staff' } } }],
      },
    });
  }
  postWithRetry_(webhook, {
    cardsV2: [{
      cardId: 'signup-' + Date.now(),
      card: {
        header: { title: '👤 직원 가입 승인 요청', subtitle: '어울림 프로그램 관리 콘솔' },
        sections: [{ widgets: widgets }],
      },
    }],
  });
}

function notifyAppStatus_(app, actorName, newStatus, ss) {
  var teams = readSheetObjects_(ss, 'Teams');
  var team = null;
  for (var i = 0; i < teams.length; i++) {
    if (String(teams[i].teamName || '').trim() === app.team || String(teams[i].teamId || '').trim() === app.team) {
      team = teams[i];
      break;
    }
  }
  if (!team || !team.chatWebhookUrl || String(team.notifyStatus || 'Y').toUpperCase() === 'N') return;

  var statusText = {
    CHECKING: '✅ ' + actorName + ' 선생님이 확인했어요',
    CONTACTED: '📞 ' + actorName + ' 선생님이 연락을 완료했어요',
    CONFIRMED: '🎉 참여 안내를 완료했어요',
    WAITLIST: '⏳ 대기로 변경되었어요',
    REJECTED: '안내 종료(반려) 처리되었어요',
    CANCELED: '신청이 취소되었어요',
  }[newStatus];
  if (!statusText) return;

  var sep = team.chatWebhookUrl.indexOf('?') >= 0 ? '&' : '?';
  var url = team.chatWebhookUrl + sep + 'messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD';
  postWithRetry_(url, {
    thread: { threadKey: app.appId },
    text: '[' + app.appId + '] ' + statusText,
  });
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
  logAudit_('system', 'NOTIFY_FAIL', '', String(url).replace(/token=.*/, 'token=***'));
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

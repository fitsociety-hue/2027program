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

/** 전화번호 숫자 정규화 후 일치 여부 판별 */
function isPhoneMatched_(staffExt, progPhone) {
  var a = String(staffExt || '').replace(/\D/g, '');
  var b = String(progPhone || '').replace(/\D/g, '');
  if (!a || !b) return false;
  return a === b || (a.length >= 4 && b.endsWith(a)) || (b.length >= 4 && a.endsWith(b));
}

/** 직원 개인별 맞춤 대시보드 (사업팀명 + 직통전화번호 매칭 프로그램 & 신청/문의 목록 포함) */
function getDashboard() {
  var u = requireRole_('STAFF');
  var ss = getSS_();
  var apps = readSheetObjects_(ss, 'Applications');
  var progs = readSheetObjects_(ss, 'Programs');
  var today = todayKST_();
  var weekAgo = Utilities.formatDate(new Date(Date.now() - 7 * 86400000), 'Asia/Seoul', 'yyyy-MM-dd');

  var scope = (u.role === 'SUPER_ADMIN' || u.position === '관장' || u.position === '사무국장')
    ? 'ALL'
    : ((u.role === 'TEAM_ADMIN' || u.position === '팀장') ? 'TEAM' : 'SELF');

  var progById = {};
  var myPrograms = [];
  var teamStats = {};

  for (var p = 0; p < progs.length; p++) {
    var pr = progs[p];
    if (String(pr.status || '') === 'DELETED') continue;
    progById[String(pr.id || '').trim()] = pr;

    var pTeam = String(pr.team || '').trim() || '미지정';
    var pPhone = String(pr.contactPhone || '').trim();
    if (!teamStats[pTeam]) teamStats[pTeam] = { team: pTeam, programs: 0, apps: 0, pending: 0 };
    teamStats[pTeam].programs++;

    if (canManageProgram_(u, pr)) {
      myPrograms.push({
        id: String(pr.id || ''),
        name: String(pr.name || ''),
        status: String(pr.status || 'PUBLISHED'),
        recruitMode: String(pr.recruitMode || 'ALWAYS'),
        team: pTeam,
        managerName: String(pr.managerName || ''),
        contactPhone: pPhone,
        schedule: String(pr.schedule || ''),
      });
    }
  }

  var todayNew = 0, pending = 0, weekContacted = 0;
  var myPending = 0, myTotal = 0;
  var totalHours = 0, contactedCnt = 0;
  var byTeam = {};
  var myApplications = [];

  for (var i = 0; i < apps.length; i++) {
    var a = apps[i];
    var aTeam = String(a.team || '').trim() || '미지정';
    var aProg = progById[String(a.programId || '').trim()] || {};
    var aPhone = String(aProg.contactPhone || '').trim();
    if (!teamStats[aTeam]) teamStats[aTeam] = { team: aTeam, programs: 0, apps: 0, pending: 0 };
    teamStats[aTeam].apps++;
    if (a.status === 'NEW' || a.status === 'CHECKING') teamStats[aTeam].pending++;

    var assignedToMe = String(a.assignee || '').toLowerCase().trim() === u.email;
    var matchedByProfile = u.ext
      ? (isPhoneMatched_(u.ext, aPhone) && (!u.team || aTeam === u.team))
      : (u.team && aTeam === u.team);
    var isMyApp = scope === 'ALL'
      ? true
      : (scope === 'TEAM' ? (u.team && aTeam === u.team) : (assignedToMe || matchedByProfile));

    if (isMyApp) {
      myTotal++;
      if (a.status === 'NEW' || a.status === 'CHECKING') myPending++;
      myApplications.push({
        appId: String(a.appId || ''),
        createdAt: String(a.createdAt || ''),
        programId: String(a.programId || ''),
        programName: String(a.programName || ''),
        team: aTeam,
        contactPhone: aPhone,
        nameMasked: maskName_(a.name),
        phoneMasked: maskPhone_(a.phone),
        registered: String(a.registered || ''),
        inquiryPreview: String(a.inquiry || '').trim().slice(0, 80),
        status: String(a.status || 'NEW'),
        assignee: String(a.assignee || ''),
      });
    }

    if (u.role !== 'SUPER_ADMIN' && aTeam !== u.team && !isMyApp) continue;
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
    var tn = aTeam || '미분류';
    byTeam[tn] = (byTeam[tn] || 0) + 1;
  }

  var progCount = progs.filter(function (pr) {
    if (String(pr.status || '') === 'DELETED') return false;
    return u.role === 'SUPER_ADMIN' || String(pr.team || '').trim() === u.team;
  }).length;

  return {
    scope: scope,
    todayNew: todayNew,
    pending: pending,
    myPending: myPending,
    myTotal: myTotal,
    weekContacted: weekContacted,
    avgContactDays: contactedCnt ? Math.round((totalHours / contactedCnt / 24) * 10) / 10 : 0,
    progCount: progCount,
    myProgramCount: myPrograms.length,
    myPrograms: myPrograms.slice(0, 100),
    myApplications: myApplications.reverse().slice(0, 100),
    teamSummary: scope === 'ALL' ? Object.keys(teamStats).map(function (k) { return teamStats[k]; }) : [],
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
      'holdReason','createdAt','createdBy','updatedAt','updatedBy','recruitMode'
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
    teamSh.getRange(2, 1, 6, 11).setValues([
      ['T01','건강문화팀','건강문화','#2F62B8','health','02-478-0741','','Y','Y','Y',1],
      ['T02','성장지원팀','성장지원','#3C76C8','child','070-4215-2200','','Y','Y','Y',2],
      ['T03','맞춤지원팀','맞춤지원','#2869A8','adult','02-478-0741','','Y','Y','Y',3],
      ['T04','지역연계팀','지역연계','#4574B5','community','070-4215-2276','','Y','Y','Y',4],
      ['T05','전략기획팀','전략기획','#2F62B8','planning','070-4215-1664','','Y','Y','Y',5],
      ['T06','미래경영팀','미래경영','#38689E','work','02-478-0741','','Y','Y','Y',6],
    ]);
  }

  // 기본 Codes 시드
  var codeSh = ss.getSheetByName('Codes');
  if (codeSh.getLastRow() < 2) {
    var seedCodes = [
      ['LIFECYCLE','INFANT_CHILD','영유아·아동','영유아·아동','child','0~12세',1],
      ['LIFECYCLE','YOUTH_ADULT','청·장년','청·장년','young_adult','13~49세',2],
      ['LIFECYCLE','MIDDLE_SENIOR','중·고령','중·고령','senior','50세 이상',3],
      ['LIFECYCLE','ALL_AGE','전연령','전연령','family','누구나',4],
      ['LIFECYCLE','COMMUNITY','지역사회','지역사회','community','지역·함께',5],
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

/** 직위(관장/사무국장/팀장/팀원) → 시스템 권한(role) 자동 매핑 */
function roleForPosition_(position) {
  var p = String(position || '').trim();
  if (p === '관장' || p === '사무국장') return 'SUPER_ADMIN';
  if (p === '팀장') return 'TEAM_ADMIN';
  return 'STAFF';
}

/** 미등록 직원 간편 회원가입 (관장/사무국장/팀장/팀원 선택 연동) */
function registerStaff(form) {
  var u = currentUser_();
  if (u.role !== 'UNREGISTERED') {
    throw new Error('이미 가입된 계정입니다.');
  }
  var name = String((form && form.name) || '').trim();
  var team = String((form && form.team) || '').trim();
  var position = String((form && form.position) || '팀원').trim();
  var ext = String((form && form.ext) || '').replace(/-{2,}/g, '-').trim();
  if (['관장', '사무국장', '팀장', '팀원'].indexOf(position) < 0) position = '팀원';
  if (name.length < 2) throw new Error('이름을 2자 이상 입력해 주세요.');
  if ((position === '팀장' || position === '팀원') && !team) {
    throw new Error('소속 사업팀명을 선택해 주세요.');
  }

  var ss = getSS_();
  var sh = ss.getSheetByName('Staff');
  var now = nowISO_();
  var autoApprove = String(PropertiesService.getScriptProperties().getProperty('AUTO_APPROVE_STAFF') || 'Y').toUpperCase() !== 'N';
  var initRole = autoApprove ? roleForPosition_(position) : 'PENDING';

  sh.appendRow([safeCell_(u.email), safeCell_(name), safeCell_(team), safeCell_(position), safeCell_(ext), initRole, now, autoApprove ? now : '', autoApprove ? 'auto-workspace' : '', now]);
  invalidateStaffCache_(u.email);
  logAudit_(u.email, 'STAFF_SIGNUP', u.email, name + ' / ' + position + ' / ' + team + ' / ' + ext + ' (' + initRole + ')');

  try {
    notifyStaffSignup_({ email: u.email, name: name, team: team, position: position }, ss);
  } catch (e) { /* ignore */ }

  return { ok: true, role: initRole, position: position };
}

/** 로그인한 직원 본인의 개인 정보(이름 · 사업팀명 · 직통전화번호 · 직위) 추가 · 수정 · 삭제 */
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
  var nextPos  = p.position !== undefined ? String(p.position || '').trim() : String(targetRow.position || '팀원').trim();
  var nextExt  = p.ext  !== undefined ? String(p.ext  || '').replace(/-{2,}/g, '-').trim() : String(targetRow.ext  || '').trim();

  if (nextPos && ['관장', '사무국장', '팀장', '팀원'].indexOf(nextPos) < 0) {
    throw new Error('직위는 관장, 사무국장, 팀장, 팀원 중에서 선택해 주세요.');
  }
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

  var nextRole = u.role;
  if (p.position !== undefined && u.role !== 'PENDING') {
    nextRole = roleForPosition_(nextPos || '팀원');
  }

  sh.getRange(targetRow._row, 2).setValue(safeCell_(nextName));
  sh.getRange(targetRow._row, 3).setValue(safeCell_(nextTeam));
  sh.getRange(targetRow._row, 4).setValue(safeCell_(nextPos));
  sh.getRange(targetRow._row, 5).setValue(safeCell_(nextExt));
  sh.getRange(targetRow._row, 6).setValue(nextRole);

  invalidateStaffCache_(u.email);
  logAudit_(u.email, 'PROFILE_UPDATE', u.email,
    '이름:' + (nextName || '(삭제)') + ' / 직위:' + (nextPos || '(삭제)') + ' / 팀:' + (nextTeam || '(삭제)') + ' / 직통전화:' + (nextExt || '(삭제)'));

  return {
    email: u.email,
    name: nextName,
    team: nextTeam,
    position: nextPos,
    ext: nextExt,
    role: nextRole,
  };
}

// ==================== Programs.gs ====================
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
      recruitMode: String(p.recruitMode || 'ALWAYS'),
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
      p.recruitMode = String(p.recruitMode || 'ALWAYS');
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
  var recruitMode = ['ALWAYS', 'UPCOMING', 'CLOSED'].indexOf(String(p.recruitMode || 'ALWAYS')) >= 0 ? p.recruitMode : 'ALWAYS';
  var rawCap = String(p.capacity == null ? '' : p.capacity).trim();
  var capVal = (rawCap === '' || rawCap === '-') ? 0 : (/^\d+$/.test(rawCap) ? Number(rawCap) : safeCell_(rawCap));

  if (isNew) {
    var newId = nextProgramId_(ss);
    var row = [
      newId, status, safeCell_(p.lifecycle), safeCell_(p.name), safeCell_(p.nameShort || ''),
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
  if (!targetRow) throw new Error('수정할 프로그램을 찾을 수 없습니다.');
  if (!canManageProgram_(u, targetRow)) throw new Error('FORBIDDEN: 담당 권한이 없는 프로그램입니다.');

  if (expectedUpdatedAt && String(targetRow.updatedAt || '') !== String(expectedUpdatedAt)) {
    throw new Error('CONFLICT: 다른 직원이 먼저 수정했습니다. 새로 불러온 뒤 다시 저장해 주세요.');
  }

  var updated = [
    targetRow.id, status, safeCell_(p.lifecycle), safeCell_(p.name), safeCell_(p.nameShort || ''),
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

/** 모집 상태 즉시 변경: 상시모집(ALWAYS) / 모집예정(UPCOMING) / 모집완료(CLOSED) */
function setRecruitMode(id, recruitMode) {
  var u = requireRole_('STAFF');
  var mode = String(recruitMode || '').trim().toUpperCase();
  if (['ALWAYS', 'UPCOMING', 'CLOSED'].indexOf(mode) < 0) {
    throw new Error('모집 상태는 상시모집, 모집예정, 모집완료 중 하나여야 합니다.');
  }
  var ss = getSS_();
  var sh = ss.getSheetByName('Programs');
  ensureRecruitModeCol_(sh);
  var rows = readSheetObjects_(ss, 'Programs');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id || '').trim() === id) {
      if (!canManageProgram_(u, rows[i])) throw new Error('FORBIDDEN: 담당 권한이 없는 프로그램입니다.');
      var now = nowISO_();
      sh.getRange(rows[i]._row, 33).setValue(mode);
      sh.getRange(rows[i]._row, 31).setValue(now);
      sh.getRange(rows[i]._row, 32).setValue(u.email);
      bumpDataVersion_(ss);
      var labels = { ALWAYS: '상시모집', UPCOMING: '모집예정', CLOSED: '모집완료' };
      logAudit_(u.email, 'RECRUIT_MODE', id, rows[i].name + ' -> ' + labels[mode]);
      return { ok: true, recruitMode: mode };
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
 * Csv.gs — CSV 일괄 자동 등록 (27개 상세 양식 + 8개 간편 양식 모두 자동 인식)
 * 간편 양식 8개 항목: 생애주기, 프로그램명, 내용, 대상, 정원, 기간, 사업팀명, 문의
 */
var STATUS_LABEL_TO_CODE_ = {
  '작성중': 'DRAFT', '게시': 'PUBLISHED', '보류': 'ON_HOLD', '종결': 'CLOSED',
  'DRAFT': 'DRAFT', 'PUBLISHED': 'PUBLISHED', 'ON_HOLD': 'ON_HOLD', 'CLOSED': 'CLOSED',
};

/** 생애주기/카테고리 한글/복수 표기 → 표준 코드 배열 */
function parseLifecyclesCsv_(raw, lifeMap) {
  var s = String(raw || '').trim().replace(/[•·]/g, '·');
  if (!s) return [];
  if (lifeMap[s]) return [lifeMap[s]];
  if (/^(지역사회|지역\s*사회|지역주민)$/.test(s)) return ['COMMUNITY'];
  if (/^(전\s*연령|전\s*생애|전체|모두|공통|누구나)$/.test(s)) return ['ALL_AGE'];
  if (/^(영유아·아동|영유아|아동)$/.test(s)) return ['INFANT_CHILD'];
  if (/^(청·장년|청소년|청년|장년|성인)$/.test(s)) return ['YOUTH_ADULT'];
  if (/^(중·고령|중장년|어르신|고령|노인)$/.test(s)) return ['MIDDLE_SENIOR'];

  var parts = s.split(/[|·,\/\s]+/).filter(Boolean);
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].trim();
    var code = lifeMap[p];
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
  var life = String(r.lifecycle || r['생애주기'] || '').trim();
  var name = String(r.name || r['프로그램명'] || '').trim();
  if (!life && !name) return true;
  if (/^생애\s*주기별로/.test(life) || /^프로그램\/서비스\s*명/.test(name)) return true;
  if (/^예시$/.test(life)) return true;
  return false;
}

function importPrograms(rows, mode, dryRun, fileName, defaultStatus) {
  var u = requireRole_('TEAM_ADMIN');
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('가져올 데이터가 없습니다.');
  if (rows.length > 500) throw new Error('한 번에 최대 500행까지 가져올 수 있습니다.');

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
    var key = String(r.name || '').trim() + '||' + String(r.team || '').trim();
    if (r.status !== 'DELETED') existingByNameTeam[key] = r;
  });

  var results = [];
  var validItems = [];
  var newTeamsToAdd = {};
  var skippedCount = 0;

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || {};
    if (isTemplateGuideRow_(r)) {
      skippedCount++;
      results.push({ rowIndex: i + 1, ok: true, skipped: true, name: String(r.name || r['프로그램명'] || '(안내/예시 행)'), errors: ['안내·예시 행 자동 제외'] });
      continue;
    }

    var errs = [];
    var name = String(r.name || r['프로그램명'] || '').trim();
    if (!name) errs.push('프로그램명 누락');

    var rawLife = String(r.lifecycle || r['생애주기'] || '').trim();
    var mappedLife = parseLifecyclesCsv_(rawLife, lifeMap);
    if (!mappedLife.length) errs.push('생애주기 값 오류: ' + (rawLife || '(비어있음)'));

    var content = String(r.content || r['내용'] || '').trim();
    var summary = String(r.summary || r['한줄요약'] || '').trim();
    if (!summary && content) {
      summary = content.replace(/\r?\n/g, ' ').trim().slice(0, 60);
    }

    var target = String(r.target || r['대상'] || '').trim();
    var rawTargetTags = String(r.targetTags || r['대상유형'] || '').trim();
    var mappedTags = rawTargetTags
      ? rawTargetTags.split(/[|·,\/]/).map(function (s) { return targetMap[s.trim()] || ''; }).filter(Boolean).join('|')
      : inferTargetTags_(target, content);

    var extractedAge = extractAgesFromTarget_(target);
    var ageMin = r.ageMin !== undefined && r.ageMin !== '' ? r.ageMin : (r['최소연령'] !== undefined && r['최소연령'] !== '' ? r['최소연령'] : extractedAge.min);
    var ageMax = r.ageMax !== undefined && r.ageMax !== '' ? r.ageMax : (r['최대연령'] !== undefined && r['최대연령'] !== '' ? r['최대연령'] : extractedAge.max);

    // 기간 처리: 상세 양식(기간시작/기간종료/운영일정) 또는 간편 양식(기간) 모두 지원
    var parsedPeriod = parsePeriodField_(r['기간'] || r.period || '');
    var periodStart = fmtDateVal_(r.periodStart || r['기간시작']) || parsedPeriod.start;
    var periodEnd = fmtDateVal_(r.periodEnd || r['기간종료']) || parsedPeriod.end;
    var schedule = String(r.schedule || r['운영일정'] || parsedPeriod.schedule || '').trim();

    var rawTeam = String(r.team || r['사업팀명'] || u.team || '').trim();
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
    var parsedContact = parseContactField_(r['문의'] || r.contact || '', u.name || rawTeam, teamPhone);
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
      capacity: r.capacity !== undefined ? r.capacity : (r['정원'] !== undefined ? r['정원'] : 0),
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
    };

    if (errs.length) {
      results.push({ rowIndex: i + 1, ok: false, name: name, errors: errs });
    } else {
      results.push({ rowIndex: i + 1, ok: true, name: name, team: rawTeam, lifecycle: item.lifecycle, status: status, errors: [] });
      validItems.push(item);
    }
  }

  var successCount = validItems.length;
  var failCount = rows.length - successCount - skippedCount;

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
    }

    var sh = ss.getSheetByName('Programs');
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
      var ex = it.id ? existingById[it.id] : (mode === 'upsert' ? existingByNameTeam[it.name + '||' + it.team] : null);
      var rawCap = String(it.capacity == null ? '' : it.capacity).trim();
      var capCell = (rawCap === '' || rawCap === '-' || rawCap === '없음') ? 0 : (/^\d+$/.test(rawCap) ? Number(rawCap) : safeCell_(rawCap));

      if (ex && mode === 'upsert') {
        var upd = [
          ex.id, it.status, safeCell_(it.lifecycle), safeCell_(it.name), safeCell_(it.nameShort),
          safeCell_(it.summary), safeCell_(it.content), safeCell_(it.easyText), safeCell_(it.target), safeCell_(it.targetTags),
          it.ageMin === '' ? '' : Number(it.ageMin), it.ageMax === '' ? '' : Number(it.ageMax), capCell,
          it.periodStart, it.periodEnd, safeCell_(it.schedule), it.recruitStart, it.recruitEnd,
          safeCell_(it.team), safeCell_(it.managerName), safeCell_(it.contactPhone), safeCell_(it.contactExt),
          safeCell_(it.location), safeCell_(it.fee), safeCell_(it.imageKey), it.featured,
          it.sortOrder === '' ? '' : Number(it.sortOrder), ex.holdReason || '',
          ex.createdAt || now, ex.createdBy || u.email, now, u.email, ex.recruitMode || 'ALWAYS'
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
          it.sortOrder === '' ? '' : Number(it.sortOrder), '', now, u.email, now, u.email, 'ALWAYS'
        ]);
      }
    }

    if (toAppend.length > 0) {
      sh.getRange(sh.getLastRow() + 1, 1, toAppend.length, PROG_COLS_.length).setValues(toAppend);
    }
    bumpDataVersion_(ss);
    var impSh = ss.getSheetByName('ImportLog');
    if (impSh) {
      impSh.appendRow([now, u.email, safeCell_(fileName || 'upload.csv'), rows.length, successCount, failCount, mode + '/' + fallbackStatus]);
    }
    logAudit_(u.email, 'IMPORT', '', '성공 ' + successCount + '건 / 제외 ' + skippedCount + '건 / 실패 ' + failCount + '건');
  }

  return { dryRun: !!dryRun, total: rows.length, success: successCount, skipped: skippedCount, fail: failCount, results: results };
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

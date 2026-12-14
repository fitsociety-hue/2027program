/**
 * Code.gs — 관리 콘솔 진입점 · 시트 자동 설치 · 트리거 · 시트 메뉴 · 대시보드
 */
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : '';
  if (action === 'meta' || action === 'programs' || action === 'program' || action === 'ping') {
    return handlePublicGet_(action, (e && e.parameter) || {});
  }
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

/** 외부(GitHub Pages 공개 사이트 및 console.html) CORS-free text/plain JSON POST 엔드포인트 */
function doPost(e) {
  var raw = (e && e.postData && e.postData.contents) || '{}';
  var req;
  try {
    req = JSON.parse(raw);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      error: { code: 'VALIDATION', message: '요청 JSON 형식이 올바르지 않습니다.' },
    })).setMimeType(ContentService.MimeType.JSON);
  }
  if (req && req.action === 'apply') {
    return handlePublicApplyPost_(req);
  }
  var outJson = apiDispatch(req.token || '', req.fn || '', JSON.stringify(req.args || []));
  return ContentService.createTextOutput(outJson)
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 통합 JSON 문자열 RPC 게이트웨이
 * - 서명 토큰(CURRENT_TOKEN_) 자동 주입으로 다중 계정·모바일·'모든 사용자' 배포 환경에서도 세션 100% 유지
 * - 입출력을 모두 JSON 문자열로 직렬화해 google.script.run Date 직렬화 null 버그 및 오류 문구 유실 원천 차단
 */
function apiDispatch(token, fnName, argsJson) {
  CURRENT_TOKEN_ = String(token || '');
  var handlers = {
    getBootstrap: getBootstrap,
    getDashboard: getDashboard,
    loginMasterAdmin: loginMasterAdmin,
    loginStaffWithEmailPin: loginStaffWithEmailPin,
    registerStaff: registerStaff,
    verifyPin: verifyPin,
    setMyPin: setMyPin,
    lockSession: lockSession,
    updateMyProfile: updateMyProfile,
    listPrograms: listPrograms,
    getProgram: getProgram,
    saveProgram: saveProgram,
    setProgramStatus: setProgramStatus,
    setRecruitMode: setRecruitMode,
    bulkSetRecruitMode: bulkSetRecruitMode,
    syncFullCatalog: syncFullCatalog,
    getPublicCatalog: getPublicCatalog,
    duplicateProgram: duplicateProgram,
    listApplications: listApplications,
    getApplication: getApplication,
    updateApplication: updateApplication,
    exportApplications: exportApplications,
    importPrograms: importPrograms,
    exportPrograms: exportPrograms,
    getSettings: getSettings,
    saveSettings: saveSettings,
    saveTeamNotify: saveTeamNotify,
    testWebhook: testWebhook,
    listStaff: listStaff,
    updateStaff: updateStaff,
    resetStaffPin: resetStaffPin,
    getAuditLog: getAuditLog,
  };
  try {
    var fn = handlers[String(fnName || '')];
    if (!fn) throw new Error('알 수 없는 요청입니다: ' + fnName);
    var args = argsJson ? JSON.parse(argsJson) : [];
    var res = fn.apply(null, args);
    return JSON.stringify({ ok: true, data: res === undefined ? null : res });
  } catch (err) {
    var msg = (err && err.message) ? String(err.message) : String(err);
    return JSON.stringify({ ok: false, error: msg });
  } finally {
    CURRENT_TOKEN_ = '';
  }
}

/** 부트스트랩: 내 정보 · 팀 · 코드 · 기본 설정 (ScriptCache 10분 캐시로 초고속 로딩) */
function getBootstrap() {
  var u = currentUser_();
  var cache = CacheService.getScriptCache();
  var ss = null;

  // lastLoginAt 갱신은 일반 직원에 한해 1시간 1회만 수행 (매 로그인마다 시트 쓰기 제거)
  if (!u.isMaster && u.email && ROLE_RANK_[u.role] >= 1 && !cache.get('ll:' + u.email)) {
    try {
      ss = ss || getSS_();
      var sh = ss.getSheetByName('Staff');
      var rows = readSheetObjects_(ss, 'Staff');
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].email || '').toLowerCase().trim() === u.email) {
          sh.getRange(rows[i]._row, 10).setValue(nowISO_());
          break;
        }
      }
      cache.put('ll:' + u.email, '1', 3600);
    } catch (e) { /* ignore */ }
  }

  var meta = null;
  var cachedMeta = cache.get('boot:meta:v1');
  if (cachedMeta) {
    try { meta = JSON.parse(cachedMeta); } catch (e) { meta = null; }
  }
  if (!meta) {
    ss = ss || getSS_();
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
    meta = {
      teams: teams,
      codes: codes,
      sheetUrl: ss.getUrl(),
      orgPhone: settings.ORG_PHONE || '02-478-0741',
    };
    try { cache.put('boot:meta:v1', JSON.stringify(meta), 600); } catch (e) { /* ignore */ }
  }

  return {
    user: u,
    pinRequired: ROLE_RANK_[u.role] >= 1 && !u.tokenAuth && !u.isMaster && !isPinVerified_(u.email),
    teams: meta.teams,
    codes: meta.codes,
    sheetUrl: meta.sheetUrl,
    publicSiteUrl: PropertiesService.getScriptProperties().getProperty('PUBLIC_SITE_URL') || 'https://fitsociety-hue.github.io/2027program/',
    orgPhone: meta.orgPhone,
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
  return buildDashboard_(u, getSS_());
}

function buildDashboard_(u, ss) {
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
        recruitMode: String(pr.recruitMode || 'UPCOMING'),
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
    myPrograms: myPrograms.slice(0, 500),
    myApplications: myApplications.reverse().slice(0, 100),
    teamSummary: scope === 'ALL' ? Object.keys(teamStats).map(function (k) { return teamStats[k]; }) : [],
    byTeam: byTeam,
  };
}

/** 스프레드시트 초기 설치 (시트·헤더·기본 코드·팀·설정 자동 생성) — 최초 1회 실행 */
function setupSheets() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  setupSheetsOn_(ss);
  CacheService.getScriptCache().put('sheets_ready:' + ss.getId(), '1', 21600);
}

function setupSheetsOn_(ss) {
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
    Staff: ['email','name','team','position','ext','role','createdAt','approvedAt','approvedBy','lastLoginAt','pinHash'],
    Teams: ['teamId','teamName','shortName','color','icon','phone','chatWebhookUrl','notifyNew','notifyStatus','active','order'],
    Codes: ['group','code','label','shortLabel','icon','extra','order'],
    Settings: ['key','value'],
    AuditLog: ['timestamp','actor','action','targetId','summary'],
    ImportLog: ['timestamp','actor','fileName','totalRows','successRows','failRows','summary'],
  };

  Object.keys(specs).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    ensureSheetCols_(sh, specs[name].length);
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

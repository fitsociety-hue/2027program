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

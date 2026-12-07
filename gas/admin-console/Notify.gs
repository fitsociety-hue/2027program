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

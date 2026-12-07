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

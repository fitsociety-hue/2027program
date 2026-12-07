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

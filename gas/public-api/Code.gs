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

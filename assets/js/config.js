/**
 * config.js — 공개 설정 (비밀정보를 절대 넣지 마세요)
 * GitHub Pages는 누구나 소스를 볼 수 있습니다.
 * 스프레드시트 ID, 웹훅 URL, 관리자 이메일은 Apps Script 쪽에만 저장합니다.
 */
export const CONFIG = Object.freeze({
  /** 공개 API (GAS 웹앱 A · 액세스: 모든 사용자) */
  API_BASE: 'https://script.google.com/macros/s/AKfycbyU27gAQaWAAk_gaJx91zCdU4cv-1QJMmmlECapFNW8k2TV4cUid-4-0suVXXqIEBSE/exec',

  /** 직원용 관리 콘솔 (GAS 웹앱 B · 액세스: 강동어울림복지관의 모든 사용자)
   *  배포 후 URL을 입력하면 하단 '직원 로그인' 링크가 나타납니다. 비워 두면 링크가 숨겨집니다. */
  ADMIN_URL: 'https://script.google.com/macros/s/AKfycbwhSyCVjPYiq8UOiXtKo7G8O9S2DWtMkQHmoN8vCTiR-MPhNe_WPO9tlBxL2y768L1M/exec',

  ORG_NAME: '강동어울림복지관',
  ORG_PHONE: '02-478-0741',
  ORG_ADDRESS: '서울특별시 강동구 올림픽로 741',
  ORG_HOURS: '평일 09:00~18:00 (주말·공휴일 휴관)',
  YEAR: 2027,

  /** 브라우저 저장 데이터를 다시 확인하는 간격 (이 시간 안에는 서버에 묻지 않고 바로 표시) */
  REVALIDATE_MS: 60 * 1000,
  /** 저장 데이터를 버리는 최대 보관 기간 */
  CACHE_MAX_AGE_MS: 7 * 24 * 60 * 60 * 1000,
});

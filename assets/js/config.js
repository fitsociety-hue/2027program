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
  ADMIN_URL: 'https://script.google.com/macros/s/AKfycbyo2-F5-gX6Sbtk8oipFTFjuuQYh109Dx846JskdAsrU3kHAbgmHWV2aB-4FfLeOPne/exec',

  ORG_NAME: '강동어울림복지관',
  ORG_PHONE: '02-478-0741',
  ORG_ADDRESS: '서울특별시 강동구 올림픽로 741',
  ORG_HOURS: '평일 09:00~18:00 (주말·공휴일 휴관)',
  YEAR: 2027,

  /** 매 접속·탭 전환마다 캐시를 즉시 그리면서 동시에 최신 클라우드/데이터 변경분을 백그라운드 재검증 (지연 0초) */
  REVALIDATE_MS: 0,
  /** 저장 데이터를 버리는 최대 보관 기간 */
  CACHE_MAX_AGE_MS: 7 * 24 * 60 * 60 * 1000,
});

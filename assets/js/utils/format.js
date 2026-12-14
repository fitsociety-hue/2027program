/**
 * format.js — 날짜 · 전화 · D-day · 나이 표시
 * 모든 날짜 계산은 한국 시간(Asia/Seoul) 기준입니다. (해외에서 접속해도 동일)
 */
const KST_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** 오늘 날짜 'YYYY-MM-DD' (한국 시간) */
export function todayKST(now = new Date()) {
  const parts = {};
  for (const p of KST_PARTS.formatToParts(now)) parts[p.type] = p.value;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** 'YYYY-MM-DD' → {y, m, d} (유효하지 않으면 null) */
export function parseYMD(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > last) return null;
  return { y, m: mo, d };
}

/** b - a (일 단위) */
export function daysBetween(a, b) {
  const pa = parseYMD(a), pb = parseYMD(b);
  if (!pa || !pb) return NaN;
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
}

/** '2027-03-02' → '3월 2일' */
export function fmtMD(s) {
  const p = parseYMD(s);
  return p ? `${p.m}월 ${p.d}일` : '';
}
/** '2027-03-02' → '2027년 3월 2일' */
export function fmtFull(s) {
  const p = parseYMD(s);
  return p ? `${p.y}년 ${p.m}월 ${p.d}일` : '';
}
/** '2027-03-02' → '3.2' */
export function fmtDot(s) {
  const p = parseYMD(s);
  return p ? `${p.m}.${p.d}` : '';
}

/** 기간 짧게: '3.2~6.29' (텍스트 기간 '1월 ~ 12월' 폴백 지원) */
export function fmtPeriodShort(start, end, fallbackText = '') {
  const a = parseYMD(start), b = parseYMD(end);
  if (a && b) {
    if (a.y === b.y) return `${a.m}.${a.d}~${b.m}.${b.d}`;
    return `${a.y}.${a.m}.${a.d}~${b.y}.${b.m}.${b.d}`;
  }
  if (a) return `${a.m}.${a.d}부터`;
  if (b) return `${b.m}.${b.d}까지`;
  return String(fallbackText || '').trim();
}

/** 기간 길게: '2027년 3월 2일 ~ 6월 29일' (텍스트 기간 폴백 지원) */
export function fmtPeriodLong(start, end, fallbackText = '') {
  const a = parseYMD(start), b = parseYMD(end);
  if (a && b) {
    const tail = a.y === b.y ? `${b.m}월 ${b.d}일` : `${b.y}년 ${b.m}월 ${b.d}일`;
    return `${a.y}년 ${a.m}월 ${a.d}일 ~ ${tail}`;
  }
  if (a) return `${fmtFull(start)}부터`;
  if (b) return `${fmtFull(end)}까지`;
  return String(fallbackText || '').trim();
}

/** 숫자만 남기기 */
export function digits(s) {
  return String(s == null ? '' : s).replace(/\D/g, '');
}

/** 스마트폰 자동완성(+82 10-1234-5678 등 국제번호 표기)을 국내 번호(010...)로 안전하게 정규화 */
export function cleanPhoneDigits(input) {
  const raw = String(input == null ? '' : input).trim();
  let d = digits(raw);
  if (raw.startsWith('+82') && d.startsWith('82')) {
    d = '0' + d.slice(2);
  } else if (d.startsWith('8210') && d.length >= 11) {
    d = '0' + d.slice(2);
  }
  return d.slice(0, 11);
}

/** 전화번호 하이픈 (입력 중에도 사용 · 모바일 +82 자동완성 완벽 호환) */
export function formatPhone(input) {
  const d = cleanPhoneDigits(input);
  if (!d) return '';
  if (d.startsWith('02')) {
    if (d.length <= 2) return d;
    if (d.length <= 5) return `${d.slice(0, 2)}-${d.slice(2)}`;
    if (d.length <= 9) return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
    return `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}`;
  }
  if (/^1[5-9]\d{2}/.test(d) && d.length <= 8) {          // 1588-0000 같은 대표번호
    return d.length <= 4 ? d : `${d.slice(0, 4)}-${d.slice(4)}`;
  }
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
  if (d.length <= 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
}

/** tel: 링크 */
export function telHref(phone) {
  const d = digits(phone);
  return d ? `tel:${d}` : '';
}

/** 만 나이 */
export function ageOn(birthYMD, todayYMD = todayKST()) {
  const b = parseYMD(birthYMD), t = parseYMD(todayYMD);
  if (!b || !t) return NaN;
  let age = t.y - b.y;
  if (t.m < b.m || (t.m === b.m && t.d < b.d)) age -= 1;
  return age;
}

/** 연령 범위 문구 */
export function ageRangeText(min, max) {
  const a = Number.isFinite(min) ? min : null;
  const b = Number.isFinite(max) ? max : null;
  if (a != null && b != null) return a === b ? `만 ${a}세` : `만 ${a}~${b}세`;
  if (a != null) return `만 ${a}세 이상`;
  if (b != null) return `만 ${b}세 이하`;
  return '';
}

/** 정원 문구 (숫자 또는 '그룹당 3명' 같은 텍스트 지원) */
export function capacityText(n) {
  if (n === null || n === undefined) return '제한 없음';
  const s = String(n).trim();
  if (!s) return '제한 없음';
  if (/^\d+$/.test(s)) {
    const v = Number(s);
    return v <= 0 ? '제한 없음' : `${v}명`;
  }
  return s;
}

/** D-day 문구 */
export function ddayText(d) {
  if (!Number.isFinite(d)) return '';
  if (d === 0) return 'D-day';
  return d > 0 ? `D-${d}` : `D+${-d}`;
}

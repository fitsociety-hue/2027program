/**
 * korean.js — 한글 줄바꿈 보정 · 고아 단어 방지 · 초성 검색 · 안전 마크다운
 */
const NBSP = '\u00A0';
const CHOSUNG = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];

/** HTML 이스케이프 */
export function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 마지막 두 어절을 묶어 한글 1글자(또는 짧은 1어절)만 다음 줄로 떨어지는 현상을 방지
 */
export function noOrphan(text, minTailChars = 4) {
  if (!text) return '';
  const words = String(text).trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return words[0] || '';
  if (words.length === 2) return words.join(NBSP);
  let tail = words.pop();
  while (words.length > 1 && tail.replace(/[^\p{L}\p{N}]/gu, '').length < minTailChars) {
    tail = words.pop() + NBSP + tail;
  }
  return words.join(' ') + ' ' + tail;
}

/**
 * 숫자+단위 덩어리를 nowrap 스팬으로 보호 (이미 이스케이프된 HTML 문자열에 적용)
 */
export function protectUnits(escapedHtml) {
  return String(escapedHtml || '').replace(
    /((?:만\s?)?\d+세?\s?[~\-–]\s?\d+세|만\s?\d+세(?:\s?(?:이상|이하))?|\d{4}년\s?\d{1,2}월\s?\d{1,2}일|\d{1,2}월\s?\d{1,2}일|\d{2,3}-\d{3,4}-\d{4}|주\s?\d+회|월\s?\d+만\s?원|총\s?\d+회|\d+명|\d+회)/g,
    '<span class="nowrap">$1</span>'
  );
}

/**
 * 안전한 텍스트 → 고아 방지 + 단위 보호 HTML
 */
export function safeKoreanHtml(text, minTailChars = 4) {
  return protectUnits(escapeHtml(noOrphan(text, minTailChars)));
}

/**
 * 제목의 '/' 수동 줄바꿈 처리: PC에서는 공백, 좁은 화면에서는 줄바꿈
 */
export function formatSlashTitle(text) {
  if (!text) return '';
  if (!text.includes('/')) return safeKoreanHtml(text);
  const parts = text.split('/').map(p => p.trim()).filter(Boolean);
  return parts.map(p => `<span class="nowrap">${escapeHtml(p)}</span>`).join(' ');
}

/**
 * 한글 문자열에서 초성 추출 (예: "미술교실" -> "ㅁㅅㄱㅅ")
 */
export function toChosung(str) {
  let out = '';
  for (const ch of String(str || '')) {
    const code = ch.charCodeAt(0);
    if (code >= 0xAC00 && code <= 0xD7A3) {
      out += CHOSUNG[Math.floor((code - 0xAC00) / 588)];
    } else {
      out += ch.toLowerCase();
    }
  }
  return out;
}

/** 초성만으로 이루어진 검색어인지 확인 */
export function isChosungQuery(q) {
  return /^[ㄱ-ㅎ\s]+$/.test(String(q || '').trim());
}

/**
 * 통합 한글 검색 (일반 부분일치 + 초성 일치)
 */
export function matchesKorean(haystack, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const hay = String(haystack || '').toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every(tok => {
    if (hay.includes(tok)) return true;
    if (isChosungQuery(tok)) {
      return toChosung(hay).replace(/\s+/g, '').includes(tok.replace(/\s+/g, ''));
    }
    return false;
  });
}

/**
 * 제한적 안전 마크다운 파서 (목록 `- `, 굵게 `**...**`, 줄바꿈만 허용)
 * XSS 방지를 위해 먼저 HTML을 완전 이스케이프한 뒤 허용 태그만 생성합니다.
 */
export function renderSafeContent(raw) {
  if (!raw) return '';
  const lines = String(raw).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let listItems = [];
  let paraLines = [];

  const fmtInline = (line) => {
    const esc = escapeHtml(noOrphan(line));
    const bolded = esc.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return protectUnits(bolded);
  };

  const flushList = () => {
    if (!listItems.length) return;
    blocks.push(`<ul>${listItems.map(li => `<li>${fmtInline(li)}</li>`).join('')}</ul>`);
    listItems = [];
  };
  const flushPara = () => {
    if (!paraLines.length) return;
    blocks.push(`<p>${paraLines.map(fmtInline).join('<br>')}</p>`);
    paraLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      flushPara();
      continue;
    }
    if (/^[-•·]\s+/.test(line)) {
      flushPara();
      listItems.push(line.replace(/^[-•·]\s+/, ''));
    } else {
      flushList();
      paraLines.push(line);
    }
  }
  flushList();
  flushPara();
  return blocks.join('');
}

/**
 * store.js — 필터 상태 ↔ URL 쿼리 동기화, 필터링, 정렬
 */
import { matchesKorean } from './utils/korean.js';

export const DEFAULT_FILTERS = Object.freeze({
  life: '',       // 생애주기 코드 (단일 또는 콤마)
  team: '',       // 팀 ID 또는 팀명
  target: '',     // 대상유형 코드
  age: '',        // 만 나이(숫자) 또는 연령대 코드('0-6','20s'...)
  q: '',          // 검색어
  open: false,    // 모집중만 보기
  sort: 'rec',    // rec | dday | new | name
});

const AGE_GROUP_RANGES = {
  '0-6': [0, 6],
  '7-12': [7, 12],
  '13-18': [13, 18],
  '20s': [20, 29],
  '30s': [30, 39],
  '40s': [40, 49],
  '50s': [50, 59],
  '60p': [60, 120],
};

/** URL 쿼리 → 필터 객체 */
export function readFiltersFromUrl(search = window.location.search) {
  const sp = new URLSearchParams(search);
  const sort = sp.get('sort') || 'rec';
  return {
    life: (sp.get('life') || '').trim(),
    team: (sp.get('team') || '').trim(),
    target: (sp.get('target') || '').trim(),
    age: (sp.get('age') || '').trim(),
    q: (sp.get('q') || '').trim(),
    open: sp.get('open') === '1' || sp.get('open') === 'true',
    sort: ['rec', 'dday', 'new', 'name'].includes(sort) ? sort : 'rec',
  };
}

/** 필터 객체 → URL 쿼리 문자열 */
export function buildQueryFromFilters(f) {
  const sp = new URLSearchParams();
  if (f.life) sp.set('life', f.life);
  if (f.team) sp.set('team', f.team);
  if (f.target) sp.set('target', f.target);
  if (f.age !== '' && f.age != null) sp.set('age', String(f.age));
  if (f.q) sp.set('q', f.q);
  if (f.open) sp.set('open', '1');
  if (f.sort && f.sort !== 'rec') sp.set('sort', f.sort);
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/** URL 히스토리 동기화 (페이지 새로고침 없이) */
export function syncFiltersToUrl(filters, { replace = true } = {}) {
  const q = buildQueryFromFilters(filters);
  const next = `${window.location.pathname}${q}`;
  if (next === `${window.location.pathname}${window.location.search}`) return;
  if (replace) history.replaceState(null, '', next);
  else history.pushState(null, '', next);
}

/** 연령 조건 겹침 판정 */
function matchesAge(program, ageFilter) {
  if (!ageFilter) return true;
  const pMin = Number.isFinite(Number(program.ageMin)) && program.ageMin !== '' && program.ageMin != null
    ? Number(program.ageMin) : 0;
  const pMax = Number.isFinite(Number(program.ageMax)) && program.ageMax !== '' && program.ageMax != null
    ? Number(program.ageMax) : 120;

  if (AGE_GROUP_RANGES[ageFilter]) {
    const [gMin, gMax] = AGE_GROUP_RANGES[ageFilter];
    return pMin <= gMax && pMax >= gMin;
  }
  const n = Number(ageFilter);
  if (Number.isFinite(n) && n >= 0 && n <= 120) {
    return n >= pMin && n <= pMax;
  }
  return true;
}

/** 상태 정렬 우선순위 */
const STATUS_RANK = {
  CLOSING_SOON: 1,
  OPEN: 2,
  ALWAYS: 3,
  UPCOMING: 4,
  ON_HOLD: 5,
  CLOSED: 6,
};

/** 카테고리 호환 매핑 (새 5개 카테고리 + 기존 7단계 코드 모두 매칭) */
const LIFE_EQUIV = {
  INFANT_CHILD:  ['INFANT_CHILD', 'INFANT', 'CHILD'],
  YOUTH_ADULT:   ['YOUTH_ADULT', 'YOUTH', 'YOUNG_ADULT'],
  MIDDLE_SENIOR: ['MIDDLE_SENIOR', 'MIDDLE', 'SENIOR'],
  ALL_AGE:       ['ALL_AGE', 'FAMILY'],
  COMMUNITY:     ['COMMUNITY'],
  INFANT:        ['INFANT', 'INFANT_CHILD'],
  CHILD:         ['CHILD', 'INFANT_CHILD'],
  YOUTH:         ['YOUTH', 'YOUTH_ADULT'],
  YOUNG_ADULT:   ['YOUNG_ADULT', 'YOUTH_ADULT'],
  MIDDLE:        ['MIDDLE', 'MIDDLE_SENIOR'],
  SENIOR:        ['SENIOR', 'MIDDLE_SENIOR'],
  FAMILY:        ['FAMILY', 'ALL_AGE'],
};

/** 프로그램 목록 필터링 + 정렬 */
export function filterAndSortPrograms(programs, filters, meta = null) {
  const list = Array.isArray(programs) ? programs : [];
  // 팀 필터는 ID(T01 등)가 들어와도 실제 팀명(예: 건강문화팀)으로 해석해 p.teamName과 정확히 비교
  let filterTeamName = String(filters.team || '').trim();
  if (filterTeamName && meta && Array.isArray(meta.teams)) {
    const hit = meta.teams.find(t => t.id === filterTeamName || t.name === filterTeamName);
    if (hit && hit.name) filterTeamName = hit.name;
  }

  const filtered = list.filter(p => {
    if (filters.life) {
      const lifeArr = Array.isArray(p.lifecycle) ? p.lifecycle : [];
      const accepted = LIFE_EQUIV[filters.life] || [filters.life];
      if (!lifeArr.some(code => accepted.includes(code))) return false;
    }
    if (filterTeamName) {
      const pName = String(p.teamName || p.team || '').trim();
      if (pName !== filterTeamName) return false;
    }
    if (filters.target) {
      const tArr = Array.isArray(p.targetTags) ? p.targetTags : [];
      if (!tArr.includes(filters.target) && !tArr.includes('ALL')) return false;
    }
    if (filters.age && !matchesAge(p, filters.age)) return false;
    if (filters.open) {
      if (!['OPEN', 'CLOSING_SOON', 'ALWAYS'].includes(p.displayStatus)) return false;
    }
    if (filters.q) {
      const hay = [p.name, p.nameShort, p.summary, p.content, p.easyText, p.target, p.teamName, p.location, p.schedule]
        .filter(Boolean).join(' ');
      if (!matchesKorean(hay, filters.q)) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (filters.sort === 'name') {
      return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
    }
    if (filters.sort === 'new') {
      return String(b.id || '').localeCompare(String(a.id || ''));
    }
    if (filters.sort === 'dday') {
      const aOpen = ['CLOSING_SOON', 'OPEN'].includes(a.displayStatus) && Number.isFinite(a.dday);
      const bOpen = ['CLOSING_SOON', 'OPEN'].includes(b.displayStatus) && Number.isFinite(b.dday);
      if (aOpen !== bOpen) return aOpen ? -1 : 1;
      if (aOpen && bOpen && a.dday !== b.dday) return a.dday - b.dday;
      return (STATUS_RANK[a.displayStatus] || 9) - (STATUS_RANK[b.displayStatus] || 9);
    }
    // 기본: 추천순 (featured -> 모집중/마감임박 -> sortOrder -> 이름)
    const af = a.featured ? 0 : 1;
    const bf = b.featured ? 0 : 1;
    if (af !== bf) return af - bf;
    const as = STATUS_RANK[a.displayStatus] || 9;
    const bs = STATUS_RANK[b.displayStatus] || 9;
    if (as !== bs) return as - bs;
    const ao = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : 9999;
    const bo = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 9999;
    if (ao !== bo) return ao - bo;
    return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
  });

  return sorted;
}

/** 적용된 필터 개수 계산 */
export function countActiveFilters(f) {
  let n = 0;
  if (f.life) n++;
  if (f.team) n++;
  if (f.target) n++;
  if (f.age) n++;
  if (f.open) n++;
  return n;
}

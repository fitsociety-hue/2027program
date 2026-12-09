/**
 * store.js — 필터 상태 ↔ URL 쿼리 동기화, 필터링, 정렬
 */
import { matchesKorean } from './utils/korean.js';

export const DEFAULT_FILTERS = Object.freeze({
  life: '',       // 카테고리(생애주기) 코드
  team: '',       // 팀 ID 또는 팀명
  target: '',     // 대상유형 코드
  age: '',        // 만 나이(숫자) 또는 연령대 코드
  q: '',          // 검색어
  status: '',     // 모집상태: '' | OPEN | UPCOMING | ALWAYS | CLOSED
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
  let status = (sp.get('status') || '').trim().toUpperCase();
  if (!status && (sp.get('open') === '1' || sp.get('open') === 'true')) {
    status = 'OPEN';
  }
  if (!['OPEN', 'UPCOMING', 'ALWAYS', 'CLOSED'].includes(status)) {
    status = '';
  }
  return {
    life: (sp.get('life') || '').trim(),
    team: (sp.get('team') || '').trim(),
    target: (sp.get('target') || '').trim(),
    age: (sp.get('age') || '').trim(),
    q: (sp.get('q') || '').trim(),
    status,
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
  if (f.status) sp.set('status', f.status);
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

/** 사업팀 ID·약칭·정식명칭을 모두 표준 팀명으로 정규화 */
const TEAM_ALIAS_MAP = {
  T01: '건강문화팀', '건강문화': '건강문화팀', '건강문화팀': '건강문화팀',
  T02: '성장지원팀', '성장지원': '성장지원팀', '성장지원팀': '성장지원팀',
  T03: '맞춤지원팀', '맞춤지원': '맞춤지원팀', '맞춤지원팀': '맞춤지원팀',
  T04: '지역연계팀', '지역연계': '지역연계팀', '지역연계팀': '지역연계팀',
  T05: '전략기획팀', '전략기획': '전략기획팀', '전략기획팀': '전략기획팀',
  T06: '미래경영팀', '미래경영': '미래경영팀', '미래경영팀': '미래경영팀',
};

export function resolveTeamName(raw, meta = null) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const compact = s.replace(/\s+/g, '');
  if (TEAM_ALIAS_MAP[compact.toUpperCase()]) return TEAM_ALIAS_MAP[compact.toUpperCase()];
  if (TEAM_ALIAS_MAP[compact]) return TEAM_ALIAS_MAP[compact];
  if (meta && Array.isArray(meta.teams)) {
    const hit = meta.teams.find(t => t.id === s || t.name === s || t.shortName === s);
    if (hit && hit.name) return hit.name;
  }
  return s;
}

/** 프로그램 목록 필터링 + 정렬 */
export function filterAndSortPrograms(programs, filters, meta = null) {
  const list = Array.isArray(programs) ? programs : [];
  const filterTeamName = resolveTeamName(filters.team, meta);

  const filtered = list.filter(p => {
    if (filters.life) {
      const lifeArr = Array.isArray(p.lifecycle) ? p.lifecycle : [];
      const accepted = LIFE_EQUIV[filters.life] || [filters.life];
      if (!lifeArr.some(code => accepted.includes(code))) return false;
    }
    if (filterTeamName) {
      const pName = resolveTeamName(p.teamName || p.team, meta);
      if (pName !== filterTeamName) return false;
    }
    if (filters.target) {
      const tArr = Array.isArray(p.targetTags) ? p.targetTags : [];
      if (!tArr.includes(filters.target) && !tArr.includes('ALL')) return false;
    }
    if (filters.age && !matchesAge(p, filters.age)) return false;
    if (filters.status) {
      const ds = p.displayStatus || p.recruitMode || 'UPCOMING';
      if (filters.status === 'OPEN') {
        if (!['OPEN', 'CLOSING_SOON'].includes(ds)) return false;
      } else if (filters.status === 'UPCOMING') {
        if (ds !== 'UPCOMING') return false;
      } else if (filters.status === 'ALWAYS') {
        if (ds !== 'ALWAYS') return false;
      } else if (filters.status === 'CLOSED') {
        if (!['CLOSED', 'ON_HOLD'].includes(ds)) return false;
      }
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
  if (f.status) n++;
  return n;
}

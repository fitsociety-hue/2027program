/**
 * api.js — 3계층 실시간 데이터 연동 클라이언트
 * [1계층: 정적 기본 카탈로그(data/programs.json)] + [2계층: 클라우드 DB(GAS Google Sheets)] + [3계층: 기기 미동기화 편집분]
 * 개인정보는 절대 localStorage에 저장하지 않으며, 공개 프로그램/메타 데이터만 캐시합니다.
 */
import { CONFIG } from './config.js';

const KEY_PROGRAMS = 'awl.programs.v1';
const KEY_META = 'awl.meta.v1';
const KEY_LOCAL_PROGRAMS = 'awl.local.programs.v1';
const KEY_LOCAL_DELETED = 'awl.local.deleted.v1';
const KEY_RESET_VER = 'awl.reset.ver';
const CURRENT_RESET_VER = '2027-cache-20261209-v3';

// 공개 API 캐시(KEY_PROGRAMS, KEY_META)만 1회 갱신하고, 관리자가 수정한 KEY_LOCAL_PROGRAMS는 절대 지우지 않음!
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(KEY_RESET_VER) !== CURRENT_RESET_VER) {
    localStorage.removeItem(KEY_PROGRAMS);
    localStorage.removeItem(KEY_META);
    localStorage.setItem(KEY_RESET_VER, CURRENT_RESET_VER);
  }
} catch { /* ignore */ }

const TEAM_CANONICAL = {
  T01: '건강문화팀', '건강문화': '건강문화팀', '건강문화팀': '건강문화팀',
  T02: '성장지원팀', '성장지원': '성장지원팀', '성장지원팀': '성장지원팀',
  T03: '맞춤지원팀', '맞춤지원': '맞춤지원팀', '맞춤지원팀': '맞춤지원팀',
  T04: '지역연계팀', '지역연계': '지역연계팀', '지역연계팀': '지역연계팀',
  T05: '전략기획팀', '전략기획': '전략기획팀', '전략기획팀': '전략기획팀',
  T06: '미래경영팀', '미래경영': '미래경영팀', '미래경영팀': '미래경영팀',
};

function normalizeTeamLabel(raw) {
  const s = String(raw || '').replace(/\s+/g, '').trim();
  if (!s) return '';
  return TEAM_CANONICAL[s.toUpperCase()] || TEAM_CANONICAL[s] || String(raw || '').trim();
}

/** 모든 중점/구분자(• · ㆍ ・ ∙ 등)를 인식해 5개 표준 카테고리로 정확히 분류 */
export function resolveCategoryCodes(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '-') return ['ALL_AGE'];
  const norm = s.replace(/[•·ㆍ・∙‧]/g, '·').replace(/\s+/g, '');
  const exact = {
    'INFANT_CHILD': 'INFANT_CHILD', '영유아·아동': 'INFANT_CHILD', '영유아아동': 'INFANT_CHILD', '영유아': 'INFANT_CHILD', '아동': 'INFANT_CHILD', 'INFANT': 'INFANT_CHILD', 'CHILD': 'INFANT_CHILD',
    'YOUTH_ADULT': 'YOUTH_ADULT', '청·장년': 'YOUTH_ADULT', '청장년': 'YOUTH_ADULT', '청소년': 'YOUTH_ADULT', '청년': 'YOUTH_ADULT', '장년': 'YOUTH_ADULT', '성인': 'YOUTH_ADULT', 'YOUTH': 'YOUTH_ADULT', 'YOUNG_ADULT': 'YOUTH_ADULT',
    'MIDDLE_SENIOR': 'MIDDLE_SENIOR', '중·고령': 'MIDDLE_SENIOR', '중고령': 'MIDDLE_SENIOR', '중장년': 'MIDDLE_SENIOR', '고령': 'MIDDLE_SENIOR', '어르신': 'MIDDLE_SENIOR', '노인': 'MIDDLE_SENIOR', 'MIDDLE': 'MIDDLE_SENIOR', 'SENIOR': 'MIDDLE_SENIOR',
    'ALL_AGE': 'ALL_AGE', '전연령': 'ALL_AGE', '전생애': 'ALL_AGE', '가족·전생애': 'ALL_AGE', '가족': 'ALL_AGE', '전체': 'ALL_AGE', 'FAMILY': 'ALL_AGE',
    'COMMUNITY': 'COMMUNITY', '지역사회': 'COMMUNITY', '지역주민': 'COMMUNITY',
  };
  if (exact[norm]) return [exact[norm]];

  const out = [];
  if (/지역사회|지역주민|지역/.test(norm)) out.push('COMMUNITY');
  if (/영유아|아동|초등|유아/.test(norm)) out.push('INFANT_CHILD');
  if (/청·?장년|청소년|청년|성인/.test(norm) && !/중장년/.test(norm)) out.push('YOUTH_ADULT');
  if (/중·?고령|중장년|고령|어르신|노인/.test(norm)) out.push('MIDDLE_SENIOR');
  if (/전연령|전생애|가족|전체/.test(norm)) out.push('ALL_AGE');
  return out.length ? out : ['ALL_AGE'];
}

function normalizeProgramRecord(p) {
  if (!p || typeof p !== 'object') return p;
  const fixedLife = p.lifecycleRaw
    ? resolveCategoryCodes(p.lifecycleRaw)
    : (Array.isArray(p.lifecycle) && p.lifecycle.length
      ? p.lifecycle.flatMap(c => resolveCategoryCodes(c))
      : resolveCategoryCodes(p.lifecycle || ''));
  const uniqueLife = Array.from(new Set(fixedLife));
  const canonTeam = normalizeTeamLabel(p.teamName || p.team);
  const mode = String(p.recruitMode || p.displayStatus || 'UPCOMING').toUpperCase();

  const base = {
    ...p,
    lifecycle: uniqueLife.length ? uniqueLife : ['ALL_AGE'],
    teamName: canonTeam || p.teamName || '',
  };

  if (mode === 'CLOSING_SOON') {
    return { ...base, displayStatus: 'CLOSING_SOON', canApply: p.canApply !== false, applyBlockedReason: p.applyBlockedReason || '' };
  }
  if (mode === 'OPEN') {
    return { ...base, recruitMode: 'OPEN', displayStatus: 'OPEN', canApply: true, applyBlockedReason: '' };
  }
  if (mode === 'ALWAYS') {
    return { ...base, recruitMode: 'ALWAYS', displayStatus: 'ALWAYS', canApply: true, applyBlockedReason: '' };
  }
  if (mode === 'ON_HOLD') {
    return { ...base, displayStatus: 'ON_HOLD', canApply: false, applyBlockedReason: p.applyBlockedReason || '잠시 접수를 중단했어요' };
  }
  if (mode === 'CLOSED') {
    return { ...base, recruitMode: 'CLOSED', displayStatus: 'CLOSED', canApply: false, applyBlockedReason: p.applyBlockedReason || '모집이 완료되었어요' };
  }
  return { ...base, recruitMode: 'UPCOMING', displayStatus: 'UPCOMING', canApply: false, applyBlockedReason: p.applyBlockedReason || '모집 예정이에요' };
}

function readLocalAdminPrograms() {
  try {
    const raw = localStorage.getItem(KEY_LOCAL_PROGRAMS);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map(normalizeProgramRecord) : [];
  } catch {
    return [];
  }
}

function readLocalDeletedSet() {
  try {
    const raw = localStorage.getItem(KEY_LOCAL_DELETED);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function normMatchKey(p) {
  const n = String(p.name || '').replace(/\s+/g, '').toLowerCase();
  const t = normalizeTeamLabel(p.teamName || p.team).replace(/\s+/g, '').toLowerCase();
  const life0 = (Array.isArray(p.lifecycle) && p.lifecycle[0])
    ? p.lifecycle[0]
    : resolveCategoryCodes(p.lifecycleRaw || p.lifecycle || '')[0];
  return `${n}||${t}||${life0}`;
}

/** [1계층: 정적 기본 카탈로그] + [2계층: 클라우드 시트 실시간 데이터] 유기적 병합 */
function mergeBaseAndCloud(baseList, cloudList, cloudDeletedIds = []) {
  const base = (Array.isArray(baseList) ? baseList : []).map(normalizeProgramRecord);
  const cloud = (Array.isArray(cloudList) ? cloudList : []).map(normalizeProgramRecord);
  const delSet = new Set(Array.isArray(cloudDeletedIds) ? cloudDeletedIds : []);

  if (!cloud.length && !delSet.size) return base;
  if (!base.length) return cloud.filter(c => !delSet.has(c.id));

  const cloudById = new Map();
  const cloudByKey = new Map();
  for (const c of cloud) {
    if (c.id) cloudById.set(c.id, c);
    cloudByKey.set(normMatchKey(c), c);
  }

  const usedCloudIds = new Set();
  const out = [];
  for (const bp of base) {
    if (delSet.has(bp.id)) continue;
    const hit = cloudById.get(bp.id) || cloudByKey.get(normMatchKey(bp));
    if (hit) {
      if (hit.id) usedCloudIds.add(hit.id);
      out.push(normalizeProgramRecord({ ...bp, ...hit, id: hit.id || bp.id }));
    } else {
      out.push(bp);
    }
  }
  for (const c of cloud) {
    if (c.id && usedCloudIds.has(c.id)) continue;
    if (delSet.has(c.id)) continue;
    out.push(c);
  }
  return out;
}

/** [1+2계층 서버 목록] 위에 [3계층: 이 브라우저의 최신/미동기화 변경분] 병합 (다른 기기의 더 최신 클라우드 변경분은 자동 수용!) */
function mergeWithLocal(serverList) {
  const normalizedServer = (Array.isArray(serverList) ? serverList : []).map(normalizeProgramRecord);
  const local = readLocalAdminPrograms();
  const deleted = readLocalDeletedSet();
  if (!local.length && !deleted.size) return normalizedServer;

  const localById = new Map();
  const localByKey = new Map();
  for (const item of local) {
    if (item.id) localById.set(item.id, item);
    localByKey.set(normMatchKey(item), item);
  }

  const usedLocalIds = new Set();
  const out = [];
  for (const sp of normalizedServer) {
    if (deleted.has(sp.id) || deleted.has(normMatchKey(sp))) continue;
    const lv = localById.get(sp.id) || localByKey.get(normMatchKey(sp));
    if (lv) {
      usedLocalIds.add(lv.id);
      // 로컬 항목이 미동기화(dirty) 상태이거나 서버보다 최신 수정시각일 때만 로컬 우선, 다른 기기에서 클라우드가 더 최신으로 바뀌었으면 클라우드 우선!
      const serverNewer = !lv.dirty && sp.updatedAt && lv.updatedAt && String(sp.updatedAt) > String(lv.updatedAt);
      const merged = serverNewer
        ? normalizeProgramRecord({ ...lv, ...sp, id: sp.id, dirty: false })
        : normalizeProgramRecord({ ...sp, ...lv, id: sp.id });
      out.push(merged);
    } else {
      out.push(sp);
    }
  }
  for (const item of local) {
    if (usedLocalIds.has(item.id)) continue;
    if (deleted.has(item.id) || deleted.has(normMatchKey(item))) continue;
    // 신규 로컬 추가 항목만 반영
    if (item.dirty || item.localAdded || !normalizedServer.length) {
      out.push(item);
    }
  }
  return out;
}

let fallbackMetaPromise = null;
let fallbackProgramsPromise = null;
let inflightPrograms = null;
let inflightMeta = null;

function readCache(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (Date.now() - (parsed.savedAt || 0) > CONFIG.CACHE_MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...value, savedAt: Date.now() }));
  } catch { /* ignore */ }
}

function getApiEndpoints() {
  return Array.from(new Set(
    [CONFIG.ADMIN_URL, CONFIG.API_BASE]
      .map(u => String(u || '').trim())
      .filter(Boolean)
  ));
}

async function request(url, init = {}, { timeout = 8000, retries = 0 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { redirect: 'follow', cache: 'no-store', ...init, signal: ctrl.signal });
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw Object.assign(new Error('서버 응답을 읽을 수 없습니다.'), { code: 'BAD_RESPONSE' });
      }
      if (!json || json.ok !== true) {
        const msg = (json && json.error && (json.error.message || json.error)) || '요청을 처리하지 못했어요.';
        const code = (json && json.error && json.error.code) || 'SERVER';
        throw Object.assign(new Error(String(msg)), { code });
      }
      return json.data;
    } catch (err) {
      lastErr = err;
      if (i === retries || (err && err.code && err.code !== 'SERVER')) {
        throw err;
      }
      await new Promise(r => setTimeout(r, 600 * (i + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

function racePublicGet(querySuffix, opts = { timeout: 8000, retries: 0 }) {
  const bases = getApiEndpoints();
  if (!bases.length) return Promise.reject(Object.assign(new Error('API 주소가 설정되지 않았습니다.'), { code: 'NO_API' }));

  const sep = querySuffix.includes('?') ? '&' : '?';
  const bustedSuffix = `${querySuffix}${sep}_t=${Date.now()}`;

  return new Promise((resolve, reject) => {
    let pending = bases.length;
    let settled = false;
    let firstBusinessErr = null;
    let lastErr = null;

    bases.forEach(base => {
      request(`${base}${bustedSuffix}`, {}, opts)
        .then(data => {
          if (!settled) {
            settled = true;
            resolve(data);
          }
        })
        .catch(err => {
          if (err && err.code && err.code !== 'BAD_RESPONSE' && err.code !== 'SERVER' && !firstBusinessErr) {
            firstBusinessErr = err;
          }
          lastErr = err;
          pending -= 1;
          if (pending === 0 && !settled) {
            settled = true;
            reject(firstBusinessErr || lastErr);
          }
        });
    });
  });
}

export async function loadFallbackMeta() {
  if (!fallbackMetaPromise) {
    fallbackMetaPromise = fetch('data/fallback-meta.json')
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return fallbackMetaPromise;
}

export async function loadFallbackPrograms({ bustCache = false } = {}) {
  if (bustCache) fallbackProgramsPromise = null;
  if (!fallbackProgramsPromise) {
    const url = bustCache ? `data/programs.json?_t=${Date.now()}` : 'data/programs.json';
    fallbackProgramsPromise = fetch(url, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(json => ({
        version: Number(json && json.version) || 0,
        updatedAt: String((json && json.updatedAt) || ''),
        programs: Array.isArray(json && json.programs) ? json.programs.map(normalizeProgramRecord) : [],
      }))
      .catch(() => ({ version: 0, updatedAt: '', programs: [] }));
  }
  return fallbackProgramsPromise;
}

export async function getMeta({ onUpdate, force = false } = {}) {
  const cached = readCache(KEY_META);
  const fallback = await loadFallbackMeta();
  const initial = (cached && cached.data) || fallback;

  const isFresh = CONFIG.REVALIDATE_MS > 0 && cached && (Date.now() - cached.savedAt < CONFIG.REVALIDATE_MS);
  if (!force && isFresh && initial) return initial;

  const fetcher = () => {
    if (!inflightMeta) {
      inflightMeta = racePublicGet('?action=meta', { timeout: 8000, retries: 0 })
        .then(data => {
          const merged = { ...(fallback || {}), ...(data || {}) };
          writeCache(KEY_META, { data: merged });
          return merged;
        })
        .finally(() => { inflightMeta = null; });
    }
    return inflightMeta;
  };

  if (initial && !force) {
    fetcher().then(fresh => { if (fresh && onUpdate) onUpdate(fresh); }).catch(() => {});
    return initial;
  }

  try {
    return await fetcher();
  } catch {
    return initial;
  }
}

function computeSignature(list) {
  return (Array.isArray(list) ? list : [])
    .map(p => `${p.id}:${p.displayStatus || p.recruitMode}:${p.name}:${p.updatedAt || ''}`)
    .join('|');
}

/**
 * 전체 공개 프로그램 목록 가져오기 (0.02초 즉시 렌더링 + 3계층 실시간 백그라운드 동기화)
 */
export async function getPrograms({ onUpdate, force = false } = {}) {
  if (force) fallbackProgramsPromise = null;
  const cached = readCache(KEY_PROGRAMS);
  const hasCached = !!(cached && Array.isArray(cached.programs) && cached.programs.length > 0);

  let fastInitialList = hasCached ? cached.programs : null;
  let fastVer = hasCached ? (cached.version || 0) : 0;
  if (!fastInitialList && !force) {
    const fbFast = await loadFallbackPrograms({ bustCache: false });
    if (fbFast.programs.length) {
      fastInitialList = fbFast.programs;
      fastVer = fbFast.version || 1;
      writeCache(KEY_PROGRAMS, { version: fastVer, programs: fastInitialList });
    }
  }

  const initialMerged = fastInitialList ? mergeWithLocal(fastInitialList) : null;
  const initialSig = initialMerged ? computeSignature(initialMerged) : '';

  const fetchLatest = (baselineSig) => {
    if (!inflightPrograms) {
      inflightPrograms = (async () => {
        const fb = await loadFallbackPrograms({ bustCache: true });
        try {
          const cloudData = await racePublicGet('?action=programs&v=0', { timeout: 8000, retries: 0 });
          const cloudList = Array.isArray(cloudData && cloudData.programs) ? cloudData.programs : [];
          const cloudDel = Array.isArray(cloudData && cloudData.deletedIds) ? cloudData.deletedIds : [];
          const serverCombined = mergeBaseAndCloud(fb.programs, cloudList, cloudDel);
          const ver = Math.max(Number(cloudData && cloudData.version) || 0, fb.version || 0);
          if (serverCombined.length) {
            writeCache(KEY_PROGRAMS, { version: ver, programs: serverCombined });
          }
          const finalPrograms = mergeWithLocal(serverCombined);
          return {
            programs: finalPrograms,
            version: ver,
            fromCache: false,
            cloudActive: true,
            changed: computeSignature(finalPrograms) !== baselineSig,
          };
        } catch {
          if (fb.programs.length) {
            writeCache(KEY_PROGRAMS, { version: fb.version || 1, programs: fb.programs });
          }
          const finalPrograms = mergeWithLocal(fb.programs);
          return {
            programs: finalPrograms,
            version: fb.version || 0,
            fromCache: true,
            fallback: true,
            cloudActive: false,
            changed: computeSignature(finalPrograms) !== baselineSig,
          };
        }
      })().finally(() => { inflightPrograms = null; });
    }
    return inflightPrograms;
  };

  if (initialMerged && !force) {
    fetchLatest(initialSig)
      .then(res => {
        if (res && res.changed && onUpdate) onUpdate(res);
      })
      .catch(() => {});
    return { programs: initialMerged, version: fastVer, fromCache: true };
  }

  return await fetchLatest(initialSig);
}

/** 단건 프로그램 조회 (3계층 병합 결과에서 우선 조회하여 목록·상세·신청 상태 100% 일치 보장) */
export async function getProgramById(id, { onUpdate } = {}) {
  const cleanId = String(id || '').trim();
  if (!cleanId) throw Object.assign(new Error('프로그램 정보가 없어요.'), { code: 'NOT_FOUND' });

  if (readLocalDeletedSet().has(cleanId)) {
    throw Object.assign(new Error('삭제된 프로그램이에요.'), { code: 'NOT_FOUND' });
  }

  const res = await getPrograms({
    onUpdate: (fresh) => {
      if (!onUpdate || !fresh || !Array.isArray(fresh.programs)) return;
      const updatedHit = fresh.programs.find(p => p.id === cleanId);
      if (updatedHit) onUpdate(updatedHit);
    },
  });
  const hit = (res.programs || []).find(p => p.id === cleanId);
  if (hit) return hit;

  throw Object.assign(new Error('프로그램을 찾을 수 없어요.'), { code: 'NOT_FOUND' });
}

export function prefetchPrograms() {
  getPrograms().catch(() => {});
}

/** 탭 복귀(모바일 화면 켜짐/탭 전환) 및 다른 탭 편집(storage) 시 실시간 자동 갱신 구독 */
export function subscribeProgramSync(onRefresh) {
  if (typeof window === 'undefined' || typeof onRefresh !== 'function') return;
  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > 1500) {
      lastCheck = Date.now();
      onRefresh();
    }
  });
  window.addEventListener('storage', (e) => {
    if (!e.key || e.key === KEY_LOCAL_PROGRAMS || e.key === KEY_LOCAL_DELETED || e.key === KEY_PROGRAMS) {
      onRefresh();
    }
  });
}

export async function submitApplication(payload, hp, t0) {
  const bases = getApiEndpoints();
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'apply', payload, hp: hp || '', t0 }),
  };
  let lastErr = null;
  for (let i = 0; i < bases.length; i++) {
    try {
      return await request(bases[i], init, { retries: 0, timeout: 20000 });
    } catch (err) {
      lastErr = err;
      const isEndpointUnusable = !err || err.code === 'BAD_RESPONSE' || err.name === 'TypeError' || err.name === 'AbortError';
      if (!isEndpointUnusable) throw err;
    }
  }
  throw lastErr || new Error('신청 서버에 연결하지 못했습니다.');
}

export function clearApiCache() {
  fallbackProgramsPromise = null;
  try {
    localStorage.removeItem(KEY_PROGRAMS);
    localStorage.removeItem(KEY_META);
  } catch { /* ignore */ }
}

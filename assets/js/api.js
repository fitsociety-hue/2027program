/**
 * api.js — GAS 공개 API 클라이언트 + 클라우드 우선 실시간 SWR + 변경분(Sparse Patch) 병합 + 정적 JSON 안전망
 * 개인정보는 절대 localStorage에 저장하지 않으며, 공개 프로그램/메타 데이터만 캐시합니다.
 */
import { CONFIG } from './config.js';

const KEY_PROGRAMS = 'awl.programs.v1';
const KEY_META = 'awl.meta.v1';
const KEY_LEGACY_LOCAL_PROGRAMS = 'awl.local.programs.v1';
const KEY_LOCAL_PATCHES = 'awl.local.patches.v3';
const KEY_LOCAL_DELETED = 'awl.local.deleted.v1';
const KEY_CUSTOM_GAS_URL = 'awl.custom.gas.url.v1';
const KEY_RESET_VER = 'awl.reset.ver';
const KEY_API_COOLDOWN = 'awl.api.cooldown.v1';

const API_COOLDOWN_MS = 15000; // 원격 GAS 미응답 시 15초간만 재요청 생략 (빠른 페이지 이동 + 배포 직후 신속 복구)
const MIN_RECHECK_MS = 1500;   // 동일 세션 내 즉시 백그라운드 최신 버전 재검증 기준 (1.5초)
const CURRENT_RESET_VER = '2027-sync-20261214-v4';

// 구버전 전체 배열 로컬 덤프 및 오래된 캐시를 1회 정리해 PC·모바일 모두 신규 통합 GAS 서버(v4)로 즉시 연결
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(KEY_RESET_VER) !== CURRENT_RESET_VER) {
    localStorage.removeItem(KEY_LEGACY_LOCAL_PROGRAMS);
    localStorage.removeItem(KEY_LOCAL_DELETED);
    localStorage.removeItem(KEY_CUSTOM_GAS_URL);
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

export function normalizeProgramRecord(p) {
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

export function normMatchKey(p) {
  const n = String(p.name || '').replace(/\s+/g, '').toLowerCase();
  const t = normalizeTeamLabel(p.teamName || p.team).replace(/\s+/g, '').toLowerCase();
  const life0 = (Array.isArray(p.lifecycle) && p.lifecycle[0])
    ? p.lifecycle[0]
    : resolveCategoryCodes(p.lifecycleRaw || p.lifecycle || '')[0];
  return `${n}||${t}||${life0}`;
}

/* ==================== 미동기화 로컬 변경분(Sparse Patch) 관리 ==================== */
export function readLocalPendingPatches() {
  try {
    const raw = localStorage.getItem(KEY_LOCAL_PATCHES);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map(normalizeProgramRecord) : [];
  } catch {
    return [];
  }
}

function writeLocalPendingPatches(list) {
  try {
    if (!list || !list.length) localStorage.removeItem(KEY_LOCAL_PATCHES);
    else localStorage.setItem(KEY_LOCAL_PATCHES, JSON.stringify(list));
  } catch { /* ignore */ }
}

export function saveLocalPendingPatch(prog) {
  if (!prog) return;
  saveLocalPendingPatches([prog]);
}

export function saveLocalPendingPatches(progs) {
  if (!Array.isArray(progs) || !progs.length) return;
  const cur = readLocalPendingPatches();
  const byId = new Map();
  const byKey = new Map();
  cur.forEach((item, idx) => {
    if (item.id) byId.set(item.id, idx);
    byKey.set(normMatchKey(item), idx);
  });
  for (const rawItem of progs) {
    const item = normalizeProgramRecord(rawItem);
    const k = normMatchKey(item);
    const hitIdx = (item.id && byId.has(item.id)) ? byId.get(item.id) : (byKey.has(k) ? byKey.get(k) : -1);
    if (hitIdx >= 0) {
      cur[hitIdx] = item;
    } else {
      const nextIdx = cur.length;
      cur.push(item);
      if (item.id) byId.set(item.id, nextIdx);
      byKey.set(k, nextIdx);
    }
  }
  writeLocalPendingPatches(cur);
}

export function removeLocalPendingPatch(id, matchKey = '') {
  const cur = readLocalPendingPatches();
  if (!cur.length) return;
  const next = cur.filter(item => {
    if (id && item.id === id) return false;
    if (matchKey && normMatchKey(item) === matchKey) return false;
    return true;
  });
  writeLocalPendingPatches(next);
}

export function readLocalDeletedSet() {
  try {
    const raw = localStorage.getItem(KEY_LOCAL_DELETED);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function saveLocalDeletedSet(set) {
  try {
    const arr = Array.from(set || []);
    if (!arr.length) localStorage.removeItem(KEY_LOCAL_DELETED);
    else localStorage.setItem(KEY_LOCAL_DELETED, JSON.stringify(arr));
  } catch { /* ignore */ }
}

export function clearAllLocalPending() {
  try {
    localStorage.removeItem(KEY_LOCAL_PATCHES);
    localStorage.removeItem(KEY_LOCAL_DELETED);
    localStorage.removeItem(KEY_LEGACY_LOCAL_PROGRAMS);
  } catch { /* ignore */ }
}

export function countLocalPending() {
  return readLocalPendingPatches().length + readLocalDeletedSet().size;
}

/* ==================== 커스텀 GAS 엔드포인트(새 배포 URL 교체 지원) ==================== */
export function getCustomGasUrl() {
  try {
    return String(localStorage.getItem(KEY_CUSTOM_GAS_URL) || '').trim();
  } catch {
    return '';
  }
}

export function setCustomGasUrl(url) {
  const clean = String(url || '').trim();
  try {
    if (!clean) localStorage.removeItem(KEY_CUSTOM_GAS_URL);
    else localStorage.setItem(KEY_CUSTOM_GAS_URL, clean);
  } catch { /* ignore */ }
  clearApiCache();
}

function mergeWithLocal(serverList) {
  const normalizedServer = (Array.isArray(serverList) ? serverList : []).map(normalizeProgramRecord);
  const local = readLocalPendingPatches();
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
    const override = localById.get(sp.id) || localByKey.get(normMatchKey(sp));
    if (override) {
      usedLocalIds.add(override.id);
      out.push(normalizeProgramRecord({ ...sp, ...override, id: sp.id }));
    } else {
      out.push(sp);
    }
  }
  for (const item of local) {
    if (usedLocalIds.has(item.id)) continue;
    if (deleted.has(item.id) || deleted.has(normMatchKey(item))) continue;
    out.push(item);
  }
  return out;
}

function catalogDigest(list) {
  if (!Array.isArray(list)) return '';
  return list.map(p => `${p.id}:${p.displayStatus || p.recruitMode}:${p.name}:${p.schedule || ''}:${p.capacity || ''}`).join('|');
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
  } catch {
    // 스토리지 가득 참/프라이빗 모드 무시
  }
}

export function getApiEndpoints() {
  const custom = getCustomGasUrl();
  return Array.from(new Set(
    [custom, CONFIG.ADMIN_URL, CONFIG.API_BASE]
      .map(u => String(u || '').trim())
      .filter(Boolean)
  ));
}

async function request(url, init = {}, { timeout = 9000, retries = 0 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { cache: 'no-store', redirect: 'follow', ...init, signal: ctrl.signal });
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

function isRemoteInCooldown() {
  try {
    const until = Number(sessionStorage.getItem(KEY_API_COOLDOWN) || 0);
    return until > Date.now();
  } catch {
    return false;
  }
}

function markRemoteCooldown() {
  try {
    sessionStorage.setItem(KEY_API_COOLDOWN, String(Date.now() + API_COOLDOWN_MS));
  } catch { /* ignore */ }
}

function clearRemoteCooldown() {
  try {
    sessionStorage.removeItem(KEY_API_COOLDOWN);
  } catch { /* ignore */ }
}

/** 여러 공개 API 엔드포인트(커스텀 URL, ADMIN_URL, API_BASE) 중 가장 먼저 정상 JSON 응답을 주는 쪽을 즉시 채택 */
function racePublicGet(querySuffix, opts = { timeout: 8000, retries: 0 }, { bypassCooldown = false } = {}) {
  const bases = getApiEndpoints();
  if (!bases.length) return Promise.reject(Object.assign(new Error('API 주소가 설정되지 않았습니다.'), { code: 'NO_API' }));
  if (!bypassCooldown && isRemoteInCooldown()) {
    return Promise.reject(Object.assign(new Error('원격 API 일시 대기 중'), { code: 'COOLDOWN' }));
  }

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
          clearRemoteCooldown();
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
            if (!firstBusinessErr) markRemoteCooldown();
            reject(firstBusinessErr || lastErr);
          }
        });
    });
  });
}

/** 로컬 폴백 메타(API 장애 시에도 모바일/PC UI가 절대 깨지지 않도록) */
export async function loadFallbackMeta() {
  if (!fallbackMetaPromise) {
    fallbackMetaPromise = fetch('data/fallback-meta.json')
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return fallbackMetaPromise;
}

/** 정적 폴백 프로그램 목록(data/programs.json) */
export async function loadFallbackPrograms({ bustCache = false } = {}) {
  if (bustCache) fallbackProgramsPromise = null;
  if (!fallbackProgramsPromise) {
    const url = bustCache ? `data/programs.json?v=${Date.now()}` : 'data/programs.json';
    fallbackProgramsPromise = fetch(url, { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : null))
      .then(json => ({
        version: Number(json && json.version) || 0,
        programs: Array.isArray(json && json.programs) ? json.programs.map(normalizeProgramRecord) : [],
      }))
      .catch(() => ({ version: 0, programs: [] }));
  }
  return fallbackProgramsPromise;
}

/** 공개 메타 정보 가져오기 (SWR) */
export async function getMeta({ onUpdate, force = false } = {}) {
  const cached = readCache(KEY_META);
  const fallback = await loadFallbackMeta();
  const initial = (cached && cached.data) || fallback;

  const isFresh = cached && (Date.now() - cached.savedAt < CONFIG.REVALIDATE_MS);
  if (!force && isFresh && initial) return initial;

  const fetcher = () => {
    if (!inflightMeta) {
      inflightMeta = racePublicGet('?action=meta', { timeout: 8000, retries: 0 }, { bypassCooldown: force })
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

/**
 * 전체 공개 프로그램 목록 가져오기 (즉시 캐시 표시 + 실시간 클라우드/정적 백그라운드 재검증)
 * - 클라우드(GAS)에 등록된 최신 상태가 있으면 최우선으로 반영해 PC·모바일이 실시간 통합 운영됩니다.
 * - 캐시가 있어도 1.5초 이상 지났으면 항상 서버/정적 버전을 재확인하여 모집상태 변경이 즉시 반영됩니다.
 */
export async function getPrograms({ onUpdate, force = false } = {}) {
  if (force) fallbackProgramsPromise = null;
  const cached = readCache(KEY_PROGRAMS);
  const hasCached = !!(cached && Array.isArray(cached.programs) && cached.programs.length > 0);
  const prevMerged = hasCached ? mergeWithLocal(cached.programs) : null;
  const prevSig = prevMerged ? catalogDigest(prevMerged) : '';

  const fetchLatest = () => {
    if (!inflightPrograms) {
      const v = force ? 0 : (cached && cached.version ? cached.version : 0);
      inflightPrograms = racePublicGet(`?action=programs&v=${v}`, { timeout: 9000, retries: 0 }, { bypassCooldown: force })
        .then(async (data) => {
          if (data && data.notModified && hasCached) {
            writeCache(KEY_PROGRAMS, { version: cached.version, programs: cached.programs, source: 'cloud' });
            return { programs: mergeWithLocal(cached.programs), version: cached.version, fromCache: true, notModified: true, source: 'cloud' };
          }
          let list = Array.isArray(data && data.programs) ? data.programs : [];
          let ver = Number(data && data.version) || 0;
          let source = 'cloud';
          if (!list.length) {
            const fb = await loadFallbackPrograms({ bustCache: true });
            if (fb.programs.length) {
              list = fb.programs;
              ver = fb.version || ver;
              source = 'static';
            }
          }
          if (list.length) writeCache(KEY_PROGRAMS, { version: ver, programs: list, source });
          return { programs: mergeWithLocal(list), version: ver, fromCache: false, source };
        })
        .catch(async () => {
          // 클라우드 연결 일시 실패 시: 이미 클라우드에서 받은 최신 캐시가 있으면 정적 파일로 덮어쓰지 않고 보존!
          if (hasCached && cached.source === 'cloud' && !force) {
            return {
              programs: prevMerged,
              version: cached.version || 0,
              fromCache: true,
              notModified: true,
              source: 'cloud-cache',
            };
          }
          const fb = await loadFallbackPrograms({ bustCache: true });
          const nextMerged = mergeWithLocal(fb.programs);
          const sameData = hasCached && catalogDigest(nextMerged) === prevSig;
          if (fb.programs.length) {
            writeCache(KEY_PROGRAMS, { version: fb.version || 1, programs: fb.programs, source: 'static' });
          }
          return {
            programs: nextMerged,
            version: fb.version || 0,
            fromCache: true,
            fallback: true,
            notModified: Boolean(sameData),
            source: 'static',
          };
        })
        .finally(() => { inflightPrograms = null; });
    }
    return inflightPrograms;
  };

  if (hasCached && !force) {
    fetchLatest()
      .then(res => {
        if (!res || !onUpdate) return;
        if (!res.notModified || catalogDigest(res.programs) !== prevSig) {
          onUpdate(res);
        }
      })
      .catch(() => {});
    return { programs: prevMerged, version: cached.version || 0, fromCache: true };
  }

  return await fetchLatest();
}

/** 단건 프로그램 조회 (로컬 변경분 → 캐시 즉시 반환 + 서버 최신 상태 백그라운드 갱신 → 정적 programs.json 폴백) */
export async function getProgramById(id, { onUpdate } = {}) {
  const cleanId = String(id || '').trim();
  if (!cleanId) throw Object.assign(new Error('프로그램 정보가 없어요.'), { code: 'NOT_FOUND' });

  if (readLocalDeletedSet().has(cleanId)) {
    throw Object.assign(new Error('삭제된 프로그램이에요.'), { code: 'NOT_FOUND' });
  }
  const localHit = readLocalPendingPatches().find(p => p.id === cleanId);

  const cached = readCache(KEY_PROGRAMS);
  const cachedHit = cached && Array.isArray(cached.programs)
    ? cached.programs.map(normalizeProgramRecord).find(p => p.id === cleanId)
    : null;
  const initialHit = localHit || cachedHit;

  const fetchOne = () => racePublicGet(`?action=program&id=${encodeURIComponent(cleanId)}`, { timeout: 9000, retries: 0 })
    .then(fresh => {
      const norm = normalizeProgramRecord(fresh);
      const pendingOverride = readLocalPendingPatches().find(p => p.id === cleanId);
      return pendingOverride ? normalizeProgramRecord({ ...norm, ...pendingOverride, id: cleanId }) : norm;
    });

  if (initialHit) {
    fetchOne()
      .then(fresh => {
        if (fresh && onUpdate && catalogDigest([fresh]) !== catalogDigest([initialHit])) {
          onUpdate(fresh);
        }
      })
      .catch(() => {});
    return initialHit;
  }

  try {
    return await fetchOne();
  } catch (err) {
    const fb = await loadFallbackPrograms();
    const fbHit = fb.programs.find(p => p.id === cleanId);
    if (fbHit) return fbHit;
    if (err && err.code === 'NOT_FOUND') throw err;
    throw Object.assign(new Error('프로그램을 찾을 수 없어요.'), { code: 'NOT_FOUND' });
  }
}

/** 홈 등에서 목록 데이터를 백그라운드로 미리 받아두기 */
export function prefetchPrograms() {
  getPrograms().catch(() => {});
}

/** 프로그램 참여 희망 신청 전송 (POST text/plain — 활성 통합 GAS로 자동 전환, 중복 전송 없음, 친절한 한국어 오류 변환) */
export async function submitApplication(payload, hp, elapsedMs) {
  const bases = getApiEndpoints();
  if (!bases.length) {
    throw Object.assign(
      new Error('온라인 접수 서버 주소가 아직 연결되지 않았습니다. 전화로 문의해 주세요.'),
      { code: 'ENDPOINT_UNAVAILABLE' }
    );
  }
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'apply',
      payload,
      hp: hp || '',
      elapsedMs: Math.max(0, Number(elapsedMs) || 0),
    }),
  };
  let lastErr = null;
  for (let i = 0; i < bases.length; i++) {
    try {
      return await request(bases[i], init, { retries: 0, timeout: 22000 });
    } catch (err) {
      lastErr = err;
      const isEndpointUnusable = !err || err.code === 'BAD_RESPONSE' || err.name === 'TypeError' || err.name === 'AbortError';
      if (!isEndpointUnusable) throw err;
    }
  }
  if (lastErr && lastErr.name === 'AbortError') {
    throw Object.assign(
      new Error('응답 시간이 초과되었어요. 네트워크 상태를 확인하고 다시 시도해 주세요.'),
      { code: 'TIMEOUT' }
    );
  }
  throw Object.assign(
    new Error('현재 온라인 신청 서버 연결을 점검하고 있어요. 잠시 후 다시 시도하시거나 담당 부서 전화로 바로 신청해 주세요.'),
    { code: 'ENDPOINT_UNAVAILABLE', cause: lastErr }
  );
}

/** 캐시 수동 비우기 */
export function clearApiCache() {
  fallbackProgramsPromise = null;
  clearRemoteCooldown();
  try {
    localStorage.removeItem(KEY_PROGRAMS);
    localStorage.removeItem(KEY_META);
  } catch { /* ignore */ }
}

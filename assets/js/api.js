/**
 * api.js — GAS 공개 API 클라이언트 + 다중 엔드포인트 자동 폴백 + 정적 JSON 안전망 + SWR 캐시
 * 개인정보는 절대 localStorage에 저장하지 않으며, 공개 프로그램/메타 데이터만 캐시합니다.
 */
import { CONFIG } from './config.js';

const KEY_PROGRAMS = 'awl.programs.v1';
const KEY_META = 'awl.meta.v1';
const KEY_LOCAL_PROGRAMS = 'awl.local.programs.v1';
const KEY_LOCAL_DELETED = 'awl.local.deleted.v1';
const KEY_RESET_VER = 'awl.reset.ver';
const KEY_API_COOLDOWN = 'awl.api.cooldown.v1';
const API_COOLDOWN_MS = 120000; // 원격 GAS 미응답 시 2분간 재요청 생략 → 모바일 페이지 전환 0.01초 즉시 응답
const CURRENT_RESET_VER = '2027-sync-20261209-v2';

// 이전 빈 캐시 및 구버전 로컬 데이터를 1회 초기화하여 PC·모바일 모두 최신 94개 공통 카탈로그로 동기화
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(KEY_RESET_VER) !== CURRENT_RESET_VER) {
    localStorage.removeItem(KEY_LOCAL_PROGRAMS);
    localStorage.removeItem('awl.local.deleted.v1');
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
  if (!s) return ['ALL_AGE'];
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

function normMatchKey(p) {
  const n = String(p.name || '').replace(/\s+/g, '').toLowerCase();
  const t = normalizeTeamLabel(p.teamName || p.team).replace(/\s+/g, '').toLowerCase();
  const life0 = (Array.isArray(p.lifecycle) && p.lifecycle[0])
    ? p.lifecycle[0]
    : resolveCategoryCodes(p.lifecycleRaw || p.lifecycle || '')[0];
  return `${n}||${t}||${life0}`;
}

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

function getApiEndpoints() {
  return Array.from(new Set(
    [CONFIG.API_BASE, CONFIG.ADMIN_URL]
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
      const res = await fetch(url, { redirect: 'follow', ...init, signal: ctrl.signal });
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

/** 여러 공개 API 엔드포인트(API_BASE, ADMIN_URL) 중 가장 먼저 정상 JSON 응답을 주는 쪽을 즉시 채택 */
function racePublicGet(querySuffix, opts = { timeout: 8000, retries: 0 }, { bypassCooldown = false } = {}) {
  const bases = getApiEndpoints();
  if (!bases.length) return Promise.reject(Object.assign(new Error('API 주소가 설정되지 않았습니다.'), { code: 'NO_API' }));
  if (!bypassCooldown && isRemoteInCooldown()) {
    return Promise.reject(Object.assign(new Error('원격 API 일시 대기 중'), { code: 'COOLDOWN' }));
  }

  return new Promise((resolve, reject) => {
    let pending = bases.length;
    let settled = false;
    let firstBusinessErr = null;
    let lastErr = null;

    bases.forEach(base => {
      request(`${base}${querySuffix}`, {}, opts)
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

/** 정적 폴백 프로그램 목록(data/programs.json) — GAS 미연결 스마트폰에서도 오류 화면 없이 즉시 동작 */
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
 * 전체 공개 프로그램 목록 가져오기 (SWR + 다중 GAS 엔드포인트 + data/programs.json 정적 폴백)
 * 스마트폰이나 외부 브라우저에서 GAS 엔드포인트가 응답하지 않아도 오류 화면 대신 정적/로컬 목록을 안전하게 반환합니다.
 */
export async function getPrograms({ onUpdate, force = false } = {}) {
  if (force) fallbackProgramsPromise = null;
  const cached = readCache(KEY_PROGRAMS);
  const hasCached = !!(cached && Array.isArray(cached.programs) && cached.programs.length > 0);
  const isFresh = hasCached && (Date.now() - cached.savedAt < CONFIG.REVALIDATE_MS);

  if (!force && isFresh) {
    return { programs: mergeWithLocal(cached.programs), version: cached.version || 0, fromCache: true };
  }

  const fetchLatest = () => {
    if (!inflightPrograms) {
      const v = force ? 0 : (cached && cached.version ? cached.version : 0);
      inflightPrograms = racePublicGet(`?action=programs&v=${v}`, { timeout: 9000, retries: 0 }, { bypassCooldown: force })
        .then(async (data) => {
          if (data && data.notModified && hasCached) {
            writeCache(KEY_PROGRAMS, { version: cached.version, programs: cached.programs });
            return { programs: mergeWithLocal(cached.programs), version: cached.version, fromCache: true, notModified: true };
          }
          let list = Array.isArray(data && data.programs) ? data.programs : [];
          let ver = Number(data && data.version) || 0;
          if (!list.length) {
            const fb = await loadFallbackPrograms({ bustCache: force });
            if (fb.programs.length) {
              list = fb.programs;
              ver = fb.version || ver;
            }
          }
          if (list.length) writeCache(KEY_PROGRAMS, { version: ver, programs: list });
          return { programs: mergeWithLocal(list), version: ver, fromCache: false };
        })
        .catch(async () => {
          const fb = await loadFallbackPrograms({ bustCache: true });
          const sameVer = hasCached && fb.version && cached.version === fb.version;
          if (fb.programs.length) {
            writeCache(KEY_PROGRAMS, { version: fb.version || 1, programs: fb.programs });
          }
          return {
            programs: mergeWithLocal(fb.programs),
            version: fb.version || 0,
            fromCache: true,
            fallback: true,
            notModified: Boolean(sameVer),
          };
        })
        .finally(() => { inflightPrograms = null; });
    }
    return inflightPrograms;
  };

  if (hasCached && !force) {
    fetchLatest()
      .then(res => {
        if (res && !res.notModified && onUpdate) onUpdate(res);
      })
      .catch(() => {});
    return { programs: mergeWithLocal(cached.programs), version: cached.version || 0, fromCache: true };
  }

  try {
    return await fetchLatest();
  } catch {
    const fb = await loadFallbackPrograms();
    const merged = mergeWithLocal(fb.programs);
    if (fb.programs.length) {
      writeCache(KEY_PROGRAMS, { version: fb.version || 1, programs: fb.programs });
    }
    return { programs: merged, version: fb.version || 0, fromCache: true, fallback: true };
  }
}

/** 단건 프로그램 조회 (로컬 → 캐시 → 다중 GAS → 정적 programs.json 순 폴백) */
export async function getProgramById(id, { onUpdate } = {}) {
  const cleanId = String(id || '').trim();
  if (!cleanId) throw Object.assign(new Error('프로그램 정보가 없어요.'), { code: 'NOT_FOUND' });

  if (readLocalDeletedSet().has(cleanId)) {
    throw Object.assign(new Error('삭제된 프로그램이에요.'), { code: 'NOT_FOUND' });
  }
  const localHit = readLocalAdminPrograms().find(p => p.id === cleanId);
  if (localHit) return localHit;

  const cached = readCache(KEY_PROGRAMS);
  const hit = cached && Array.isArray(cached.programs)
    ? cached.programs.map(normalizeProgramRecord).find(p => p.id === cleanId)
    : null;

  const fetchOne = () => racePublicGet(`?action=program&id=${encodeURIComponent(cleanId)}`, { timeout: 9000, retries: 0 })
    .then(normalizeProgramRecord);

  if (hit) {
    fetchOne()
      .then(fresh => { if (fresh && onUpdate) onUpdate(fresh); })
      .catch(() => {});
    return hit;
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

/** 프로그램 참여 희망 신청 전송 (POST text/plain — 첫 엔드포인트 미배포 시 통합 ADMIN_URL로 자동 전환, 중복 전송 없음) */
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

/** 캐시 수동 비우기 */
export function clearApiCache() {
  fallbackProgramsPromise = null;
  clearRemoteCooldown();
  try {
    localStorage.removeItem(KEY_PROGRAMS);
    localStorage.removeItem(KEY_META);
  } catch { /* ignore */ }
}

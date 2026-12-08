/**
 * api.js — GAS 공개 API 클라이언트 + SWR(localStorage) 캐시 + 폴백 메타
 * 개인정보는 절대 localStorage에 저장하지 않으며, 공개 프로그램/메타 데이터만 캐시합니다.
 */
import { CONFIG } from './config.js';

const KEY_PROGRAMS = 'awl.programs.v1';
const KEY_META = 'awl.meta.v1';
const KEY_LOCAL_PROGRAMS = 'awl.local.programs.v1';
const KEY_RESET_VER = 'awl.reset.ver';
const CURRENT_RESET_VER = '2027-clear-20261208-1';

// 기존 웹페이지(브라우저)에 업로드되어 있던 로컬 프로그램·캐시를 1회 자동 전체 초기화
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(KEY_RESET_VER) !== CURRENT_RESET_VER) {
    localStorage.removeItem(KEY_LOCAL_PROGRAMS);
    localStorage.removeItem(KEY_PROGRAMS);
    localStorage.removeItem(KEY_META);
    localStorage.setItem(KEY_RESET_VER, CURRENT_RESET_VER);
  }
} catch { /* ignore */ }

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

function normalizeLocalRecruitState(p) {
  const mode = p.recruitMode || 'UPCOMING';
  // 기존 저장 항목도 lifecycleRaw가 있으면 5개 카테고리로 정확히 재분류
  const fixedLife = p.lifecycleRaw
    ? resolveCategoryCodes(p.lifecycleRaw)
    : (Array.isArray(p.lifecycle) && p.lifecycle.length ? p.lifecycle : ['ALL_AGE']);
  const base = { ...p, lifecycle: fixedLife };
  if (mode === 'OPEN') return { ...base, recruitMode: 'OPEN', displayStatus: 'OPEN', canApply: true, applyBlockedReason: '' };
  if (mode === 'ALWAYS') return { ...base, recruitMode: 'ALWAYS', displayStatus: 'ALWAYS', canApply: true, applyBlockedReason: '' };
  if (mode === 'CLOSED') return { ...base, recruitMode: 'CLOSED', displayStatus: 'CLOSED', canApply: false, applyBlockedReason: '모집이 완료되었어요' };
  return { ...base, recruitMode: 'UPCOMING', displayStatus: 'UPCOMING', canApply: false, applyBlockedReason: '모집 예정이에요' };
}

function readLocalAdminPrograms() {
  try {
    const raw = localStorage.getItem(KEY_LOCAL_PROGRAMS);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map(normalizeLocalRecruitState) : [];
  } catch {
    return [];
  }
}

const KEY_LOCAL_DELETED = 'awl.local.deleted.v1';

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
  const t = String(p.teamName || p.team || '').replace(/\s+/g, '').toLowerCase();
  return `${n}||${t}`;
}

function mergeWithLocal(serverList) {
  const local = readLocalAdminPrograms();
  const deleted = readLocalDeletedSet();
  if (!local.length && !deleted.size) return serverList;

  const localById = new Map();
  const localByKey = new Map();
  for (const item of local) {
    if (item.id) localById.set(item.id, item);
    localByKey.set(normMatchKey(item), item);
  }

  const usedLocalIds = new Set();
  const out = [];
  for (const sp of serverList) {
    if (deleted.has(sp.id) || deleted.has(normMatchKey(sp))) continue;
    const override = localById.get(sp.id) || localByKey.get(normMatchKey(sp));
    if (override) {
      usedLocalIds.add(override.id);
      out.push({ ...sp, ...override, id: sp.id });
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

async function request(url, init = {}, { timeout = 15000, retries = 1 } = {}) {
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
        const msg = (json && json.error && json.error.message) || '요청을 처리하지 못했어요.';
        const code = (json && json.error && json.error.code) || 'SERVER';
        throw Object.assign(new Error(msg), { code });
      }
      return json.data;
    } catch (err) {
      lastErr = err;
      // 서버가 명시한 비즈니스 오류는 재시도하지 않음
      if (i === retries || (err && err.code && err.code !== 'SERVER')) {
        throw err;
      }
      await new Promise(r => setTimeout(r, 800 * (i + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

/** 로컬 폴백 메타(API 장애 시에도 UI가 깨지지 않도록) */
export async function loadFallbackMeta() {
  if (!fallbackMetaPromise) {
    fallbackMetaPromise = fetch('data/fallback-meta.json')
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return fallbackMetaPromise;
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
      inflightMeta = request(`${CONFIG.API_BASE}?action=meta`, {}, { timeout: 12000, retries: 1 })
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
 * 전체 공개 프로그램 목록 가져오기 (SWR + 버전 체크)
 * 캐시가 있으면 즉시 반환하고, 백그라운드에서 최신 버전을 확인해 onUpdate 호출
 */
export async function getPrograms({ onUpdate, force = false } = {}) {
  const cached = readCache(KEY_PROGRAMS);
  const hasCached = !!(cached && Array.isArray(cached.programs));
  const isFresh = hasCached && (Date.now() - cached.savedAt < CONFIG.REVALIDATE_MS);

  if (!force && isFresh) {
    return { programs: mergeWithLocal(cached.programs), version: cached.version || 0, fromCache: true };
  }

  const fetchLatest = () => {
    if (!inflightPrograms) {
      const v = force ? 0 : (cached && cached.version ? cached.version : 0);
      inflightPrograms = request(`${CONFIG.API_BASE}?action=programs&v=${v}`, {}, { timeout: 15000, retries: 1 })
        .then(data => {
          if (data && data.notModified && hasCached) {
            writeCache(KEY_PROGRAMS, { version: cached.version, programs: cached.programs });
            return { programs: mergeWithLocal(cached.programs), version: cached.version, fromCache: true, notModified: true };
          }
          const list = Array.isArray(data && data.programs) ? data.programs : [];
          const ver = Number(data && data.version) || 0;
          writeCache(KEY_PROGRAMS, { version: ver, programs: list });
          return { programs: mergeWithLocal(list), version: ver, fromCache: false };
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
  } catch (err) {
    const localOnly = readLocalAdminPrograms();
    if (localOnly.length) {
      return { programs: localOnly, version: 0, fromCache: true };
    }
    throw err;
  }
}

/** 단건 프로그램 조회 (캐시·로컬 우선 확인 후 서버 조회) */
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
    ? cached.programs.find(p => p.id === cleanId)
    : null;

  const fetchOne = () => request(`${CONFIG.API_BASE}?action=program&id=${encodeURIComponent(cleanId)}`, {}, { timeout: 15000, retries: 1 });

  if (hit) {
    fetchOne()
      .then(fresh => { if (fresh && onUpdate) onUpdate(fresh); })
      .catch(() => {});
    return hit;
  }
  return await fetchOne();
}

/** 홈 등에서 목록 데이터를 백그라운드로 미리 받아두기 */
export function prefetchPrograms() {
  getPrograms().catch(() => {});
}

/** 프로그램 참여 희망 신청 전송 (POST text/plain — CORS 사전요청 회피, 재시도 금지) */
export function submitApplication(payload, hp, t0) {
  return request(
    CONFIG.API_BASE,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'apply', payload, hp: hp || '', t0 }),
    },
    { retries: 0, timeout: 25000 }
  );
}

/** 캐시 수동 비우기 */
export function clearApiCache() {
  try {
    localStorage.removeItem(KEY_PROGRAMS);
    localStorage.removeItem(KEY_META);
  } catch { /* ignore */ }
}

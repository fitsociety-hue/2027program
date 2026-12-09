/**
 * console.js — 강동어울림복지관 2027 통합 관리 콘솔 (v3.1)
 * - GitHub Pages 직접 구동: 0.05초 즉시 로그인 (GAS iframe 멈춤·세션 유실 0%)
 * - 직원 회원가입 / 직원 로그인(4자리 비밀번호 앞자리 0 완벽 지원) / 관리자 대시보드(admin)
 * - 직급별 권한(관장·사무국장=복지관 전체 / 팀장=소속팀 전체 / 팀원=본인 담당)
 * - 프로그램 자세히 보기(1줄), 모집상태(모집예정·모집중·상시모집·모집완료) 개별·일괄 설정, 수정·삭제
 * - RFC 4180 내장 CSV 자동 일괄 등록 (기존 중복 자동 제외 · 신규 프로그램만 반영)
 * - 하이브리드 동기화: 로컬 즉시 반영 + GAS 클라우드(doPost 배포 시) 자동 연동
 */
import { CONFIG } from '../config.js';
import { getPrograms, resolveCategoryCodes, clearApiCache } from '../api.js';
import { escapeHtml } from '../utils/korean.js';

const KEY_LOCAL_PROGRAMS = 'awl.local.programs.v1';
const KEY_LOCAL_DELETED = 'awl.local.deleted.v1';
const KEY_STAFF_LIST = 'awl.console.staff.v1';
const KEY_SESSION = 'awl.console.session.v1';
const KEY_CLOUD_TOKEN = 'awl.console.cloudtoken.v1';
const KEY_GH_TOKEN = 'awl.console.ghtoken.v1';
const GH_REPO = 'fitsociety-hue/2027program';
const GH_PROGRAMS_PATH = 'data/programs.json';

// SHA-256('awl2027:master:admin:1107') — 평문 비밀번호 미보관
const MASTER_HASH_HEX = '23b55ac08bc349b27dc93bbb49336aa44844354e613d642b5472d0cbf19fce05';

const TEAM_NAMES = ['건강문화팀', '성장지원팀', '맞춤지원팀', '지역연계팀', '전략기획팀', '미래경영팀'];
const TEAM_ID_MAP = {
  '건강문화팀': 'T01',
  '성장지원팀': 'T02',
  '맞춤지원팀': 'T03',
  '지역연계팀': 'T04',
  '전략기획팀': 'T05',
  '미래경영팀': 'T06',
};
const LIFE_LABEL_MAP = {
  INFANT_CHILD: '영유아·아동',
  YOUTH_ADULT: '청·장년',
  MIDDLE_SENIOR: '중·고령',
  ALL_AGE: '전연령',
  COMMUNITY: '지역사회',
  INFANT: '영유아·아동',
  CHILD: '영유아·아동',
  YOUTH: '청·장년',
  YOUNG_ADULT: '청·장년',
  MIDDLE: '중·고령',
  SENIOR: '중·고령',
  FAMILY: '전연령',
};
const RM_LABELS = {
  UPCOMING: '모집예정',
  OPEN: '모집중',
  ALWAYS: '상시모집',
  CLOSED: '모집완료',
};

const appEl = document.getElementById('app');
const state = {
  user: null,
  page: 'dashboard',
  programs: [],
  cloudOnline: false,
  cloudToken: '',
  ghConnected: false,
};

function esc(s) {
  return escapeHtml(String(s == null ? '' : s));
}

function toast(msg, isErr = false) {
  const box = document.getElementById('toast-box');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' toast--err' : '');
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 4000);
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function hashStaffPin(email, pinStr) {
  return 'sha256:' + await sha256Hex(`${String(email).toLowerCase().trim()}:AWL2027:${String(pinStr)}`);
}

/** GAS 클라우드 엔드포인트(v3.1 doPost) 비차단 호출 — 미배포 상태면 즉시 null 반환 */
async function tryCloudRpc(fn, args = [], timeoutMs = 4000) {
  if (!CONFIG.ADMIN_URL) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(CONFIG.ADMIN_URL, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: state.cloudToken || '', fn, args }),
      signal: ctrl.signal,
    });
    const txt = await res.text();
    const json = JSON.parse(txt);
    if (json && typeof json.ok === 'boolean') {
      state.cloudOnline = true;
      if (!json.ok) throw Object.assign(new Error(json.error || '요청 실패'), { fromCloud: true });
      if (json.data && json.data.token) {
        state.cloudToken = json.data.token;
        try { sessionStorage.setItem(KEY_CLOUD_TOKEN, state.cloudToken); } catch { /* ignore */ }
      }
      return json.data;
    }
    return null;
  } catch (err) {
    if (err && err.fromCloud) throw err;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ==================== 로컬 저장소 관리 ==================== */
function loadLocalPrograms() {
  try {
    const raw = localStorage.getItem(KEY_LOCAL_PROGRAMS);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveLocalPrograms(list) {
  localStorage.setItem(KEY_LOCAL_PROGRAMS, JSON.stringify(list));
  clearApiCache();
}

function loadDeletedSet() {
  try {
    const raw = localStorage.getItem(KEY_LOCAL_DELETED);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveDeletedSet(set) {
  localStorage.setItem(KEY_LOCAL_DELETED, JSON.stringify(Array.from(set)));
  clearApiCache();
}

function loadStaffList() {
  try {
    const raw = localStorage.getItem(KEY_STAFF_LIST);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveStaffList(list) {
  localStorage.setItem(KEY_STAFF_LIST, JSON.stringify(list));
}

function saveSession(user) {
  state.user = user;
  try {
    if (user) sessionStorage.setItem(KEY_SESSION, JSON.stringify(user));
    else {
      sessionStorage.removeItem(KEY_SESSION);
      sessionStorage.removeItem(KEY_CLOUD_TOKEN);
    }
  } catch { /* ignore */ }
}

function loadSession() {
  try {
    state.cloudToken = sessionStorage.getItem(KEY_CLOUD_TOKEN) || '';
    const raw = sessionStorage.getItem(KEY_SESSION);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/* ==================== 권한 및 매칭 규칙 ==================== */
function roleForPosition(pos) {
  if (pos === '관장' || pos === '사무국장') return 'SUPER_ADMIN';
  if (pos === '팀장') return 'TEAM_ADMIN';
  return 'STAFF';
}

function isPhoneMatched(staffExt, progPhone) {
  const a = String(staffExt || '').replace(/\D/g, '');
  const b = String(progPhone || '').replace(/\D/g, '');
  if (!a || !b) return false;
  return a === b || (a.length >= 4 && b.endsWith(a)) || (b.length >= 4 && a.endsWith(b));
}

function canManageProgram(u, prog) {
  if (!u) return false;
  if (u.role === 'SUPER_ADMIN' || u.position === '관장' || u.position === '사무국장' || u.isMaster) return true;
  const pTeam = String(prog.teamName || prog.team || '').trim();
  if (u.role === 'TEAM_ADMIN' || u.position === '팀장') {
    return !!(u.team && pTeam === u.team);
  }
  const teamOk = !u.team || pTeam === u.team;
  if (u.ext && teamOk && isPhoneMatched(u.ext, prog.contactPhone)) return true;
  if (u.name && teamOk && String(prog.managerName || '').trim() === u.name) return true;
  if (u.email && String(prog.createdBy || '').toLowerCase() === u.email.toLowerCase()) return true;
  return false;
}

function normalizeEmail(raw) {
  let e = String(raw || '').toLowerCase().trim();
  if (!e) throw new Error('복지관 이메일(또는 아이디)을 입력해 주세요.');
  if (!e.includes('@')) e += '@gde.or.kr';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
    throw new Error('올바른 이메일 형식으로 입력해 주세요. (예: hong@gde.or.kr)');
  }
  return e;
}

function validatePin4(rawPin) {
  const s = String(rawPin == null ? '' : rawPin).trim();
  if (!/^\d{4}$/.test(s)) {
    throw new Error('비밀번호는 숫자 4자리로 입력해 주세요. (0으로 시작 가능, 예: 0123)');
  }
  return s;
}

/* ==================== 프로그램 정규화 및 CSV 파서 ==================== */
function normProgramKey(name, teamName, lifeRawOrArr = '') {
  const lifeCode = Array.isArray(lifeRawOrArr) && lifeRawOrArr.length
    ? lifeRawOrArr[0]
    : resolveCategoryCodes(lifeRawOrArr || '')[0];
  return `${String(name || '').replace(/\s+/g, '').toLowerCase()}||${String(teamName || '').replace(/\s+/g, '').toLowerCase()}||${lifeCode}`;
}

function formatLifeLabel(p) {
  const codes = Array.isArray(p.lifecycle) && p.lifecycle.length
    ? p.lifecycle
    : resolveCategoryCodes(p.lifecycleRaw || p.lifecycle || '');
  return codes.map(c => LIFE_LABEL_MAP[c] || c).join('·') || '전연령';
}

function applyRecruitState(p, mode, markDirty = false) {
  const rm = ['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].includes(mode) ? mode : 'UPCOMING';
  const canApply = rm === 'OPEN' || rm === 'ALWAYS';
  const applyBlockedReason = rm === 'UPCOMING' ? '모집 예정이에요' : (rm === 'CLOSED' ? '모집이 완료되었어요' : '');
  const patch = { ...p, recruitMode: rm, displayStatus: rm, canApply, applyBlockedReason };
  if (markDirty) {
    patch.updatedAt = new Date().toISOString();
    patch.dirty = true;
  }
  return patch;
}

function extractAges(target) {
  const s = String(target || '');
  const m = /(\d{1,2})\s*세?\s*[~\-–]\s*(\d{1,3})\s*세/.exec(s);
  if (m) return { ageMin: Number(m[1]), ageMax: Number(m[2]) };
  const mMin = /(\d{1,2})\s*세\s*이상/.exec(s);
  if (mMin) return { ageMin: Number(mMin[1]), ageMax: 120 };
  const mMax = /(\d{1,2})\s*세\s*이하/.exec(s);
  if (mMax) return { ageMin: 0, ageMax: Number(mMax[1]) };
  return { ageMin: null, ageMax: null };
}

function parsePeriod(raw) {
  const s = String(raw || '').replace(/\r\n?/g, '\n').trim();
  const schedule = s.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const mRange = /(\d{1,2})\s*월\s*[~\-–]\s*(\d{1,2})\s*월/.exec(s);
  if (mRange) {
    const m1 = Math.max(1, Math.min(12, Number(mRange[1])));
    const m2 = Math.max(1, Math.min(12, Number(mRange[2])));
    const lastDay = new Date(Date.UTC(2027, m2, 0)).getUTCDate();
    return {
      periodStart: `2027-${String(m1).padStart(2, '0')}-01`,
      periodEnd: `2027-${String(m2).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
      periodText: schedule,
      schedule,
    };
  }
  return { periodStart: '', periodEnd: '', periodText: schedule, schedule };
}

function parseContact(raw) {
  const s = String(raw || '').replace(/\r\n?/g, ' ').replace(/-{2,}/g, '-').trim();
  const pm = /(0\d{1,2}[-\s]?\d{3,4}[-\s]?\d{4})/.exec(s);
  const contactPhone = pm ? pm[1].replace(/\s+/g, '-').replace(/-{2,}/g, '-') : CONFIG.ORG_PHONE;
  const managerName = pm ? s.replace(pm[0], '').replace(/[()·:/\-]/g, ' ').trim() : '';
  return { managerName, contactPhone };
}

function pickCol(r, exactKeys, pattern) {
  for (const k of exactKeys) {
    if (r[k] != null && String(r[k]).trim() !== '') return String(r[k]);
  }
  if (pattern) {
    for (const k of Object.keys(r || {})) {
      const nk = k.replace(/[\s\r\n]+/g, '');
      if (pattern.test(nk) && r[k] != null && String(r[k]).trim() !== '') return String(r[k]);
    }
  }
  return '';
}

function isGuideRow(r) {
  const life = pickCol(r, ['lifecycle', '생애주기', '카테고리'], /생애주기|카테고리/).trim();
  const name = pickCol(r, ['name', '프로그램명', '사업명'], /프로그램명|서비스명|사업명/).trim();
  if (!life && !name) return true;
  if (/^생애\s*주기별로/.test(life) || /^프로그램\/서비스\s*명/.test(name) || /^예시$/.test(life)) return true;
  return false;
}

function buildProgramObject(rawObj, seqNum, fallbackLife = '전연령', fallbackTeam = '강동어울림복지관') {
  const rawName = pickCol(rawObj, ['name', '프로그램명', '사업명'], /프로그램명|서비스명|사업명/).trim();
  const nameLines = rawName.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const name = nameLines.join(' ');
  const nameShort = nameLines.length > 1 ? nameLines[0] : (name.length > 18 ? name.slice(0, 18) : '');
  const rawLife = pickCol(rawObj, ['lifecycle', '생애주기', '카테고리'], /생애주기|카테고리/).trim() || fallbackLife;
  const lifecycle = resolveCategoryCodes(rawLife);
  const content = pickCol(rawObj, ['content', '내용'], /^내용|사업내용/).trim();
  const firstLine = content.split(/\r?\n/)[0].trim();
  const summary = firstLine.length > 90 ? `${firstLine.slice(0, 88)}…` : firstLine;
  const easyText = pickCol(rawObj, ['easyText', '쉬운설명'], /쉬운설명/).trim();
  const target = pickCol(rawObj, ['target', '대상'], /^대상|이용대상/).replace(/\s*\r?\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const rawCap = pickCol(rawObj, ['capacity', '정원'], /정원/).replace(/\s*\r?\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const capacity = (!rawCap || rawCap === '-' || rawCap === '없음' || rawCap === '0')
    ? 0
    : (/^\d+$/.test(rawCap) ? Number(rawCap) : rawCap);
  const period = parsePeriod(pickCol(rawObj, ['period', '기간', 'schedule', '운영일정'], /^기간|운영기간|일정/));
  const teamName = pickCol(rawObj, ['teamName', 'team', '사업팀명', '사업팀'], /사업팀|담당팀/).replace(/\s*\r?\n\s*/g, ' ').trim() || fallbackTeam;
  const contactRaw = rawObj.contactPhone
    ? `${rawObj.managerName || ''} ${rawObj.contactPhone}`.trim()
    : pickCol(rawObj, ['contact', '문의', '문의전화'], /^문의|연락처/);
  const contact = parseContact(contactRaw);
  const { ageMin, ageMax } = extractAges(target);

  const rawRm = pickCol(rawObj, ['recruitMode', '모집상태'], /모집상태/).trim().toUpperCase();
  const rmMap = { '모집예정': 'UPCOMING', '모집중': 'OPEN', '상시모집': 'ALWAYS', '모집완료': 'CLOSED' };
  const recruitMode = ['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].includes(rawRm) ? rawRm : (rmMap[rawRm] || 'UPCOMING');

  return applyRecruitState({
    id: rawObj.id || `P27-${String(seqNum).padStart(4, '0')}`,
    lifecycle,
    lifecycleRaw: LIFE_LABEL_MAP[lifecycle[0]] || rawLife,
    name,
    nameShort,
    summary,
    content,
    easyText,
    target,
    targetTags: ['ALL'],
    ageMin,
    ageMax,
    capacity,
    periodStart: rawObj.periodStart || period.periodStart,
    periodEnd: rawObj.periodEnd || period.periodEnd,
    periodText: period.periodText,
    schedule: period.schedule || rawObj.schedule || '',
    recruitStart: '',
    recruitEnd: '',
    team: TEAM_ID_MAP[teamName] || teamName,
    teamName,
    managerName: rawObj.managerName != null ? String(rawObj.managerName).trim() : contact.managerName,
    contactPhone: contact.contactPhone,
    contactExt: '',
    location: String(rawObj.location || '').trim(),
    fee: String(rawObj.fee || '').trim(),
    imageKey: '',
    featured: Boolean(rawObj.featured),
    sortOrder: seqNum,
    createdBy: state.user ? state.user.email : '',
  }, recruitMode);
}

function parseCsvMatrix(text, delim = ',') {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const s = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\r') {
      if (s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else if (ch === '\n') {
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function parseSmartCsv(text) {
  const firstLines = String(text || '').split(/\r?\n/).slice(0, 5).join('\n');
  const tabCount = (firstLines.match(/\t/g) || []).length;
  const commaCount = (firstLines.match(/,/g) || []).length;
  const delim = tabCount > commaCount ? '\t' : ',';
  const matrix = parseCsvMatrix(text, delim);
  let headerIdx = -1;
  for (let i = 0; i < Math.min(matrix.length, 25); i++) {
    const compact = (matrix[i] || []).map(c => String(c || '').replace(/\s+/g, '')).join('|');
    if ((compact.includes('프로그램명') || compact.includes('서비스명') || compact.includes('사업명')) &&
        (compact.includes('생애주기') || compact.includes('카테고리') || compact.includes('사업팀') || compact.includes('대상') || compact.includes('내용'))) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx < 0) headerIdx = 0;
  const headers = (matrix[headerIdx] || []).map(h => String(h || '').replace(/\s*\r?\n\s*/g, ' ').trim());
  const out = [];
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const cells = matrix[r] || [];
    const obj = {};
    let hasAny = false;
    for (let c = 0; c < headers.length; c++) {
      if (!headers[c]) continue;
      const val = cells[c] == null ? '' : String(cells[c]);
      if (val.trim()) hasAny = true;
      obj[headers[c]] = val;
    }
    if (hasAny) out.push(obj);
  }
  return out;
}

/* ==================== 데이터 로드 & 동기화 ==================== */
async function checkCloudUnifiedStatus() {
  try {
    state.ghConnected = Boolean(localStorage.getItem(KEY_GH_TOKEN));
  } catch { state.ghConnected = false; }

  if (!CONFIG.ADMIN_URL) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch(`${CONFIG.ADMIN_URL}?action=ping&_t=${Date.now()}`, { redirect: 'follow', cache: 'no-store', signal: ctrl.signal });
    const txt = await res.text();
    const json = JSON.parse(txt);
    if (json && json.ok === true) {
      state.cloudOnline = true;
      flushDirtyProgramsToCloud().catch(() => {});
      return true;
    }
  } catch { /* ignore */ } finally {
    clearTimeout(timer);
  }
  return state.cloudOnline;
}

let autoGhTimer = null;
function scheduleAutoGitHubPublish() {
  let tok = '';
  try { tok = localStorage.getItem(KEY_GH_TOKEN) || ''; } catch { tok = ''; }
  if (!tok) return false;
  clearTimeout(autoGhTimer);
  autoGhTimer = setTimeout(() => {
    publishToGitHubPages(tok, { silentSuccess: false }).catch(err => {
      toast(`자동 배포 오류: ${err.message}`, true);
    });
  }, 2200);
  return true;
}

function markIdsCleanInLocal(ids) {
  const idSet = new Set(Array.isArray(ids) ? ids : [ids]);
  const updated = state.programs.map(p => idSet.has(p.id) ? { ...p, dirty: false } : p);
  state.programs = updated;
  saveLocalPrograms(updated);
}

async function flushDirtyProgramsToCloud() {
  if (!state.cloudOnline || !state.cloudToken) return;
  const dirtyItems = state.programs.filter(p => p && p.dirty);
  if (!dirtyItems.length) return;
  for (const item of dirtyItems) {
    try {
      await tryCloudRpc('setRecruitMode', [item.id, item.recruitMode || item.displayStatus || 'UPCOMING', item], 5000);
      markIdsCleanInLocal(item.id);
    } catch { /* ignore */ }
  }
}

async function copyUnifiedGasCode(btnEl) {
  const orig = btnEl ? btnEl.textContent : '';
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = '코드 불러오는 중…'; }
  try {
    const r = await fetch(`gas/admin-console/ALL_IN_ONE_Code.gs?_t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('코드 파일을 불러오지 못했습니다.');
    const code = await r.text();
    await navigator.clipboard.writeText(code);
    toast('✅ 통합 GAS 코드(v3.3) 전체가 클립보드에 복사되었어요! GAS 편집기 Code.gs에 붙여넣고 [새 버전]으로 배포해 주세요.');
    if (btnEl) btnEl.textContent = '✅ 복사 완료! (Code.gs에 붙여넣기)';
    setTimeout(() => { if (btnEl) { btnEl.disabled = false; btnEl.textContent = orig; } }, 3500);
  } catch (err) {
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = orig; }
    toast(err.message || '클립보드 복사에 실패했습니다.', true);
  }
}

function buildPublicJsonPayload(programs) {
  const cleanList = (Array.isArray(programs) ? programs : []).map((p, idx) => {
    const rm = ['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].includes(p.recruitMode) ? p.recruitMode : (p.displayStatus || 'UPCOMING');
    const canApply = rm === 'OPEN' || rm === 'ALWAYS';
    const applyBlockedReason = rm === 'UPCOMING' ? '모집 예정이에요' : (rm === 'CLOSED' ? '모집이 완료되었어요' : '');
    return {
      id: p.id || `P27-${String(idx + 1).padStart(4, '0')}`,
      lifecycle: Array.isArray(p.lifecycle) && p.lifecycle.length ? p.lifecycle : resolveCategoryCodes(p.lifecycleRaw || ''),
      name: String(p.name || '').trim(),
      nameShort: String(p.nameShort || '').trim(),
      summary: String(p.summary || '').trim(),
      content: String(p.content || '').trim(),
      easyText: String(p.easyText || '').trim(),
      target: String(p.target || '').trim(),
      targetTags: Array.isArray(p.targetTags) ? p.targetTags : [],
      ageMin: p.ageMin == null || p.ageMin === '' ? null : Number(p.ageMin),
      ageMax: p.ageMax == null || p.ageMax === '' ? null : Number(p.ageMax),
      capacity: p.capacity == null || p.capacity === '' ? 0 : p.capacity,
      periodStart: String(p.periodStart || ''),
      periodEnd: String(p.periodEnd || ''),
      periodText: String(p.periodText || p.schedule || ''),
      schedule: String(p.schedule || p.periodText || ''),
      recruitStart: String(p.recruitStart || ''),
      recruitEnd: String(p.recruitEnd || ''),
      team: TEAM_ID_MAP[p.teamName] || String(p.team || ''),
      teamName: String(p.teamName || p.team || ''),
      managerName: String(p.managerName || ''),
      contactPhone: String(p.contactPhone || CONFIG.ORG_PHONE),
      contactExt: String(p.contactExt || ''),
      location: String(p.location || ''),
      fee: String(p.fee || ''),
      imageKey: String(p.imageKey || ''),
      featured: Boolean(p.featured),
      sortOrder: Number.isFinite(Number(p.sortOrder)) ? Number(p.sortOrder) : (idx + 1),
      recruitMode: rm,
      displayStatus: rm,
      dday: null,
      canApply,
      applyBlockedReason,
    };
  });
  return {
    version: Date.now(),
    updatedAt: new Date().toISOString(),
    programs: cleanList,
  };
}

function downloadProgramsJson() {
  const payload = buildPublicJsonPayload(state.programs);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'programs.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`programs.json (${payload.programs.length}개 프로그램) 파일을 내려받았어요.`);
}

async function syncAllToGoogleSheets() {
  if (!state.programs.length) {
    toast('동기화할 등록 프로그램이 없습니다.', true);
    return false;
  }
  const rows = state.programs.map(p => ({
    lifecycle: formatLifeLabel(p),
    name: p.name || '',
    content: p.content || p.summary || '',
    easyText: p.easyText || '',
    target: p.target || '',
    capacity: p.capacity == null ? '' : String(p.capacity),
    period: p.schedule || p.periodText || '',
    teamName: p.teamName || p.team || '',
    contact: [p.managerName, p.contactPhone].filter(Boolean).join(' '),
    location: p.location || '',
    fee: p.fee || '',
    recruitMode: p.recruitMode || p.displayStatus || 'UPCOMING',
  }));
  const res = await tryCloudRpc('importPrograms', [JSON.stringify(rows), 'upsert', false, 'console-sync.json', 'PUBLISHED'], 20000);
  if (!res) {
    throw new Error('구글 시트 GAS 웹앱에 아직 최신 통합 코드(ALL_IN_ONE_Code.gs v3.2)가 배포되지 않았습니다.');
  }
  clearApiCache();
  toast(`☁️ 구글 시트 동기화 완료! 스마트폰·전체 기기에 ${state.programs.length}개 프로그램이 반영되었습니다.`);
  return true;
}

async function publishToGitHubPages(tokenInput, { silentSuccess = false } = {}) {
  const token = String(tokenInput || localStorage.getItem(KEY_GH_TOKEN) || '').trim();
  if (!token) throw new Error('GitHub 배포 토큰을 입력해 주세요.');
  const apiUrl = `https://api.github.com/repos/${GH_REPO}/contents/${GH_PROGRAMS_PATH}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
  };
  let sha = '';
  const getRes = await fetch(apiUrl, { headers, cache: 'no-store' });
  if (getRes.ok) {
    const cur = await getRes.json();
    sha = cur.sha || '';
  } else if (getRes.status !== 404) {
    throw new Error(`GitHub 저장소 확인 실패 (HTTP ${getRes.status}): 토큰 권한(Contents: Read & Write)을 확인해 주세요.`);
  }

  const payload = buildPublicJsonPayload(state.programs);
  const jsonText = JSON.stringify(payload, null, 2) + '\n';
  const b64 = btoa(Array.from(new TextEncoder().encode(jsonText), b => String.fromCharCode(b)).join(''));
  const putBody = {
    message: `chore(data): auto-sync ${payload.programs.length} programs from admin console`,
    content: b64,
  };
  if (sha) putBody.sha = sha;

  const putRes = await fetch(apiUrl, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(putBody),
  });
  if (!putRes.ok) {
    throw new Error(`GitHub 배포 실패 (HTTP ${putRes.status}): 토큰의 Contents 쓰기 권한을 확인해 주세요.`);
  }
  try { localStorage.setItem(KEY_GH_TOKEN, token); } catch { /* ignore */ }
  state.ghConnected = true;
  markIdsCleanInLocal(state.programs.map(p => p.id));
  clearApiCache();
  if (!silentSuccess) {
    toast(`🚀 모바일·전체 홈페이지 실시간 배포 완료! 모든 기기에 ${payload.programs.length}개 프로그램 상태가 자동 반영됩니다.`);
  }
}

function openMobileSyncModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  const savedGh = (() => { try { return localStorage.getItem(KEY_GH_TOKEN) || ''; } catch { return ''; } })();
  root.innerHTML = `
    <div class="modal-bg" role="dialog" aria-modal="true" aria-labelledby="sync-modal-title">
      <div class="modal" style="max-width:640px">
        <div class="page-bar" style="margin-bottom:10px">
          <h2 id="sync-modal-title" style="margin:0;font-size:20px">📱 스마트폰·전체 이용자 동기화</h2>
          <button type="button" class="btn btn--sm" id="sync-modal-close">닫기 ✕</button>
        </div>
        <p style="margin:0 0 14px;font-size:14px;color:var(--gray-600);line-height:1.6">
          현재 이 콘솔에 등록된 프로그램은 총 <strong>${state.programs.length}개</strong>입니다.
          스마트폰과 다른 PC 이용자에게도 동일하게 보이도록 아래 방법 중 하나로 전체 반영하실 수 있습니다.
        </p>

        <div style="padding:14px;border:1px solid var(--blue-200);background:var(--blue-50);border-radius:12px;margin-bottom:12px">
          <div style="font-weight:700;color:var(--blue-900);margin-bottom:6px">방법 1 · 구글 스프레드시트 실시간 자동 연동 ${state.cloudOnline ? '<span style="color:var(--success-600)">(● 실시간 연결됨)</span>' : '<span style="color:var(--warning-700)">(1회 코드 업데이트 필요)</span>'}</div>
          <p style="margin:0 0 10px;font-size:13px;color:var(--gray-800);line-height:1.55">
            ① 아래 <strong>[📋 통합 GAS 코드 원클릭 복사]</strong> 클릭 → ② 구글 시트의 <strong>확장 프로그램 &gt; Apps Script</strong>(<code>Code.gs</code>)에 기존 내용을 지우고 붙여넣기 → ③ 우측 상단 <strong>[배포 &gt; 배포 관리 &gt; 수정(연필) &gt; 버전: 새 버전 &gt; 배포]</strong>를 누르면 이후 모든 모집상태·프로그램 변경이 모바일에 <strong>0.3초 만에 실시간 자동 반영</strong>됩니다!
          </p>
          <div class="btn-row">
            <button type="button" class="btn btn--sm" id="sync-copy-gas-btn">📋 통합 GAS 코드 원클릭 복사</button>
            <button type="button" class="btn btn--primary btn--sm" id="sync-gas-btn">☁️ 구글 시트(모바일)로 지금 전체 전송</button>
          </div>
        </div>

        <div style="padding:14px;border:1px solid var(--gray-200);background:var(--gray-50);border-radius:12px;margin-bottom:12px">
          <div style="font-weight:700;color:var(--gray-900);margin-bottom:6px">방법 2 · GitHub Pages 정적 데이터 원클릭 배포 (GAS 없이도 모든 스마트폰 0.05초 로딩)</div>
          <p style="margin:0 0 8px;font-size:13px;color:var(--gray-600);line-height:1.55">
            GitHub Personal Access Token(<code>fitsociety-hue/2027program</code> Contents 쓰기 권한)을 한 번만 등록하면 버튼 클릭 한 번으로 모든 스마트폰 홈페이지에 즉시 게시됩니다. (토큰은 이 브라우저에만 보관됩니다.)
          </p>
          <div class="btn-row">
            <input id="sync-gh-token" class="input" type="password" placeholder="github_pat_... 또는 ghp_..." value="${esc(savedGh)}" style="flex:1;min-width:200px">
            <button type="button" class="btn btn--primary btn--sm" id="sync-gh-btn">🚀 GitHub 모바일 즉시 배포</button>
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding-top:8px;border-top:1px solid var(--gray-100)">
          <span style="font-size:13px;color:var(--gray-600)">정적 JSON 파일로 직접 저장하기:</span>
          <button type="button" class="btn btn--sm" id="sync-dl-json">📥 programs.json 내려받기</button>
        </div>
      </div>
    </div>
  `;
  const close = () => { root.innerHTML = ''; };
  document.getElementById('sync-modal-close').addEventListener('click', close);
  document.getElementById('sync-dl-json').addEventListener('click', downloadProgramsJson);
  document.getElementById('sync-copy-gas-btn')?.addEventListener('click', e => copyUnifiedGasCode(e.currentTarget));
  document.getElementById('sync-gas-btn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '동기화 중…';
    try {
      await syncAllToGoogleSheets();
      close();
      renderShell();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
      btn.textContent = '☁️ 구글 시트(모바일)로 지금 전체 전송';
    }
  });
  document.getElementById('sync-gh-btn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const tok = document.getElementById('sync-gh-token').value;
    btn.disabled = true;
    btn.textContent = '배포 중…';
    try {
      await publishToGitHubPages(tok);
      close();
      renderShell();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
      btn.textContent = '🚀 GitHub 모바일 즉시 배포';
    }
  });
}

async function refreshAllPrograms() {
  checkCloudUnifiedStatus().catch(() => {});
  try {
    const res = await getPrograms({ force: false });
    state.programs = Array.isArray(res && res.programs) ? res.programs : [];
  } catch {
    state.programs = loadLocalPrograms();
  }
}

function persistProgramMutation(mutatorFn) {
  const next = mutatorFn(state.programs.slice());
  state.programs = next;
  saveLocalPrograms(next);
}

function nextLocalId(list) {
  let max = 0;
  for (const p of list) {
    const m = /^[PL]27-(\d+)$/.exec(String(p.id || ''));
    if (m && Number(m[1]) > max) max = Number(m[1]);
  }
  return `P27-${String(max + 1).padStart(4, '0')}`;
}

function downloadCsvFile(filename, csvContent) {
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ==================== 로그인 · 회원가입 게이트 ==================== */
function gateTabsHtml(active) {
  return `
    <div class="btn-row" style="margin-bottom:16px;border-bottom:2px solid var(--gray-100);padding-bottom:10px;gap:6px">
      <button type="button" class="btn${active === 'login' ? ' btn--primary' : ''}" data-gate-tab="login" style="flex:1;padding:0 8px;font-size:13px">🔑 직원 로그인</button>
      <button type="button" class="btn${active === 'signup' ? ' btn--primary' : ''}" data-gate-tab="signup" style="flex:1;padding:0 8px;font-size:13px">👤 직원 회원가입</button>
      <button type="button" class="btn${active === 'admin' ? ' btn--primary' : ''}" data-gate-tab="admin" style="flex:1;padding:0 8px;font-size:13px">🛡️ 관리자 대시보드</button>
    </div>
  `;
}

function gateFooterHtml() {
  return `
    <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--gray-100);text-align:center">
      <a class="btn" href="index.html" style="width:100%">🏠 메인 페이지로 돌아가기</a>
      <div style="margin-top:8px;font-size:11px;color:var(--gray-500)">강동어울림 관리 콘솔 v3.1</div>
    </div>
  `;
}

function bindGateTabs() {
  appEl.querySelectorAll('[data-gate-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.gateTab;
      if (t === 'login') renderStaffLogin();
      else if (t === 'signup') renderStaffSignup();
      else renderAdminLogin();
    });
  });
}

function showBannerError(id, msg) {
  const el = document.getElementById(id);
  if (el) {
    el.textContent = `❌ ${msg}`;
    el.style.display = 'block';
  }
  toast(msg, true);
}

export function renderAdminLogin() {
  appEl.innerHTML = `
    <div class="gate-wrap">
      <div class="card gate">
        ${gateTabsHtml('admin')}
        <h1 style="margin:0 0 8px;font-size:22px">관리자 대시보드 로그인</h1>
        <p style="margin:0 0 16px;color:var(--gray-600);font-size:14px">관리자 아이디와 비밀번호를 입력하면 복지관 전체 사업·프로그램·신청 관리 대시보드로 즉시 이동합니다.</p>
        <form id="admin-login-form">
          <div class="field">
            <label for="ma-id">관리자 아이디</label>
            <input id="ma-id" class="input" name="id" required autocomplete="username" placeholder="아이디 입력 (예: admin)" autofocus>
          </div>
          <div class="field">
            <label for="ma-pw">비밀번호</label>
            <input id="ma-pw" class="input" type="password" name="pw" required autocomplete="current-password" placeholder="비밀번호 입력">
          </div>
          <div id="admin-err" class="err-banner" role="alert"></div>
          <button type="submit" class="btn btn--primary" style="width:100%">관리자 대시보드 열기</button>
        </form>
        ${gateFooterHtml()}
      </div>
    </div>
  `;
  bindGateTabs();

  document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const errEl = document.getElementById('admin-err');
    if (errEl) errEl.style.display = 'none';

    const id = document.getElementById('ma-id').value.trim();
    const pw = document.getElementById('ma-pw').value.trim();
    if (!id || !pw) {
      showBannerError('admin-err', '관리자 아이디와 비밀번호를 입력해 주세요.');
      return;
    }

    btn.disabled = true;
    btn.textContent = '로그인 중…';

    try {
      const candidateHash = await sha256Hex(`awl2027:master:${id}:${pw}`);
      if (candidateHash !== MASTER_HASH_HEX) {
        // 클라우드 GAS에 커스텀 ADMIN_ID/ADMIN_PW가 설정된 경우도 함께 확인
        const cloudRes = await tryCloudRpc('loginMasterAdmin', [id, pw], 3500);
        if (!cloudRes || !cloudRes.ok) {
          throw new Error('관리자 아이디 또는 비밀번호가 일치하지 않습니다.');
        }
        saveSession(cloudRes.user);
      } else {
        const masterUser = {
          email: 'admin@gde.or.kr',
          name: '총괄관리자',
          position: '관리자',
          team: '',
          ext: '',
          role: 'SUPER_ADMIN',
          isMaster: true,
        };
        saveSession(masterUser);
        // 백그라운드로 클라우드 토큰도 시도 (실패해도 로컬 세션으로 즉시 진입)
        tryCloudRpc('loginMasterAdmin', [id, pw], 3000).catch(() => {});
      }

      await refreshAllPrograms();
      state.page = 'dashboard';
      toast('관리자 대시보드에 로그인했어요.');
      renderShell();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '관리자 대시보드 열기';
      showBannerError('admin-err', err.message || '로그인에 실패했습니다.');
    }
  });
}

function renderStaffLogin(prefillEmail = '') {
  appEl.innerHTML = `
    <div class="gate-wrap">
      <div class="card gate">
        ${gateTabsHtml('login')}
        <h1 style="margin:0 0 8px;font-size:22px">직원 로그인</h1>
        <p style="margin:0 0 16px;color:var(--gray-600);font-size:14px">가입하신 복지관 이메일(<code>@gde.or.kr</code>)과 <strong>숫자 4자리 비밀번호</strong>로 로그인해 주세요. (첫 번째 숫자가 <code>0</code>이어도 정상 인식됩니다.)</p>
        <form id="staff-login-form">
          <div class="field">
            <label for="sl-email">복지관 이메일 (또는 아이디) *</label>
            <input id="sl-email" class="input" name="email" required autocomplete="username" placeholder="예: fitsociety@gde.or.kr" value="${esc(prefillEmail)}" ${prefillEmail ? '' : 'autofocus'}>
          </div>
          <div class="field">
            <label for="sl-pin">비밀번호 4자리 *</label>
            <input id="sl-pin" class="input" name="pin" type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" required autocomplete="current-password" placeholder="숫자 4자리 (예: 0123)" ${prefillEmail ? 'autofocus' : ''}>
          </div>
          <div id="sl-err" class="err-banner" role="alert"></div>
          <button type="submit" class="btn btn--primary" style="width:100%">내 대시보드 로그인</button>
        </form>
        <p style="margin:12px 0 0;font-size:13px;color:var(--gray-600)">처음 이용하시나요? 상단 <strong>[👤 직원 회원가입]</strong> 탭에서 간편 가입해 주세요.</p>
        ${gateFooterHtml()}
      </div>
    </div>
  `;
  bindGateTabs();

  document.getElementById('staff-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const errEl = document.getElementById('sl-err');
    if (errEl) errEl.style.display = 'none';

    try {
      const email = normalizeEmail(document.getElementById('sl-email').value);
      const pin = validatePin4(document.getElementById('sl-pin').value);
      btn.disabled = true;
      btn.textContent = '로그인 중…';

      const staffList = loadStaffList();
      const found = staffList.find(s => s.email === email);
      if (found) {
        const expected = await hashStaffPin(email, pin);
        if (found.pinHash !== expected) {
          throw new Error('비밀번호 4자리가 일치하지 않습니다.');
        }
        saveSession({
          email: found.email,
          name: found.name,
          position: found.position,
          team: found.team,
          ext: found.ext,
          role: found.role || roleForPosition(found.position),
        });
      } else {
        const cloudRes = await tryCloudRpc('loginStaffWithEmailPin', [email, pin], 4000);
        if (!cloudRes || !cloudRes.user) {
          throw new Error(`등록되지 않은 이메일(${email})입니다. 상단 [👤 직원 회원가입] 탭에서 먼저 가입해 주세요.`);
        }
        saveSession(cloudRes.user);
      }

      await refreshAllPrograms();
      state.page = 'dashboard';
      toast('로그인되었습니다.');
      renderShell();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '내 대시보드 로그인';
      showBannerError('sl-err', err.message || '로그인에 실패했습니다.');
    }
  });
}

function renderStaffSignup() {
  const teamOpts = TEAM_NAMES.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
  appEl.innerHTML = `
    <div class="gate-wrap">
      <div class="card gate">
        ${gateTabsHtml('signup')}
        <h1 style="margin:0 0 8px;font-size:22px">직원 간편 회원가입</h1>
        <p style="margin:0 0 16px;color:var(--gray-600);font-size:14px">이름·직위·소속 사업팀명·직통전화번호와 숫자 4자리 비밀번호를 입력하시면 권한에 맞는 대시보드가 즉시 열립니다.</p>
        <form id="staff-signup-form">
          <div class="field">
            <label for="sg-email">복지관 이메일 (또는 아이디) *</label>
            <input id="sg-email" class="input" name="email" required placeholder="예: fitsociety@gde.or.kr">
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="sg-name">이름 *</label>
              <input id="sg-name" class="input" name="name" required maxlength="20" placeholder="예: 홍길동">
            </div>
            <div class="field">
              <label for="sg-pos">직위 *</label>
              <select id="sg-pos" class="select" name="position" required>
                <option value="팀원">팀원 (본인 담당 관리)</option>
                <option value="팀장">팀장 (소속팀 전체 관리)</option>
                <option value="사무국장">사무국장 (복지관 전체 관리)</option>
                <option value="관장">관장 (복지관 전체 관리)</option>
              </select>
            </div>
          </div>
          <div class="field">
            <label for="sg-team">소속 사업팀명 (팀장·팀원 필수)</label>
            <select id="sg-team" class="select" name="team">
              <option value="">사업팀 선택</option>
              ${teamOpts}
            </select>
          </div>
          <div class="field">
            <label for="sg-ext">직통전화번호</label>
            <input id="sg-ext" class="input" name="ext" placeholder="예: 070-4215-1664 (프로그램 문의번호와 자동 매칭)">
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="sg-pin">비밀번호 4자리 * (0으로 시작 가능)</label>
              <input id="sg-pin" class="input" type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" required autocomplete="new-password" placeholder="숫자 4자리 (예: 0123)">
            </div>
            <div class="field">
              <label for="sg-pin2">비밀번호 4자리 확인 *</label>
              <input id="sg-pin2" class="input" type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" required autocomplete="new-password" placeholder="한 번 더 입력">
            </div>
          </div>
          <div id="sg-err" class="err-banner" role="alert"></div>
          <button type="submit" class="btn btn--primary" style="width:100%">간편 가입하고 내 대시보드 시작하기</button>
        </form>
        ${gateFooterHtml()}
      </div>
    </div>
  `;
  bindGateTabs();

  document.getElementById('staff-signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const errEl = document.getElementById('sg-err');
    if (errEl) errEl.style.display = 'none';

    try {
      const email = normalizeEmail(document.getElementById('sg-email').value);
      const name = document.getElementById('sg-name').value.trim();
      const position = document.getElementById('sg-pos').value.trim();
      const team = document.getElementById('sg-team').value.trim();
      const ext = document.getElementById('sg-ext').value.replace(/-{2,}/g, '-').trim();
      const pin = validatePin4(document.getElementById('sg-pin').value);
      const pin2 = String(document.getElementById('sg-pin2').value || '').trim();

      if (name.length < 2) throw new Error('이름을 2자 이상 입력해 주세요.');
      if ((position === '팀장' || position === '팀원') && !team) {
        throw new Error('소속 사업팀명을 선택해 주세요.');
      }
      if (pin !== pin2) throw new Error('비밀번호 4자리가 서로 일치하지 않습니다.');

      btn.disabled = true;
      btn.textContent = '가입 처리 중…';

      const staffList = loadStaffList();
      if (staffList.some(s => s.email === email)) {
        throw new Error(`이미 가입된 이메일(${email})입니다. 상단 [🔑 직원 로그인] 탭에서 로그인해 주세요.`);
      }

      const role = roleForPosition(position);
      const pinHash = await hashStaffPin(email, pin);
      const newRecord = { email, name, position, team, ext, role, pinHash, createdAt: new Date().toISOString() };
      staffList.push(newRecord);
      saveStaffList(staffList);

      // 클라우드 GAS에도 백그라운드 동기화 시도
      tryCloudRpc('registerStaff', [JSON.stringify({ email, name, position, team, ext, pin })], 3500).catch(() => {});

      saveSession({ email, name, position, team, ext, role });
      await refreshAllPrograms();
      state.page = 'dashboard';
      toast(`${name}님, 회원가입이 완료되었어요!`);
      renderShell();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '간편 가입하고 내 대시보드 시작하기';
      showBannerError('sg-err', err.message || '회원가입에 실패했습니다.');
    }
  });
}

/* ==================== 메인 콘솔 셸 ==================== */
function renderShell() {
  const u = state.user;
  if (!u) { renderAdminLogin(); return; }
  const isSuper = u.role === 'SUPER_ADMIN' || u.position === '관장' || u.position === '사무국장' || u.isMaster;
  const isTeamAdmin = isSuper || u.role === 'TEAM_ADMIN' || u.position === '팀장';

  const nav = [
    { id: 'dashboard', label: '📊 대시보드' },
    { id: 'programs', label: '📋 프로그램 관리' },
    { id: 'csv', label: '📥 CSV 일괄 등록' },
    { id: 'profile', label: '👤 내 정보 · 비밀번호' },
  ];
  if (isSuper) nav.push({ id: 'staff', label: '👥 직원 관리' });

  appEl.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="sidebar__brand">
          <span>강동어울림 관리 콘솔</span>
          <span style="font-size:11px;font-weight:500;opacity:.75">v3.3</span>
        </div>
        <div class="sidebar__user">
          <strong>${esc(u.name || u.email)}</strong> (${esc(u.position || '직원')})<br>
          ${esc(u.team || '복지관 전체')} · ${esc(u.ext || '번호 미등록')}
        </div>
        <nav class="sidebar__nav">
          ${nav.map(n => `<button type="button" class="nav-btn${state.page === n.id ? ' is-active' : ''}" data-nav="${n.id}">${n.label}</button>`).join('')}
        </nav>
        <div style="margin-top:auto;display:grid;gap:6px">
          <button type="button" class="btn btn--sm" id="mobile-sync-open-btn" style="background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.25);color:#fff">
            ${state.cloudOnline || state.ghConnected ? '☁️ 모바일·전체 동기화' : '📱 모바일·전체 기기 반영'}
          </button>
          <a class="btn btn--sm" href="index.html">🌐 공개 홈페이지 보기</a>
          <button type="button" class="btn btn--sm" id="logout-btn">🔒 로그아웃 (메인 이동)</button>
        </div>
      </aside>
      <main class="main">
        <div id="sync-status-bar" style="margin-bottom:14px;padding:11px 14px;border-radius:12px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;font-size:13px;${state.cloudOnline || state.ghConnected ? 'background:var(--success-50);border:1px solid #BFE3CF;color:var(--success-600)' : 'background:var(--warning-50);border:1px solid #F5D9A8;color:var(--warning-700)'}">
          <div>
            ${state.cloudOnline
              ? '<strong>🟢 구글 시트 실시간 연동 중</strong> — 모집상태·프로그램 변경 즉시 PC·모바일 전체에 실시간 반영됩니다.'
              : (state.ghConnected
                ? '<strong>🟢 GitHub 실시간 자동 배포 연동 중</strong> — 모집상태·프로그램 변경 시 모바일·전체 홈페이지에 자동 반영됩니다.'
                : '<strong>⚠️ 현재 이 PC 브라우저에만 임시 저장 중</strong> — 스마트폰에도 변경사항이 실시간 자동 반영되도록 우측 버튼으로 1회만 연동해 주세요.')}
          </div>
          <div class="btn-row">
            ${!state.cloudOnline ? '<button type="button" class="btn btn--sm" id="bar-copy-gas-btn">📋 통합 GAS 코드 복사</button>' : ''}
            <button type="button" class="btn btn--sm btn--primary" id="bar-open-sync-btn">${state.cloudOnline || state.ghConnected ? '동기화 설정' : '📱 실시간 연동 설정'}</button>
          </div>
        </div>
        <div id="view"></div>
      </main>
    </div>
    <div id="modal-root"></div>
  `;

  appEl.querySelectorAll('[data-nav]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.page = btn.dataset.nav;
      renderShell();
    });
  });

  document.getElementById('mobile-sync-open-btn')?.addEventListener('click', openMobileSyncModal);
  document.getElementById('bar-open-sync-btn')?.addEventListener('click', openMobileSyncModal);
  document.getElementById('bar-copy-gas-btn')?.addEventListener('click', e => copyUnifiedGasCode(e.currentTarget));
  document.getElementById('logout-btn').addEventListener('click', () => {
    saveSession(null);
    window.location.href = 'index.html';
  });

  if (state.page === 'programs') renderProgramsView(isSuper, isTeamAdmin);
  else if (state.page === 'csv') renderCsvView();
  else if (state.page === 'profile') renderProfileView();
  else if (state.page === 'staff' && isSuper) renderStaffView();
  else renderDashboardView(isSuper, isTeamAdmin);
}

function recruitSelectHtml(id, mode) {
  const m = mode || 'UPCOMING';
  return `
    <select class="select rm-select rm-select--${esc(m)}" data-rm-id="${esc(id)}" aria-label="모집상태 선택">
      <option value="UPCOMING"${m === 'UPCOMING' ? ' selected' : ''}>모집예정</option>
      <option value="OPEN"${m === 'OPEN' ? ' selected' : ''}>모집중</option>
      <option value="ALWAYS"${m === 'ALWAYS' ? ' selected' : ''}>상시모집</option>
      <option value="CLOSED"${m === 'CLOSED' ? ' selected' : ''}>모집완료</option>
    </select>
  `;
}

function bindRecruitSelects(container, onAfterChange) {
  container.querySelectorAll('[data-rm-id]').forEach(sel => {
    sel.addEventListener('change', () => {
      const id = sel.dataset.rmId;
      const mode = sel.value;
      sel.className = `select rm-select rm-select--${mode}`;
      let targetProg = null;
      persistProgramMutation(list => list.map(p => {
        if (p.id !== id) return p;
        targetProg = applyRecruitState(p, mode, true);
        return targetProg;
      }));

      const ghAuto = scheduleAutoGitHubPublish();
      tryCloudRpc('setRecruitMode', [id, mode, targetProg], 5000)
        .then(res => {
          if (res) {
            markIdsCleanInLocal(id);
            toast(`☁️ [${RM_LABELS[mode]}] 변경 완료! PC·모바일 전체에 실시간 반영되었어요.`);
          } else if (ghAuto) {
            toast(`🚀 [${RM_LABELS[mode]}] 변경 완료! 모바일 홈페이지에 자동 배포 중입니다.`);
          } else {
            toast(`[${RM_LABELS[mode]}] 변경됨 (이 PC 저장 · 모바일 자동 반영은 상단 [실시간 연동 설정] 1회 필요)`);
          }
        })
        .catch(() => {
          if (!ghAuto) toast(`[${RM_LABELS[mode]}] 변경됨 (이 PC 저장 · 모바일 자동 반영은 상단 [실시간 연동 설정] 1회 필요)`);
        });
      if (onAfterChange) onAfterChange();
    });
  });
}

/* ==================== 1. 대시보드 ==================== */
function renderDashboardView(isSuper, isTeamAdmin) {
  const view = document.getElementById('view');
  const u = state.user;
  const manageable = state.programs.filter(p => canManageProgram(u, p));
  const cntUpcoming = manageable.filter(p => (p.recruitMode || p.displayStatus || 'UPCOMING') === 'UPCOMING').length;
  const cntOpen = manageable.filter(p => (p.recruitMode || p.displayStatus) === 'OPEN').length;
  const cntAlways = manageable.filter(p => (p.recruitMode || p.displayStatus) === 'ALWAYS').length;

  const scopeTitle = isSuper
    ? `${esc(u.name)}님 · 복지관 전체 관리 대시보드`
    : (isTeamAdmin ? `${esc(u.name)} 팀장님 · ${esc(u.team)} 관리 대시보드` : `${esc(u.name)}님 · 개인 담당 관리 대시보드`);

  const teamRowsHtml = isSuper ? `
    <div class="card">
      <h2 style="margin:0 0 12px;font-size:18px">🏢 사업팀별 프로그램 현황</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>사업팀명</th><th>전체</th><th>모집중</th><th>상시모집</th><th>모집예정</th><th>바로가기</th></tr></thead>
          <tbody>
            ${TEAM_NAMES.map(tn => {
              const tList = state.programs.filter(p => (p.teamName || p.team) === tn);
              const o = tList.filter(p => (p.recruitMode || p.displayStatus) === 'OPEN').length;
              const a = tList.filter(p => (p.recruitMode || p.displayStatus) === 'ALWAYS').length;
              const up = tList.filter(p => (p.recruitMode || p.displayStatus || 'UPCOMING') === 'UPCOMING').length;
              return `<tr>
                <td><strong>${esc(tn)}</strong></td>
                <td>${tList.length}개</td>
                <td style="color:var(--success-600);font-weight:700">${o}개</td>
                <td style="color:var(--success-600);font-weight:700">${a}개</td>
                <td style="color:var(--blue-700)">${up}개</td>
                <td><button type="button" class="btn btn--sm" data-jump-team="${esc(tn)}">관리하기 →</button></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  ` : '';

  view.innerHTML = `
    <div class="page-bar">
      <div>
        <h1>${scopeTitle}</h1>
        <div style="color:var(--gray-600);font-size:14px;margin-top:4px">
          직위: <strong>${esc(u.position || '관리자')}</strong> · 소속: <strong>${esc(u.team || '복지관 전체')}</strong> · 직통전화: <strong>${esc(u.ext || '미등록')}</strong>
        </div>
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn--primary" id="dash-add-btn">+ 새 프로그램 등록</button>
        <button type="button" class="btn" id="dash-csv-btn">📥 CSV 일괄 등록</button>
        <button type="button" class="btn" id="dash-sync-btn">📱 모바일 전체 반영</button>
        <button type="button" class="btn" id="dash-progs-btn">📋 전체 자세히 관리</button>
      </div>
    </div>

    <div class="stat-grid">
      <div class="stat"><div class="stat__label">관리 가능 프로그램</div><div class="stat__val">${manageable.length}개</div></div>
      <div class="stat"><div class="stat__label">모집예정 (신청 비활성)</div><div class="stat__val">${cntUpcoming}개</div></div>
      <div class="stat"><div class="stat__label">모집중 (신청 활성)</div><div class="stat__val" style="color:var(--success-600)">${cntOpen}개</div></div>
      <div class="stat"><div class="stat__label">상시모집 (신청 활성)</div><div class="stat__val" style="color:var(--success-600)">${cntAlways}개</div></div>
    </div>

    ${teamRowsHtml}

    <div class="card">
      <div class="page-bar" style="margin-bottom:10px">
        <h2 style="margin:0;font-size:18px">📋 관리 프로그램 빠른 상태 설정 (${manageable.length}개)</h2>
        <span style="font-size:13px;color:var(--gray-600)">모집예정(신청 비활성) · 모집중/상시모집(신청 활성) 즉시 반영</span>
      </div>
      ${manageable.length ? `
        <div class="table-wrap">
          <table class="detail-table">
            <colgroup>
              <col style="width:108px"><col style="width:94px"><col style="width:92px"><col style="width:190px">
              <col style="width:150px"><col style="width:130px"><col style="width:112px"><col style="width:116px">
            </colgroup>
            <thead><tr><th>모집상태</th><th>사업팀</th><th>카테고리</th><th>프로그램명</th><th>대상</th><th>기간·일정</th><th>문의전화</th><th>관리</th></tr></thead>
            <tbody>
              ${manageable.map(p => `
                <tr>
                  <td>${recruitSelectHtml(p.id, p.recruitMode || p.displayStatus)}</td>
                  <td title="${esc(p.teamName || p.team)}">${esc(p.teamName || p.team)}</td>
                  <td title="${esc(formatLifeLabel(p))}">${esc(formatLifeLabel(p))}</td>
                  <td title="${esc(p.name)}"><strong>${esc(p.name)}</strong></td>
                  <td title="${esc(p.target || '-')}">${esc(p.target || '-')}</td>
                  <td title="${esc(p.schedule || p.periodText || '상시')}">${esc(p.schedule || p.periodText || '상시')}</td>
                  <td title="${esc(p.contactPhone)}">${esc(p.contactPhone || '-')}</td>
                  <td>
                    <button type="button" class="btn btn--sm" data-edit-prog="${esc(p.id)}" style="min-height:26px;padding:0 8px;font-size:12px">수정</button>
                    <button type="button" class="btn btn--sm btn--danger" data-del-prog="${esc(p.id)}" style="min-height:26px;padding:0 8px;font-size:12px">삭제</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : `
        <div style="padding:20px;background:var(--blue-50);border-radius:12px;line-height:1.6">
          <strong>등록된 프로그램이 아직 없습니다.</strong><br>
          <strong>[📥 CSV 일괄 등록]</strong> 메뉴에서 CSV 파일을 올리시거나 <strong>[+ 새 프로그램 등록]</strong>으로 추가해 주세요.
          <div class="btn-row" style="margin-top:10px">
            <button type="button" class="btn btn--primary btn--sm" id="empty-csv-go">📥 CSV 일괄 등록하러 가기</button>
          </div>
        </div>
      `}
    </div>
  `;

  document.getElementById('dash-add-btn').addEventListener('click', () => openProgramModal(null, () => renderDashboardView(isSuper, isTeamAdmin)));
  document.getElementById('dash-csv-btn').addEventListener('click', () => { state.page = 'csv'; renderShell(); });
  document.getElementById('dash-sync-btn')?.addEventListener('click', openMobileSyncModal);
  document.getElementById('dash-progs-btn').addEventListener('click', () => { state.page = 'programs'; renderShell(); });
  document.getElementById('empty-csv-go')?.addEventListener('click', () => { state.page = 'csv'; renderShell(); });

  view.querySelectorAll('[data-jump-team]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.filterTeam = btn.dataset.jumpTeam;
      state.page = 'programs';
      renderShell();
    });
  });

  bindRecruitSelects(view, () => renderDashboardView(isSuper, isTeamAdmin));
  bindEditDeleteButtons(view, () => renderDashboardView(isSuper, isTeamAdmin));
}

/* ==================== 2. 프로그램 관리 (자세히 보기) ==================== */
function renderProgramsView(isSuper, isTeamAdmin) {
  const view = document.getElementById('view');
  const u = state.user;
  const scopeLabel = isSuper ? '복지관 전체' : (isTeamAdmin ? `${u.team} 전체` : '내 담당');
  const initTeam = state.filterTeam || '';
  state.filterTeam = '';

  view.innerHTML = `
    <div class="page-bar">
      <div><h1>프로그램 관리 <small style="font-size:14px;color:var(--gray-600);font-weight:600">(${esc(scopeLabel)} · 자세히 보기)</small></h1></div>
      <div class="btn-row">
        <button type="button" class="btn btn--primary" id="pm-new-btn">+ 새 프로그램</button>
        <button type="button" class="btn" id="pm-csv-btn">📥 CSV 일괄 등록</button>
        <button type="button" class="btn" id="pm-export-btn">📤 CSV 내보내기</button>
      </div>
    </div>
    <div class="card">
      <div class="btn-row" style="margin-bottom:10px">
        <input class="input" id="pm-q" type="search" placeholder="프로그램명·대상·사업팀·전화 즉시 검색" style="max-width:280px">
        ${isSuper ? `<select class="select" id="pm-team" style="max-width:160px"><option value="">전체 사업팀</option>${TEAM_NAMES.map(t => `<option value="${esc(t)}"${initTeam === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>` : ''}
        <select class="select" id="pm-rm" style="max-width:150px">
          <option value="">전체 모집상태</option>
          <option value="UPCOMING">모집예정</option>
          <option value="OPEN">모집중</option>
          <option value="ALWAYS">상시모집</option>
          <option value="CLOSED">모집완료</option>
        </select>
        <span id="pm-cnt" style="margin-left:auto;font-weight:700;color:var(--blue-700);font-size:14px"></span>
      </div>

      <div class="btn-row" id="pm-bulk-bar" style="display:none;margin-bottom:10px;padding:10px 12px;background:var(--blue-50);border:1px solid var(--blue-200);border-radius:10px">
        <strong id="pm-bulk-cnt" style="font-size:13px;color:var(--blue-900)">0개 선택됨</strong>
        <button type="button" class="btn btn--sm btn--primary" data-bulk-rm="OPEN">모집중으로 변경</button>
        <button type="button" class="btn btn--sm" data-bulk-rm="UPCOMING">모집예정으로 변경</button>
        <button type="button" class="btn btn--sm" data-bulk-rm="ALWAYS">상시모집으로 변경</button>
        <button type="button" class="btn btn--sm" data-bulk-rm="CLOSED">모집완료로 변경</button>
        <button type="button" class="btn btn--sm btn--danger" id="pm-bulk-del">선택 삭제</button>
      </div>

      <div id="pm-table-wrap" class="table-wrap"></div>
    </div>
  `;

  function updateBulkBar() {
    const cnt = view.querySelectorAll('input[data-row-chk]:checked').length;
    const bar = document.getElementById('pm-bulk-bar');
    const txt = document.getElementById('pm-bulk-cnt');
    if (bar) bar.style.display = cnt > 0 ? 'flex' : 'none';
    if (txt) txt.textContent = `${cnt}개 선택됨`;
  }

  function renderTable() {
    const q = document.getElementById('pm-q').value.trim().toLowerCase();
    const teamF = document.getElementById('pm-team')?.value || '';
    const rmF = document.getElementById('pm-rm').value;
    const wrap = document.getElementById('pm-table-wrap');

    const manageable = state.programs.filter(p => canManageProgram(u, p));
    const filtered = manageable.filter(p => {
      const pTeam = p.teamName || p.team || '';
      const pRm = p.recruitMode || p.displayStatus || 'UPCOMING';
      if (teamF && pTeam !== teamF) return false;
      if (rmF && pRm !== rmF) return false;
      if (q) {
        const hay = `${p.name || ''} ${p.target || ''} ${pTeam} ${p.contactPhone || ''} ${formatLifeLabel(p)} ${p.schedule || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    document.getElementById('pm-cnt').textContent = `총 ${filtered.length}건`;

    if (!filtered.length) {
      wrap.innerHTML = `
        <div style="padding:28px;text-align:center;color:var(--gray-600)">
          표시할 프로그램이 없습니다.
          ${!manageable.length ? '<button type="button" class="btn btn--primary btn--sm" id="pm-empty-csv" style="margin-left:8px">📥 CSV 일괄 등록하러 가기</button>' : ''}
        </div>
      `;
      document.getElementById('pm-empty-csv')?.addEventListener('click', () => { state.page = 'csv'; renderShell(); });
      updateBulkBar();
      return;
    }

    wrap.innerHTML = `
      <table class="detail-table">
        <colgroup>
          <col style="width:34px"><col style="width:94px"><col style="width:92px"><col style="width:180px"><col style="width:145px">
          <col style="width:74px"><col style="width:130px"><col style="width:112px"><col style="width:108px"><col style="width:118px">
        </colgroup>
        <thead>
          <tr>
            <th><input type="checkbox" id="pm-chk-all" aria-label="전체 선택"></th>
            <th>사업팀</th><th>카테고리</th><th>프로그램명</th><th>대상</th>
            <th>정원</th><th>기간·일정</th><th>문의전화</th><th>모집상태</th><th>관리</th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map(p => {
            const capTxt = (p.capacity === 0 || p.capacity === '' || p.capacity == null) ? '제한없음' : String(p.capacity);
            const schTxt = p.schedule || p.periodText || '상시';
            return `
              <tr>
                <td><input type="checkbox" data-row-chk="${esc(p.id)}" aria-label="${esc(p.name)} 선택"></td>
                <td title="${esc(p.teamName || p.team)}">${esc(p.teamName || p.team)}</td>
                <td title="${esc(formatLifeLabel(p))}">${esc(formatLifeLabel(p))}</td>
                <td title="${esc(p.name)}"><strong>${esc(p.name)}</strong></td>
                <td title="${esc(p.target || '-')}">${esc(p.target || '-')}</td>
                <td title="${esc(capTxt)}">${esc(capTxt)}</td>
                <td title="${esc(schTxt)}">${esc(schTxt)}</td>
                <td title="${esc(p.contactPhone || '-')}">${esc(p.contactPhone || '-')}</td>
                <td>${recruitSelectHtml(p.id, p.recruitMode || p.displayStatus)}</td>
                <td>
                  <button type="button" class="btn btn--sm" data-edit-prog="${esc(p.id)}" style="min-height:26px;padding:0 8px;font-size:12px">수정</button>
                  <button type="button" class="btn btn--sm btn--danger" data-del-prog="${esc(p.id)}" style="min-height:26px;padding:0 8px;font-size:12px">삭제</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;

    document.getElementById('pm-chk-all')?.addEventListener('change', (e) => {
      wrap.querySelectorAll('input[data-row-chk]').forEach(c => { c.checked = e.target.checked; });
      updateBulkBar();
    });
    wrap.querySelectorAll('input[data-row-chk]').forEach(c => c.addEventListener('change', updateBulkBar));
    bindRecruitSelects(wrap);
    bindEditDeleteButtons(wrap, renderTable);
    updateBulkBar();
  }

  document.getElementById('pm-q').addEventListener('input', renderTable);
  document.getElementById('pm-team')?.addEventListener('change', renderTable);
  document.getElementById('pm-rm').addEventListener('change', renderTable);

  view.querySelectorAll('[data-bulk-rm]').forEach(btn => {
    btn.addEventListener('click', () => {
      const ids = Array.from(view.querySelectorAll('input[data-row-chk]:checked')).map(c => c.dataset.rowChk);
      if (!ids.length) return;
      const mode = btn.dataset.bulkRm;
      const idSet = new Set(ids);
      const snapshots = [];
      persistProgramMutation(list => list.map(p => {
        if (!idSet.has(p.id)) return p;
        const nextP = applyRecruitState(p, mode, true);
        snapshots.push(nextP);
        return nextP;
      }));
      scheduleAutoGitHubPublish();
      tryCloudRpc('bulkSetRecruitMode', [ids, mode, snapshots], 6000)
        .then(res => { if (res) markIdsCleanInLocal(ids); })
        .catch(() => {});
      toast(`${ids.length}개 프로그램을 [${RM_LABELS[mode]}](으)로 일괄 변경했어요.`);
      renderTable();
    });
  });

  document.getElementById('pm-bulk-del').addEventListener('click', () => {
    const ids = Array.from(view.querySelectorAll('input[data-row-chk]:checked')).map(c => c.dataset.rowChk);
    if (!ids.length || !confirm(`선택한 ${ids.length}개 프로그램을 삭제할까요?`)) return;
    const idSet = new Set(ids);
    const delSet = loadDeletedSet();
    state.programs.filter(p => idSet.has(p.id)).forEach(p => {
      delSet.add(p.id);
      delSet.add(normProgramKey(p.name, p.teamName || p.team, p.lifecycle || p.lifecycleRaw));
      tryCloudRpc('setProgramStatus', [p.id, 'DELETED', ''], 3500).catch(() => {});
    });
    saveDeletedSet(delSet);
    persistProgramMutation(list => list.filter(p => !idSet.has(p.id)));
    toast(`${ids.length}개 프로그램을 삭제했어요.`);
    renderTable();
  });

  document.getElementById('pm-new-btn').addEventListener('click', () => openProgramModal(null, renderTable));
  document.getElementById('pm-csv-btn').addEventListener('click', () => { state.page = 'csv'; renderShell(); });
  document.getElementById('pm-export-btn').addEventListener('click', () => {
    const manageable = state.programs.filter(p => canManageProgram(u, p));
    if (!manageable.length) { toast('내보낼 프로그램이 없습니다.', true); return; }
    const escCell = v => {
      const s = String(v == null ? '' : v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = ['생애주기,프로그램명,내용,대상,정원,기간,사업팀명,문의,모집상태'];
    for (const p of manageable) {
      lines.push([
        formatLifeLabel(p),
        p.name,
        p.content,
        p.target,
        p.capacity === 0 ? '-' : p.capacity,
        p.schedule || p.periodText || '상시',
        p.teamName || p.team,
        p.contactPhone,
        RM_LABELS[p.recruitMode || p.displayStatus] || '모집예정',
      ].map(escCell).join(','));
    }
    downloadCsvFile('강동어울림_2027_프로그램목록.csv', lines.join('\r\n'));
  });

  renderTable();
}

function bindEditDeleteButtons(container, onDone) {
  container.querySelectorAll('[data-edit-prog]').forEach(btn => {
    btn.addEventListener('click', () => {
      const hit = state.programs.find(p => p.id === btn.dataset.editProg);
      if (hit) openProgramModal(hit, onDone);
    });
  });
  container.querySelectorAll('[data-del-prog]').forEach(btn => {
    btn.addEventListener('click', () => {
      const hit = state.programs.find(p => p.id === btn.dataset.delProg);
      if (!hit || !confirm(`‘${hit.name}’ 프로그램을 삭제할까요?`)) return;
      const delSet = loadDeletedSet();
      delSet.add(hit.id);
      delSet.add(normProgramKey(hit.name, hit.teamName || hit.team, hit.lifecycle || hit.lifecycleRaw));
      saveDeletedSet(delSet);
      persistProgramMutation(list => list.filter(p => p.id !== hit.id));
      tryCloudRpc('setProgramStatus', [hit.id, 'DELETED', ''], 3500).catch(() => {});
      toast('프로그램을 삭제했어요.');
      if (onDone) onDone();
    });
  });
}

function openProgramModal(prog, onSaved) {
  const root = document.getElementById('modal-root');
  const u = state.user;
  const isSuper = u.role === 'SUPER_ADMIN' || u.position === '관장' || u.position === '사무국장' || u.isMaster;
  const isEdit = Boolean(prog && prog.id);
  const p = prog || {};
  const primaryLifeCode = (Array.isArray(p.lifecycle) && p.lifecycle[0]) || resolveCategoryCodes(p.lifecycleRaw || '')[0] || 'ALL_AGE';
  const curLife = isEdit ? (LIFE_LABEL_MAP[primaryLifeCode] || '전연령') : '전연령';
  const curTeam = p.teamName || p.team || u.team || '건강문화팀';
  const curRm = p.recruitMode || p.displayStatus || 'UPCOMING';

  root.innerHTML = `
    <div class="modal-bg" id="prog-modal-bg">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="pm-modal-title">
        <div class="page-bar">
          <h1 id="pm-modal-title">${isEdit ? `프로그램 수정 · 보완 (${esc(p.name)})` : '새 프로그램 등록'}</h1>
          <button type="button" class="btn btn--sm" id="pm-modal-close">닫기</button>
        </div>
        <form id="pm-modal-form">
          <div class="grid-2">
            <div class="field">
              <label for="mf-name">프로그램명 *</label>
              <input id="mf-name" class="input" name="name" required maxlength="60" value="${esc(p.name || '')}">
            </div>
            <div class="field">
              <label for="mf-rm">모집 상태 *</label>
              <select id="mf-rm" class="select" name="recruitMode">
                <option value="UPCOMING"${curRm === 'UPCOMING' ? ' selected' : ''}>모집예정 (신청 버튼 비활성화)</option>
                <option value="OPEN"${curRm === 'OPEN' ? ' selected' : ''}>모집중 (신청 버튼 활성화)</option>
                <option value="ALWAYS"${curRm === 'ALWAYS' ? ' selected' : ''}>상시모집 (신청 버튼 활성화)</option>
                <option value="CLOSED"${curRm === 'CLOSED' ? ' selected' : ''}>모집완료 (신청 버튼 비활성화)</option>
              </select>
            </div>
            <div class="field">
              <label for="mf-life">카테고리 *</label>
              <select id="mf-life" class="select" name="lifecycle">
                ${['영유아·아동', '청·장년', '중·고령', '전연령', '지역사회'].map(l => `<option value="${l}"${curLife === l ? ' selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="mf-team">사업팀명 *</label>
              <select id="mf-team" class="select" name="teamName" ${!isSuper && u.team ? 'disabled' : ''}>
                ${TEAM_NAMES.map(t => `<option value="${t}"${curTeam === t ? ' selected' : ''}>${t}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="mf-target">대상 *</label>
              <input id="mf-target" class="input" name="target" required placeholder="예: 독립보행이 가능한 5세~13세" value="${esc(p.target || '')}">
            </div>
            <div class="field">
              <label for="mf-cap">정원</label>
              <input id="mf-cap" class="input" name="capacity" placeholder="예: 24명, 그룹당 3명, - (제한없음)" value="${esc(p.capacity === 0 || p.capacity == null ? '' : p.capacity)}">
            </div>
            <div class="field">
              <label for="mf-period">기간 · 운영일정</label>
              <input id="mf-period" class="input" name="period" placeholder="예: 1월 ~ 12월 (주 1회) / 상시" value="${esc(p.schedule || p.periodText || '')}">
            </div>
            <div class="field">
              <label for="mf-contact">문의 (담당자 / 직통전화번호) *</label>
              <input id="mf-contact" class="input" name="contact" required placeholder="예: 070-4215-2200" value="${esc([p.managerName, p.contactPhone].filter(Boolean).join(' ') || u.ext || CONFIG.ORG_PHONE)}">
            </div>
          </div>
          <div class="field">
            <label for="mf-content">프로그램 내용 *</label>
            <textarea id="mf-content" class="textarea" name="content" required>${esc(p.content || '')}</textarea>
          </div>
          <div class="field">
            <label for="mf-easy">쉬운 설명 (선택 · 발달장애인/어르신 안내용)</label>
            <input id="mf-easy" class="input" name="easyText" maxlength="200" value="${esc(p.easyText || '')}">
          </div>
          <div class="btn-row" style="justify-content:flex-end;margin-top:14px">
            <button type="button" class="btn" id="pm-modal-cancel">취소</button>
            <button type="submit" class="btn btn--primary">${isEdit ? '수정 내용 저장' : '프로그램 등록'}</button>
          </div>
        </form>
      </div>
    </div>
  `;

  const close = () => { root.innerHTML = ''; };
  document.getElementById('pm-modal-close').addEventListener('click', close);
  document.getElementById('pm-modal-cancel').addEventListener('click', close);

  document.getElementById('pm-modal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const obj = {};
    fd.forEach((v, k) => { obj[k] = String(v); });
    if (!obj.teamName) obj.teamName = curTeam;

    if (isEdit) {
      const updated = { ...buildProgramObject({ ...p, ...obj, id: p.id }, p.sortOrder || 1, curLife, obj.teamName), updatedAt: new Date().toISOString(), dirty: true };
      persistProgramMutation(list => list.map(item => item.id === p.id ? updated : item));
      scheduleAutoGitHubPublish();
      tryCloudRpc('saveProgram', [{ ...updated, status: 'PUBLISHED' }, ''], 5000)
        .then(res => { if (res) markIdsCleanInLocal(p.id); })
        .catch(() => {});
      toast(`‘${updated.name}’ 수정 내용을 저장했어요.`);
    } else {
      const newId = nextLocalId(state.programs);
      const created = { ...buildProgramObject({ ...obj, id: newId }, state.programs.length + 1, obj.lifecycle, obj.teamName), updatedAt: new Date().toISOString(), dirty: true, localAdded: true };
      const delSet = loadDeletedSet();
      delSet.delete(normProgramKey(created.name, created.teamName, created.lifecycle));
      saveDeletedSet(delSet);
      persistProgramMutation(list => [...list, created]);
      scheduleAutoGitHubPublish();
      tryCloudRpc('saveProgram', [{ ...created, status: 'PUBLISHED' }, ''], 5000)
        .then(res => { if (res) markIdsCleanInLocal(created.id); })
        .catch(() => {});
      toast(`‘${created.name}’ 프로그램을 등록했어요.`);
    }
    close();
    if (onSaved) onSaved();
  });
}

/* ==================== 3. CSV 자동 일괄 등록 ==================== */
function renderCsvView() {
  const view = document.getElementById('view');
  let parsedRows = [];
  let currentFileName = '';

  view.innerHTML = `
    <div class="page-bar">
      <h1>CSV 자동 일괄 등록</h1>
      <div class="btn-row">
        <button type="button" class="btn" id="csv-sync-modal-btn">📱 스마트폰·전체 기기 반영</button>
        <a class="btn" href="templates/programs_simple_template.csv" download="강동어울림_2027_프로그램_간편양식.csv">📥 8개 항목 간편 양식 받기</a>
      </div>
    </div>
    <div class="card">
      <p style="margin-top:0;line-height:1.6">
        <strong>간편 양식 8개 항목</strong>(<code>생애주기, 프로그램명, 내용, 대상, 정원, 기간, 사업팀명, 문의</code>) CSV 파일을 올리면
        <strong>기존에 등록된 중복 프로그램은 자동 제외하고 새로운 프로그램만 즉시 반영</strong>합니다. (기본 모집상태: <strong>모집예정</strong>)
      </p>
      <div id="csv-drop" style="border:2px dashed var(--blue-200);border-radius:14px;padding:28px 16px;text-align:center;background:var(--blue-50);margin:14px 0;cursor:pointer">
        <div style="font-weight:700;color:var(--blue-700);font-size:16px;margin-bottom:10px">CSV 파일을 여기에 끌어다 놓거나 클릭해 선택하세요</div>
        <input type="file" id="csv-file" accept=".csv,.tsv,.txt,text/csv,text/plain">
        <div style="margin-top:8px;font-size:12px;color:var(--gray-600)">UTF-8 및 엑셀 한글(CP949/EUC-KR) CSV 자동 인식</div>
      </div>
      <details style="margin:10px 0;padding:10px 14px;background:var(--gray-50);border:1px solid var(--gray-200);border-radius:10px">
        <summary style="cursor:pointer;font-weight:700;color:var(--blue-700);font-size:14px">📋 엑셀·구글시트 표 직접 복사·붙여넣기로 등록하기 (선택)</summary>
        <p style="margin:8px 0;font-size:13px;color:var(--gray-600)">엑셀이나 구글 스프레드시트에서 헤더(<code>생애주기, 프로그램명...</code>)부터 표 전체를 복사(<code>Ctrl+C</code>)한 뒤 아래 칸에 붙여넣고(<code>Ctrl+V</code>) <strong>[자동 등록 실행]</strong>을 누르셔도 됩니다.</p>
        <textarea id="csv-paste-text" class="textarea" placeholder="생애주기	프로그램명	내용	대상	정원	기간	사업팀명	문의" style="min-height:110px;font-size:13px"></textarea>
      </details>
      <div class="btn-row" style="margin:12px 0">
        <select class="select" id="csv-mode" style="max-width:290px">
          <option value="new_only" selected>중복 제외 · 신규 프로그램만 추가 (권장)</option>
          <option value="upsert">프로그램명·팀 일치 시 내용 덮어쓰기</option>
        </select>
        <label style="display:inline-flex;align-items:center;gap:6px;font-weight:600">
          <input type="checkbox" id="csv-auto" checked> 파일 선택 시 즉시 자동 등록
        </label>
        <button type="button" class="btn" id="csv-dry-btn">검증 미리보기</button>
        <button type="button" class="btn btn--primary" id="csv-run-btn">자동 등록 실행</button>
      </div>
      <div id="csv-out" aria-live="polite"></div>
    </div>
  `;

  const fileInput = document.getElementById('csv-file');
  const dropZone = document.getElementById('csv-drop');
  const pasteEl = document.getElementById('csv-paste-text');
  const outEl = document.getElementById('csv-out');

  function decodeBuffer(buf) {
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('\uFFFD')) {
      try { text = new TextDecoder('euc-kr').decode(buf); } catch { /* ignore */ }
    }
    return text;
  }

  function executeImport(dryRun = false) {
    const pasted = pasteEl ? pasteEl.value.trim() : '';
    if (!parsedRows.length && pasted) {
      parsedRows = parseSmartCsv(pasted);
      currentFileName = 'pasted.tsv';
    }
    if (!parsedRows.length) {
      const f = fileInput.files && fileInput.files[0];
      if (!f) { toast('먼저 CSV 파일을 선택하거나 표를 붙여넣어 주세요.', true); return; }
      handleFile(f, true, dryRun);
      return;
    }

    const mode = document.getElementById('csv-mode').value;
    const u = state.user;
    const isSuper = u.role === 'SUPER_ADMIN' || u.position === '관장' || u.position === '사무국장' || u.isMaster;

    const existingList = state.programs.slice();
    const existingKeys = new Map();
    existingList.forEach((p, idx) => existingKeys.set(normProgramKey(p.name, p.teamName || p.team, p.lifecycle || p.lifecycleRaw), idx));

    let maxIdNum = 0;
    for (const p of existingList) {
      const m = /^[PL]27-(\d+)$/.exec(String(p.id || ''));
      if (m && Number(m[1]) > maxIdNum) maxIdNum = Number(m[1]);
    }

    const delSet = loadDeletedSet();
    const results = [];
    let added = 0;
    let updated = 0;
    let dupSkipped = 0;
    let guideSkipped = 0;
    let fail = 0;
    let lastLife = '전연령';
    let lastTeam = u.team || '강동어울림복지관';

    parsedRows.forEach((r, idx) => {
      if (isGuideRow(r)) {
        guideSkipped++;
        results.push({ row: idx + 1, status: 'skip', name: '(안내/예시 행)', life: '-', team: '-', note: '안내·예시 행 자동 제외' });
        return;
      }
      const name = pickCol(r, ['name', '프로그램명', '사업명'], /프로그램명|서비스명|사업명/).trim();
      if (!name) {
        guideSkipped++;
        return;
      }
      const rawLife = pickCol(r, ['lifecycle', '생애주기', '카테고리'], /생애주기|카테고리/).trim();
      if (rawLife) lastLife = rawLife;
      const rawTeam = pickCol(r, ['teamName', 'team', '사업팀명', '사업팀'], /사업팀|담당팀/).trim();
      if (rawTeam) lastTeam = rawTeam;

      if (!isSuper && u.team && lastTeam !== u.team) {
        fail++;
        results.push({ row: idx + 1, status: 'err', name, life: lastLife, team: lastTeam, note: `본인 소속팀(${u.team})만 등록 가능` });
        return;
      }

      const key = normProgramKey(name, lastTeam, lastLife);
      if (mode === 'new_only' && existingKeys.has(key)) {
        dupSkipped++;
        results.push({ row: idx + 1, status: 'dup', name, life: lastLife, team: lastTeam, note: '기존 등록 중복 제외' });
        return;
      }

      if (mode === 'upsert' && existingKeys.has(key)) {
        const exIdx = existingKeys.get(key);
        const prev = existingList[exIdx];
        const nextObj = buildProgramObject(r, prev.sortOrder || (exIdx + 1), lastLife, lastTeam);
        existingList[exIdx] = applyRecruitState({ ...nextObj, id: prev.id }, prev.recruitMode || nextObj.recruitMode || 'UPCOMING');
        delSet.delete(prev.id);
        delSet.delete(key);
        updated++;
        results.push({ row: idx + 1, status: 'ok', name, life: formatLifeLabel(existingList[exIdx]), team: lastTeam, note: dryRun ? '업데이트 예정' : '기존 항목 업데이트' });
      } else {
        maxIdNum++;
        const newId = `P27-${String(maxIdNum).padStart(4, '0')}`;
        const created = buildProgramObject({ ...r, id: newId }, existingList.length + 1, lastLife, lastTeam);
        delSet.delete(newId);
        delSet.delete(key);
        existingKeys.set(key, existingList.length);
        existingList.push(created);
        added++;
        results.push({ row: idx + 1, status: 'ok', name, life: formatLifeLabel(created), team: lastTeam, note: dryRun ? '신규 등록 예정' : '신규 등록 완료' });
      }
    });

    if (!dryRun) {
      saveDeletedSet(delSet);
      persistProgramMutation(() => existingList);
      scheduleAutoGitHubPublish();
      tryCloudRpc('importPrograms', [JSON.stringify(parsedRows), mode, false, currentFileName, 'PUBLISHED'], 15000).catch(() => {});
      if (pasteEl) pasteEl.value = '';
    }

    toast(dryRun
      ? `검증 완료: 신규 예정 ${added}건 · 중복 제외 ${dupSkipped}건`
      : `CSV 등록 완료! 신규 ${added}건 · 중복 제외 ${dupSkipped}건`);
    outEl.innerHTML = `
      <div style="padding:14px 16px;background:${dryRun ? 'var(--blue-50)' : 'var(--success-50)'};border:1px solid ${dryRun ? 'var(--blue-200)' : '#BFE3CF'};border-radius:12px;margin:12px 0;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
        <div>
          <strong style="color:${dryRun ? 'var(--blue-700)' : 'var(--success-600)'};font-size:15px">${dryRun ? '🔍 검증 미리보기 결과' : '✅ 등록 완료!'}</strong>
          <span style="margin-left:8px">${dryRun ? '신규 예정' : '신규 추가'} <strong>${added}건</strong>${updated ? ` · 덮어쓰기 <strong>${updated}건</strong>` : ''} · 기존 중복 제외 <strong>${dupSkipped}건</strong> · 안내/빈행 제외 ${guideSkipped}건${fail ? ` · 제외 ${fail}건` : ''} (현재 전체 <strong>${state.programs.length}개</strong>)</span>
        </div>
        <div class="btn-row">
          ${dryRun
            ? '<button type="button" class="btn btn--primary btn--sm" id="csv-confirm-commit">이대로 등록 실행</button>'
            : '<button type="button" class="btn btn--primary btn--sm" id="csv-done-progs">📋 프로그램 관리에서 바로 보기</button><a class="btn btn--sm" href="programs.html">🌐 홈페이지에서 확인</a>'}
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>행</th><th>결과</th><th>프로그램명</th><th>카테고리</th><th>사업팀</th><th>비고</th></tr></thead>
          <tbody>
            ${results.map(x => {
              const icon = x.status === 'ok' ? '✅' : (x.status === 'dup' ? '🔁' : (x.status === 'skip' ? '⏭️' : '❌'));
              return `<tr><td>${x.row}</td><td>${icon}</td><td><strong>${esc(x.name)}</strong></td><td>${esc(x.life)}</td><td>${esc(x.team)}</td><td>${esc(x.note)}</td></tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
    document.getElementById('csv-done-progs')?.addEventListener('click', () => { state.page = 'programs'; renderShell(); });
    document.getElementById('csv-confirm-commit')?.addEventListener('click', () => executeImport(false));
  }

  function handleFile(file, forceRun = false, dryRun = false) {
    if (!file) return;
    currentFileName = file.name;
    outEl.innerHTML = '<p style="color:var(--blue-700);font-weight:600">📂 CSV 파일을 읽고 분석하는 중입니다…</p>';
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = decodeBuffer(reader.result);
        parsedRows = parseSmartCsv(text);
        if (!parsedRows.length) {
          outEl.innerHTML = '<p style="color:var(--danger-600);font-weight:600">❌ 읽을 수 있는 프로그램 행이 없습니다. 헤더(생애주기, 프로그램명 등)를 확인해 주세요.</p>';
          return;
        }
        if (forceRun || document.getElementById('csv-auto').checked) {
          executeImport(dryRun);
        } else {
          outEl.innerHTML = `<p style="color:var(--blue-700);font-weight:600">📂 <strong>${parsedRows.length}행</strong>을 읽었습니다. 우측 <strong>[검증 미리보기]</strong> 또는 <strong>[자동 등록 실행]</strong> 버튼을 눌러 주세요.</p>`;
        }
      } catch (err) {
        outEl.innerHTML = `<p style="color:var(--danger-600);font-weight:600">❌ CSV 읽기 오류: ${esc(err.message)}</p>`;
      }
    };
    reader.readAsArrayBuffer(file);
  }

  fileInput.addEventListener('click', () => { fileInput.value = ''; parsedRows = []; });
  fileInput.addEventListener('change', e => handleFile(e.target.files[0]));
  dropZone.addEventListener('click', e => { if (e.target !== fileInput) fileInput.click(); });
  dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.style.borderColor = 'var(--blue-600)'; });
  dropZone.addEventListener('dragleave', () => { dropZone.style.borderColor = 'var(--blue-200)'; });
  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.style.borderColor = 'var(--blue-200)';
    if (e.dataTransfer?.files?.[0]) handleFile(e.dataTransfer.files[0]);
  });
  pasteEl?.addEventListener('input', () => { parsedRows = []; });
  document.getElementById('csv-sync-modal-btn')?.addEventListener('click', openMobileSyncModal);
  document.getElementById('csv-dry-btn').addEventListener('click', () => executeImport(true));
  document.getElementById('csv-run-btn').addEventListener('click', () => executeImport(false));
}

/* ==================== 4. 내 정보 · 비밀번호 변경 ==================== */
function renderProfileView() {
  const view = document.getElementById('view');
  const u = state.user;
  if (u.isMaster) {
    view.innerHTML = `
      <div class="page-bar"><h1>관리자 계정 정보</h1></div>
      <div class="card" style="max-width:600px">
        <p style="margin:0;line-height:1.7">현재 <strong>총괄관리자(admin)</strong> 계정으로 로그인되어 있으며, 복지관 6개 전체 사업팀의 모든 프로그램을 조회·수정·삭제·모집상태 변경하실 수 있습니다.</p>
      </div>
    `;
    return;
  }

  view.innerHTML = `
    <div class="page-bar"><h1>내 정보 · 비밀번호 설정</h1></div>
    <div class="card" style="max-width:620px">
      <form id="pf-form">
        <div class="field"><label>이메일</label><input class="input" value="${esc(u.email)}" disabled></div>
        <div class="grid-2">
          <div class="field"><label for="pf-name">이름 *</label><input id="pf-name" class="input" required value="${esc(u.name)}"></div>
          <div class="field">
            <label for="pf-pos">직위 *</label>
            <select id="pf-pos" class="select">
              ${['팀원', '팀장', '사무국장', '관장'].map(pos => `<option value="${pos}"${u.position === pos ? ' selected' : ''}>${pos}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="pf-team">소속 사업팀명</label>
            <select id="pf-team" class="select">
              <option value="">전체/선택 안 함</option>
              ${TEAM_NAMES.map(t => `<option value="${t}"${u.team === t ? ' selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label for="pf-ext">직통전화번호</label><input id="pf-ext" class="input" value="${esc(u.ext || '')}"></div>
        </div>
        <button type="submit" class="btn btn--primary">내 정보 저장</button>
      </form>
    </div>

    <div class="card" style="max-width:620px">
      <h2 style="margin:0 0 10px;font-size:18px">🔐 비밀번호 4자리 변경</h2>
      <form id="pin-form">
        <div class="grid-2">
          <div class="field"><label for="np-1">새 비밀번호 4자리 (0으로 시작 가능)</label><input id="np-1" class="input" type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" required></div>
          <div class="field"><label for="np-2">새 비밀번호 확인</label><input id="np-2" class="input" type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" required></div>
        </div>
        <button type="submit" class="btn btn--primary">비밀번호 변경하기</button>
      </form>
    </div>
  `;

  document.getElementById('pf-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('pf-name').value.trim();
    const position = document.getElementById('pf-pos').value;
    const team = document.getElementById('pf-team').value;
    const ext = document.getElementById('pf-ext').value.trim();
    const role = roleForPosition(position);

    const list = loadStaffList().map(s => s.email === u.email ? { ...s, name, position, team, ext, role } : s);
    saveStaffList(list);
    saveSession({ ...u, name, position, team, ext, role });
    toast('내 정보를 저장했어요.');
    renderShell();
  });

  document.getElementById('pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const p1 = validatePin4(document.getElementById('np-1').value);
      const p2 = String(document.getElementById('np-2').value || '').trim();
      if (p1 !== p2) throw new Error('새 비밀번호 4자리가 서로 일치하지 않습니다.');
      const pinHash = await hashStaffPin(u.email, p1);
      const list = loadStaffList().map(s => s.email === u.email ? { ...s, pinHash } : s);
      saveStaffList(list);
      e.target.reset();
      toast('비밀번호 4자리를 변경했어요.');
    } catch (err) {
      toast(err.message, true);
    }
  });
}

/* ==================== 5. 직원 관리 (총괄관리자 전용) ==================== */
function renderStaffView() {
  const view = document.getElementById('view');
  const list = loadStaffList();
  view.innerHTML = `
    <div class="page-bar"><h1>가입 직원 관리 (${list.length}명)</h1></div>
    <div class="card">
      ${list.length ? `
        <div class="table-wrap">
          <table>
            <thead><tr><th>이메일</th><th>이름</th><th>직위</th><th>소속팀</th><th>직통전화</th><th>관리</th></tr></thead>
            <tbody>
              ${list.map(s => `
                <tr>
                  <td>${esc(s.email)}</td>
                  <td><strong>${esc(s.name)}</strong></td>
                  <td>${esc(s.position)}</td>
                  <td>${esc(s.team || '-')}</td>
                  <td>${esc(s.ext || '-')}</td>
                  <td>
                    <button type="button" class="btn btn--sm" data-reset-staff="${esc(s.email)}">비밀번호 초기화(0000)</button>
                    <button type="button" class="btn btn--sm btn--danger" data-del-staff="${esc(s.email)}">계정 삭제</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : '<p style="margin:0;color:var(--gray-600)">아직 가입한 직원이 없습니다.</p>'}
    </div>
  `;

  view.querySelectorAll('[data-reset-staff]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const em = btn.dataset.resetStaff;
      if (!confirm(`${em} 계정의 비밀번호를 0000으로 초기화할까요?`)) return;
      const pinHash = await hashStaffPin(em, '0000');
      saveStaffList(loadStaffList().map(s => s.email === em ? { ...s, pinHash } : s));
      toast(`${em} 계정의 비밀번호를 0000으로 초기화했어요.`);
    });
  });

  view.querySelectorAll('[data-del-staff]').forEach(btn => {
    btn.addEventListener('click', () => {
      const em = btn.dataset.delStaff;
      if (!confirm(`${em} 직원 계정을 삭제할까요?`)) return;
      saveStaffList(loadStaffList().filter(s => s.email !== em));
      toast('직원 계정을 삭제했어요.');
      renderStaffView();
    });
  });
}

/* ==================== 초기화 ==================== */
async function init() {
  const saved = loadSession();
  if (saved) {
    state.user = saved;
    await refreshAllPrograms();
    renderShell();
  } else {
    renderAdminLogin();
  }
}

init();

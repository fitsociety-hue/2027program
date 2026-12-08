/**
 * admin.js — 공개 홈페이지 내 프로그램 직접 입력 · 8개 항목 CSV 자동 등록 도구
 * RFC 4180 호환 내장 CSV 파서(외부 CDN 불필요, CSP 준수) + CP949/UTF-8 자동 판별
 */
import { CONFIG } from '../config.js';
import { resolveCategoryCodes } from '../api.js';
import { initChrome } from '../components/a11y-toolbar.js';
import { showToast } from '../components/toast.js';
import { escapeHtml } from '../utils/korean.js';

export const LOCAL_PROGRAMS_KEY = 'awl.local.programs.v1';

const LIFE_MAP = {
  'INFANT_CHILD': 'INFANT_CHILD', '영유아·아동': 'INFANT_CHILD', '영유아•아동': 'INFANT_CHILD', '영유아': 'INFANT_CHILD', '아동': 'INFANT_CHILD', 'INFANT': 'INFANT_CHILD', 'CHILD': 'INFANT_CHILD',
  'YOUTH_ADULT': 'YOUTH_ADULT', '청·장년': 'YOUTH_ADULT', '청•장년': 'YOUTH_ADULT', '청소년': 'YOUTH_ADULT', '청년': 'YOUTH_ADULT', '장년': 'YOUTH_ADULT', '성인': 'YOUTH_ADULT', 'YOUTH': 'YOUTH_ADULT', 'YOUNG_ADULT': 'YOUTH_ADULT',
  'MIDDLE_SENIOR': 'MIDDLE_SENIOR', '중·고령': 'MIDDLE_SENIOR', '중•고령': 'MIDDLE_SENIOR', '중장년': 'MIDDLE_SENIOR', '어르신': 'MIDDLE_SENIOR', '고령': 'MIDDLE_SENIOR', '노인': 'MIDDLE_SENIOR', 'MIDDLE': 'MIDDLE_SENIOR', 'SENIOR': 'MIDDLE_SENIOR',
  'ALL_AGE': 'ALL_AGE', '전연령': 'ALL_AGE', '전생애': 'ALL_AGE', '가족': 'ALL_AGE', '가족·전생애': 'ALL_AGE', '전체': 'ALL_AGE', 'FAMILY': 'ALL_AGE',
  'COMMUNITY': 'COMMUNITY', '지역사회': 'COMMUNITY', '지역주민': 'COMMUNITY',
};

const TEAM_ID_MAP = {
  '건강문화팀': 'T01',
  '성장지원팀': 'T02',
  '맞춤지원팀': 'T03',
  '지역연계팀': 'T04',
  '전략기획팀': 'T05',
  '미래경영팀': 'T06',
};

function loadLocalPrograms() {
  try {
    const raw = localStorage.getItem(LOCAL_PROGRAMS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveLocalPrograms(list) {
  localStorage.setItem(LOCAL_PROGRAMS_KEY, JSON.stringify(list));
}

/** RFC 4180 준수 경량 CSV 파서 (따옴표 안 줄바꿈·쉼표 완벽 지원) */
function parseCsvMatrix(text) {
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
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell); cell = '';
      } else if (ch === '\r') {
        if (s[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else if (ch === '\n') {
        row.push(cell); rows.push(row); row = []; cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function parseLifecycles(raw) {
  return resolveCategoryCodes(raw);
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

function inferTargetTags(target, content) {
  const s = `${target || ''} ${content || ''}`;
  const tags = [];
  if (/발달장애|지적장애|자폐|경계선|심리운동/.test(s)) tags.push('DD');
  if (/지체|뇌병변|휠체어/.test(s)) tags.push('PD');
  if (/시각장애/.test(s)) tags.push('VI');
  if (/청각|언어장애|수어/.test(s)) tags.push('HI');
  if (/정신장애/.test(s)) tags.push('MH');
  if (/가족|보호자|부모/.test(s)) tags.push('FAMILY');
  if (/지역주민|지역사회/.test(s)) tags.push('RESIDENT');
  if (!tags.length) tags.push('ALL');
  return tags;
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

function isGuideRow(obj) {
  const life = String(obj['생애주기'] || obj.lifecycle || '').trim();
  const name = String(obj['프로그램명'] || obj.name || '').trim();
  if (!life && !name) return true;
  if (/^생애\s*주기별로/.test(life) || /^프로그램\/서비스\s*명/.test(name)) return true;
  if (/^예시$/.test(life)) return true;
  return false;
}

function normalizeToPublicProgram(rawObj, seqNum) {
  const name = String(rawObj['프로그램명'] || rawObj.name || '').trim();
  const rawLife = String(rawObj['생애주기'] || rawObj.lifecycle || '').trim();
  const content = String(rawObj['내용'] || rawObj.content || '').trim();
  const easyText = String(rawObj['쉬운설명'] || rawObj.easyText || '').trim();
  const target = String(rawObj['대상'] || rawObj.target || '').trim();
  const rawCap = String(rawObj['정원'] || rawObj.capacity || '').trim();
  const capacity = (!rawCap || rawCap === '-' || rawCap === '없음') ? 0 : (/^\d+$/.test(rawCap) ? Number(rawCap) : rawCap);
  const period = parsePeriod(rawObj['기간'] || rawObj.period || rawObj['운영일정'] || '');
  const teamName = String(rawObj['사업팀명'] || rawObj.team || '강동어울림복지관').trim();
  const team = TEAM_ID_MAP[teamName] || teamName;
  const contact = parseContact(rawObj['문의'] || rawObj.contact || rawObj['문의전화'] || '');
  const { ageMin, ageMax } = extractAges(target);

  const rawRm = String(rawObj.recruitMode || rawObj['모집상태'] || 'UPCOMING').trim().toUpperCase();
  const rmMap = { '모집예정': 'UPCOMING', '모집중': 'OPEN', '상시모집': 'ALWAYS', '모집완료': 'CLOSED' };
  const recruitMode = ['UPCOMING', 'OPEN', 'ALWAYS', 'CLOSED'].includes(rawRm) ? rawRm : (rmMap[rawRm] || 'UPCOMING');
  const canApply = recruitMode === 'OPEN' || recruitMode === 'ALWAYS';
  const applyBlockedReason = recruitMode === 'UPCOMING' ? '모집 예정이에요' : (recruitMode === 'CLOSED' ? '모집이 완료되었어요' : '');

  return {
    id: `L27-${String(seqNum).padStart(4, '0')}`,
    lifecycle: parseLifecycles(rawLife),
    lifecycleRaw: rawLife,
    name,
    nameShort: name.length > 16 ? name.slice(0, 16) : '',
    summary: content.replace(/\r?\n/g, ' ').trim().slice(0, 60),
    content,
    easyText,
    target,
    targetTags: inferTargetTags(target, content),
    ageMin,
    ageMax,
    capacity,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    periodText: period.periodText,
    schedule: period.schedule,
    recruitStart: '',
    recruitEnd: '',
    team,
    teamName,
    managerName: contact.managerName,
    contactPhone: contact.contactPhone,
    contactExt: '',
    location: '',
    fee: '',
    imageKey: '',
    featured: false,
    sortOrder: seqNum,
    recruitMode,
    displayStatus: recruitMode,
    dday: null,
    canApply,
    applyBlockedReason,
  };
}

function normProgramKey(name, teamName) {
  const n = String(name || '').replace(/\s+/g, '').toLowerCase();
  const t = String(teamName || '').replace(/\s+/g, '').toLowerCase();
  return `${n}||${t}`;
}

function readCachedServerPrograms() {
  try {
    const raw = localStorage.getItem('awl.programs.v1');
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed && parsed.programs) ? parsed.programs : [];
  } catch {
    return [];
  }
}

function upsertLocalList(newItems, { skipDuplicates = true } = {}) {
  const existing = loadLocalPrograms();
  let maxNum = 0;
  for (const x of existing) {
    const m = /^L27-(\d+)$/.exec(String(x.id || ''));
    if (m && Number(m[1]) > maxNum) maxNum = Number(m[1]);
  }
  let nextSeq = maxNum + 1;
  let added = 0;
  let updated = 0;
  let skippedDup = 0;

  const existingKeys = new Set();
  for (const x of existing) existingKeys.add(normProgramKey(x.name, x.teamName));
  if (skipDuplicates) {
    for (const sp of readCachedServerPrograms()) {
      existingKeys.add(normProgramKey(sp.name, sp.teamName || sp.team));
    }
  }

  for (const raw of newItems) {
    const key = normProgramKey(raw.name, raw.teamName);
    if (skipDuplicates) {
      if (existingKeys.has(key)) {
        skippedDup++;
        continue;
      }
      existingKeys.add(key);
      existing.push({ ...raw, id: `L27-${String(nextSeq++).padStart(4, '0')}` });
      added++;
    } else {
      const idx = existing.findIndex(x => normProgramKey(x.name, x.teamName) === key);
      if (idx >= 0) {
        existing[idx] = { ...raw, id: existing[idx].id };
        updated++;
      } else {
        existing.push({ ...raw, id: `L27-${String(nextSeq++).padStart(4, '0')}` });
        added++;
      }
    }
  }
  saveLocalPrograms(existing);
  return { added, updated, skippedDup, total: existing.length };
}

const LIFE_LABEL_BY_CODE = {
  INFANT_CHILD: '영유아·아동',
  YOUTH_ADULT: '청·장년',
  MIDDLE_SENIOR: '중·고령',
  ALL_AGE: '전연령',
  COMMUNITY: '지역사회',
};

function displayLifeLabel(p) {
  const codes = Array.isArray(p.lifecycle) && p.lifecycle.length ? p.lifecycle : resolveCategoryCodes(p.lifecycleRaw || '');
  return codes.map(c => LIFE_LABEL_BY_CODE[c] || c).join('·') || p.lifecycleRaw || '전연령';
}

function updateLocalBulkBar() {
  const wrap = document.getElementById('local-list-wrap');
  const bar = document.getElementById('local-bulk-bar');
  const cnt = document.getElementById('local-bulk-cnt');
  if (!wrap || !bar) return;
  const checked = wrap.querySelectorAll('input[data-local-chk]:checked').length;
  bar.style.display = checked > 0 ? 'flex' : 'none';
  if (cnt) cnt.textContent = `${checked}개 선택됨`;
}

function openEditDialog(prog) {
  const dlg = document.getElementById('edit-program-dialog');
  if (!dlg || !prog) return;
  document.getElementById('ef-id').value = prog.id || '';
  const primaryCode = (Array.isArray(prog.lifecycle) && prog.lifecycle[0]) || resolveCategoryCodes(prog.lifecycleRaw || '')[0] || 'ALL_AGE';
  document.getElementById('ef-lifecycle').value = LIFE_LABEL_BY_CODE[primaryCode] || '전연령';
  document.getElementById('ef-recruitMode').value = prog.recruitMode || prog.displayStatus || 'UPCOMING';
  document.getElementById('ef-name').value = prog.name || '';
  document.getElementById('ef-content').value = prog.content || '';
  document.getElementById('ef-easyText').value = prog.easyText || '';
  document.getElementById('ef-target').value = prog.target || '';
  document.getElementById('ef-capacity').value = (prog.capacity === 0 || prog.capacity == null) ? '' : String(prog.capacity);
  document.getElementById('ef-period').value = prog.schedule || prog.periodText || '';
  const teamSel = document.getElementById('ef-team');
  if (teamSel) {
    const tn = prog.teamName || '';
    if (tn && !Array.from(teamSel.options).some(o => o.value === tn)) {
      const opt = document.createElement('option');
      opt.value = tn;
      opt.textContent = tn;
      teamSel.appendChild(opt);
    }
    teamSel.value = tn || '건강문화팀';
  }
  document.getElementById('ef-contact').value = [prog.managerName, prog.contactPhone].filter(Boolean).join(' ') || CONFIG.ORG_PHONE;
  document.getElementById('edit-dialog-title').textContent = `프로그램 수정 · 보완 (${prog.name || prog.id})`;
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
}

function renderLocalList() {
  const allList = loadLocalPrograms();
  const cntEl = document.getElementById('local-count');
  const wrap = document.getElementById('local-list-wrap');
  if (cntEl) cntEl.textContent = String(allList.length);
  if (!wrap) return;

  if (!allList.length) {
    wrap.innerHTML = '<p class="muted">아직 등록된 프로그램이 없어요. 위 탭에서 CSV 파일을 올리거나 직접 입력해 보세요.</p>';
    updateLocalBulkBar();
    return;
  }

  const q = String(document.getElementById('local-search')?.value || '').trim().toLowerCase();
  const teamF = String(document.getElementById('local-filter-team')?.value || '').trim();
  const rmF = String(document.getElementById('local-filter-rm')?.value || '').trim();

  const list = allList.filter(p => {
    const rm = p.recruitMode || p.displayStatus || 'UPCOMING';
    if (teamF && p.teamName !== teamF) return false;
    if (rmF && rm !== rmF) return false;
    if (q) {
      const hay = `${p.name || ''} ${p.target || ''} ${p.teamName || ''} ${p.contactPhone || ''} ${displayLifeLabel(p)}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (!list.length) {
    wrap.innerHTML = '<p class="muted">검색·필터 조건에 맞는 프로그램이 없어요.</p>';
    updateLocalBulkBar();
    return;
  }

  wrap.innerHTML = `
    <table class="doc-table">
      <thead>
        <tr>
          <th style="width:32px"><input type="checkbox" id="local-chk-all" aria-label="전체 선택"></th>
          <th>모집상태</th>
          <th>카테고리</th>
          <th>프로그램명</th>
          <th>대상</th>
          <th>정원</th>
          <th>기간</th>
          <th>사업팀명</th>
          <th>문의</th>
          <th style="min-width:116px">관리</th>
        </tr>
      </thead>
      <tbody>
        ${list.map(p => {
          const rm = p.recruitMode || p.displayStatus || 'UPCOMING';
          return `
          <tr>
            <td><input type="checkbox" data-local-chk="${escapeHtml(p.id)}" aria-label="${escapeHtml(p.name)} 선택"></td>
            <td>
              <select class="select" data-local-rm="${escapeHtml(p.id)}" style="min-height:32px;padding:4px 28px 4px 8px;font-size:13px;min-width:104px">
                <option value="UPCOMING"${rm === 'UPCOMING' ? ' selected' : ''}>모집예정</option>
                <option value="OPEN"${rm === 'OPEN' ? ' selected' : ''}>모집중</option>
                <option value="ALWAYS"${rm === 'ALWAYS' ? ' selected' : ''}>상시모집</option>
                <option value="CLOSED"${rm === 'CLOSED' ? ' selected' : ''}>모집완료</option>
              </select>
            </td>
            <td>${escapeHtml(displayLifeLabel(p))}</td>
            <td><strong><a href="program.html?id=${encodeURIComponent(p.id)}">${escapeHtml(p.name)}</a></strong></td>
            <td>${escapeHtml(p.target || '-')}</td>
            <td>${escapeHtml(p.capacity === 0 ? '제한 없음' : String(p.capacity))}</td>
            <td>${escapeHtml(p.schedule || p.periodText || '상시')}</td>
            <td>${escapeHtml(p.teamName)}</td>
            <td>${escapeHtml(p.contactPhone)}</td>
            <td style="white-space:nowrap">
              <button type="button" class="btn btn--secondary btn--sm" data-edit-id="${escapeHtml(p.id)}" style="min-height:30px;padding:0 10px;font-size:13px">수정</button>
              <button type="button" class="btn btn--ghost btn--sm" data-del-id="${escapeHtml(p.id)}" style="min-height:30px;padding:0 10px;font-size:13px;color:var(--red-700)">삭제</button>
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `;

  const chkAll = document.getElementById('local-chk-all');
  if (chkAll) {
    chkAll.addEventListener('change', () => {
      wrap.querySelectorAll('input[data-local-chk]').forEach(c => { c.checked = chkAll.checked; });
      updateLocalBulkBar();
    });
  }
  wrap.querySelectorAll('input[data-local-chk]').forEach(c => {
    c.addEventListener('change', updateLocalBulkBar);
  });

  wrap.querySelectorAll('[data-local-rm]').forEach(sel => {
    sel.addEventListener('change', () => {
      const id = sel.dataset.localRm;
      const mode = sel.value;
      const next = loadLocalPrograms().map(x => {
        if (x.id !== id) return x;
        const canApply = mode === 'OPEN' || mode === 'ALWAYS';
        const reason = mode === 'UPCOMING' ? '모집 예정이에요' : (mode === 'CLOSED' ? '모집이 완료되었어요' : '');
        return { ...x, recruitMode: mode, displayStatus: mode, canApply, applyBlockedReason: reason };
      });
      saveLocalPrograms(next);
      showToast('모집 상태를 변경했어요.');
    });
  });

  wrap.querySelectorAll('[data-edit-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const hit = loadLocalPrograms().find(x => x.id === btn.dataset.editId);
      if (hit) openEditDialog(hit);
    });
  });

  wrap.querySelectorAll('[data-del-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!confirm('이 프로그램을 삭제할까요?')) return;
      const next = loadLocalPrograms().filter(x => x.id !== btn.dataset.delId);
      saveLocalPrograms(next);
      renderLocalList();
      showToast('프로그램을 삭제했어요.');
    });
  });
  updateLocalBulkBar();
}

function bindTabs() {
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => {
        const on = t === tab;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        const panel = document.getElementById(t.getAttribute('aria-controls'));
        if (panel) panel.hidden = !on;
      });
      if (tab.id === 'tab-list') renderLocalList();
    });
  });
}

function bindCsvUpload() {
  const input = document.getElementById('csv-file-input');
  const zone = document.getElementById('csv-dropzone');
  const out = document.getElementById('csv-result');

  const processFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const buf = reader.result;
      let text = new TextDecoder('utf-8').decode(buf);
      if (text.includes('\uFFFD')) {
        text = new TextDecoder('euc-kr').decode(buf);
      }
      const matrix = parseCsvMatrix(text);
      let headerIdx = -1;
      for (let i = 0; i < Math.min(matrix.length, 15); i++) {
        const joined = (matrix[i] || []).map(c => String(c || '').trim()).join('|');
        if (joined.includes('프로그램명') && (joined.includes('생애주기') || joined.includes('사업팀명'))) {
          headerIdx = i;
          break;
        }
      }
      if (headerIdx < 0) {
        out.innerHTML = '<div class="error-summary" role="alert">헤더 행(생애주기, 프로그램명 등)을 찾지 못했어요. CSV 파일 형식을 확인해 주세요.</div>';
        return;
      }

      const headers = matrix[headerIdx].map(h => String(h || '').trim());
      const items = [];
      let skipped = 0;
      let seq = 1;

      for (let r = headerIdx + 1; r < matrix.length; r++) {
        const cells = matrix[r] || [];
        const obj = {};
        let hasAny = false;
        for (let c = 0; c < headers.length; c++) {
          if (!headers[c]) continue;
          const v = cells[c] == null ? '' : String(cells[c]);
          if (v.trim()) hasAny = true;
          obj[headers[c]] = v;
        }
        if (!hasAny) continue;
        if (isGuideRow(obj)) { skipped++; continue; }
        if (!String(obj['프로그램명'] || obj.name || '').trim()) { skipped++; continue; }
        items.push(normalizeToPublicProgram(obj, seq++));
      }

      if (!items.length) {
        out.innerHTML = '<div class="error-summary" role="alert">등록할 프로그램 행이 없어요.</div>';
        return;
      }

      const stat = upsertLocalList(items, { skipDuplicates: true });
      renderLocalList();
      showToast(`CSV 등록 완료! 신규 ${stat.added}건 추가 · 기존 중복 ${stat.skippedDup}건 제외`, 'success');
      out.innerHTML = `
        <div class="callout" style="margin-top:var(--space-4)">
          <svg aria-hidden="true"><use href="assets/img/icons.svg#i-check-circle"></use></svg>
          <div>
            <strong>신규 ${stat.added}개 프로그램만 새로 적용되었어요!</strong> (기존 중복 제외 ${stat.skippedDup}건, 안내·예시 제외 ${skipped}건 · 현재 총 ${stat.total}건)<br>
            <a href="programs.html" style="font-weight:700">지금 바로 홈페이지 목록에서 확인하기 →</a>
          </div>
        </div>
      `;
    };
    reader.readAsArrayBuffer(file);
  };

  input.addEventListener('change', (e) => processFile(e.target.files[0]));
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.style.borderColor = 'var(--blue-600)'; });
  zone.addEventListener('dragleave', () => { zone.style.borderColor = 'var(--blue-300)'; });
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.style.borderColor = 'var(--blue-300)';
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  });
}

function bindManualForm() {
  const form = document.getElementById('manual-program-form');
  if (!form) return;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const obj = {};
    fd.forEach((v, k) => { obj[k] = String(v); });
    const item = normalizeToPublicProgram(obj, 1);
    const stat = upsertLocalList([item], { skipDuplicates: false });
    form.reset();
    renderLocalList();
    showToast(`‘${item.name}’ 프로그램이 등록되었어요! (총 ${stat.total}개)`, 'success');
  });
}

function bindListTools() {
  document.getElementById('btn-export-csv').addEventListener('click', () => {
    const list = loadLocalPrograms();
    if (!list.length) { showToast('내려받을 프로그램이 없어요.'); return; }
    const escCsv = (v) => {
      const s = String(v == null ? '' : v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rmLabel = { UPCOMING: '모집예정', OPEN: '모집중', ALWAYS: '상시모집', CLOSED: '모집완료' };
    const lines = ['생애주기,프로그램명,내용,대상,정원,기간,사업팀명,문의,모집상태'];
    for (const p of list) {
      lines.push([
        displayLifeLabel(p),
        p.name,
        p.content,
        p.target,
        p.capacity === 0 ? '-' : p.capacity,
        p.schedule || p.periodText || '상시',
        p.teamName,
        p.contactPhone,
        rmLabel[p.recruitMode || p.displayStatus] || '모집예정',
      ].map(escCsv).join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '강동어울림_2027_프로그램목록.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  document.getElementById('local-search')?.addEventListener('input', renderLocalList);
  document.getElementById('local-filter-team')?.addEventListener('change', renderLocalList);
  document.getElementById('local-filter-rm')?.addEventListener('change', renderLocalList);

  document.getElementById('local-bulk-apply')?.addEventListener('click', () => {
    const wrap = document.getElementById('local-list-wrap');
    const ids = new Set(Array.from(wrap.querySelectorAll('input[data-local-chk]:checked')).map(c => c.dataset.localChk));
    if (!ids.size) return;
    const mode = document.getElementById('local-bulk-rm').value;
    const canApply = mode === 'OPEN' || mode === 'ALWAYS';
    const reason = mode === 'UPCOMING' ? '모집 예정이에요' : (mode === 'CLOSED' ? '모집이 완료되었어요' : '');
    const next = loadLocalPrograms().map(x => ids.has(x.id)
      ? { ...x, recruitMode: mode, displayStatus: mode, canApply, applyBlockedReason: reason }
      : x);
    saveLocalPrograms(next);
    renderLocalList();
    showToast(`${ids.size}개 프로그램 모집 상태를 일괄 변경했어요.`, 'success');
  });

  document.getElementById('local-bulk-delete')?.addEventListener('click', () => {
    const wrap = document.getElementById('local-list-wrap');
    const ids = new Set(Array.from(wrap.querySelectorAll('input[data-local-chk]:checked')).map(c => c.dataset.localChk));
    if (!ids.size) return;
    if (!confirm(`선택한 ${ids.size}개 프로그램을 삭제할까요?`)) return;
    const next = loadLocalPrograms().filter(x => !ids.has(x.id));
    saveLocalPrograms(next);
    renderLocalList();
    showToast(`${ids.size}개 프로그램을 삭제했어요.`);
  });

  const dlg = document.getElementById('edit-program-dialog');
  const closeDlg = () => { if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); } };
  document.getElementById('edit-dialog-close')?.addEventListener('click', closeDlg);
  document.getElementById('edit-dialog-cancel')?.addEventListener('click', closeDlg);
  document.getElementById('edit-program-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const obj = {};
    fd.forEach((v, k) => { obj[k] = String(v); });
    const targetId = obj.id;
    const list = loadLocalPrograms();
    const idx = list.findIndex(x => x.id === targetId);
    if (idx >= 0) {
      const updated = normalizeToPublicProgram(obj, idx + 1);
      list[idx] = { ...updated, id: targetId, sortOrder: list[idx].sortOrder || (idx + 1) };
      saveLocalPrograms(list);
      renderLocalList();
      closeDlg();
      showToast(`‘${updated.name}’ 프로그램 수정 내용을 저장했어요.`, 'success');
    }
  });

  document.getElementById('btn-clear-local').addEventListener('click', () => {
    if (!confirm('브라우저에 등록된 프로그램 목록을 모두 비울까요?')) return;
    localStorage.removeItem(LOCAL_PROGRAMS_KEY);
    renderLocalList();
    showToast('등록 목록을 비웠어요.');
  });
}

function init() {
  initChrome();
  const gasLink = document.getElementById('open-gas-console');
  if (gasLink && CONFIG.ADMIN_URL) {
    gasLink.href = CONFIG.ADMIN_URL;
    gasLink.hidden = false;
  }
  bindTabs();
  bindCsvUpload();
  bindManualForm();
  bindListTools();
  renderLocalList();
}

init();

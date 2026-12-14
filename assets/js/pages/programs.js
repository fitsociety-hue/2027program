/**
 * programs.js — 프로그램 찾기 (목록 · 모바일 원탭 카테고리/사업팀 드로어 · 바텀시트 · URL 동기화)
 */
import { CONFIG } from '../config.js';
import { getMeta, getPrograms } from '../api.js';
import {
  DEFAULT_FILTERS,
  readFiltersFromUrl,
  syncFiltersToUrl,
  filterAndSortPrograms,
  countActiveFilters,
  resolveTeamName,
} from '../store.js';
import { initChrome } from '../components/a11y-toolbar.js';
import { renderProgramCard, renderSkeletonCards } from '../components/card.js';
import { renderChoiceChips, renderActiveFilterChips } from '../components/chips.js';
import { createBottomSheet } from '../components/bottom-sheet.js';
import { escapeHtml, safeKoreanHtml } from '../utils/korean.js';
import { telHref } from '../utils/format.js';

let meta = null;
let allPrograms = null;
let filters = readFiltersFromUrl();
let draftFilters = { ...filters };
let sheetCtrl = null;
let debounceTimer = null;
let openMobileDrawer = ''; // '' | 'life' | 'team'
let lastCatalogRefreshAt = 0;

async function silentRefreshCatalog() {
  if (Date.now() - lastCatalogRefreshAt < 2500) return;
  lastCatalogRefreshAt = Date.now();
  try {
    const res = await getPrograms({ force: true });
    if (res && Array.isArray(res.programs)) {
      allPrograms = res.programs;
      renderResults();
    }
  } catch { /* keep current list */ }
}

const STATUS_OPTIONS = [
  { code: 'OPEN', label: '모집중' },
  { code: 'UPCOMING', label: '모집예정' },
  { code: 'ALWAYS', label: '상시모집' },
];

function getSelectedTeamName(teamVal) {
  return resolveTeamName(teamVal, meta);
}

function getSelectedLifeLabel(lifeVal) {
  if (!lifeVal || !meta || !Array.isArray(meta.lifecycles)) return '';
  const hit = meta.lifecycles.find(l => l.code === lifeVal);
  return hit ? (hit.shortLabel || hit.label) : lifeVal;
}

function renderFilterGroups(container, state, prefix) {
  if (!container || !meta) return;
  const selectedTeamName = getSelectedTeamName(state.team);
  container.innerHTML = `
    <div class="filter-group" data-filter-section="status">
      <div class="filter-group__title">모집 상태</div>
      <div class="chip-list">${renderChoiceChips(STATUS_OPTIONS, state.status, `${prefix}-status`)}</div>
    </div>

    <div class="filter-group" data-filter-section="life">
      <div class="filter-group__title">카테고리</div>
      <div class="chip-list">${renderChoiceChips(meta.lifecycles || [], state.life, `${prefix}-life`)}</div>
    </div>

    <div class="filter-group" data-filter-section="team">
      <div class="filter-group__title">사업팀</div>
      <div class="chip-list">${renderChoiceChips((meta.teams || []).map(t => ({ ...t, code: t.name, shortName: t.name })), selectedTeamName, `${prefix}-team`)}</div>
    </div>
  `;
}

function renderMobileDrawers() {
  const lifeDrawer = document.getElementById('mobile-life-drawer');
  const teamDrawer = document.getElementById('mobile-team-drawer');
  const lifeBtn = document.getElementById('mobile-life-toggle');
  const teamBtn = document.getElementById('mobile-team-toggle');
  const lifeLabelEl = document.getElementById('mobile-life-label');
  const teamLabelEl = document.getElementById('mobile-team-label');

  const selectedLifeLabel = getSelectedLifeLabel(filters.life);
  const selectedTeamName = getSelectedTeamName(filters.team);

  if (lifeLabelEl) lifeLabelEl.textContent = selectedLifeLabel || '카테고리별';
  if (teamLabelEl) teamLabelEl.textContent = selectedTeamName || '사업팀별';

  if (lifeBtn) {
    lifeBtn.dataset.active = filters.life ? 'true' : 'false';
    lifeBtn.setAttribute('aria-expanded', openMobileDrawer === 'life' ? 'true' : 'false');
  }
  if (teamBtn) {
    teamBtn.dataset.active = selectedTeamName ? 'true' : 'false';
    teamBtn.setAttribute('aria-expanded', openMobileDrawer === 'team' ? 'true' : 'false');
  }

  if (lifeDrawer && meta) {
    lifeDrawer.hidden = openMobileDrawer !== 'life';
    const items = [{ code: '', label: '전체 카테고리' }, ...(meta.lifecycles || [])];
    lifeDrawer.innerHTML = `
      <div class="mobile-drawer__grid">
        ${items.map(it => {
          const active = String(filters.life || '') === String(it.code || '');
          return `
            <button type="button" class="chip mobile-drawer__opt" data-quick-life="${escapeHtml(it.code)}" aria-pressed="${active ? 'true' : 'false'}">
              <span>${escapeHtml(it.shortLabel || it.label)}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  if (teamDrawer && meta) {
    teamDrawer.hidden = openMobileDrawer !== 'team';
    const items = [{ name: '', label: '전체 사업팀' }, ...(meta.teams || []).map(t => ({ name: t.name, label: t.name }))];
    teamDrawer.innerHTML = `
      <div class="mobile-drawer__grid">
        ${items.map(it => {
          const active = String(selectedTeamName || '') === String(it.name || '');
          return `
            <button type="button" class="chip mobile-drawer__opt" data-quick-team="${escapeHtml(it.name)}" aria-pressed="${active ? 'true' : 'false'}">
              <span>${escapeHtml(it.label)}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }
}

function updateMobileBar() {
  const count = countActiveFilters(filters);
  const badge = document.getElementById('mobile-filter-count');
  if (badge) {
    badge.textContent = String(count);
    badge.hidden = count === 0;
  }
  document.querySelectorAll('[data-mobile-status]').forEach(btn => {
    const val = btn.dataset.mobileStatus || '';
    btn.setAttribute('aria-pressed', filters.status === val ? 'true' : 'false');
  });
  renderMobileDrawers();
}

function updateSheetPreviewCount() {
  const btn = document.getElementById('sheet-apply-btn');
  if (!btn || !allPrograms) return;
  const matched = filterAndSortPrograms(allPrograms, draftFilters, meta);
  btn.textContent = `${matched.length}개 결과 보기`;
}

function renderResults() {
  const grid = document.getElementById('program-grid');
  const countEl = document.getElementById('results-count');
  const activeEl = document.getElementById('active-filters');
  const sortEl = document.getElementById('sort-select');
  const searchEl = document.getElementById('catalog-search');
  const clearSearchBtn = document.getElementById('search-clear-btn');

  if (sortEl) sortEl.value = filters.sort;
  if (searchEl && searchEl.value !== filters.q) searchEl.value = filters.q;
  if (clearSearchBtn) clearSearchBtn.hidden = !filters.q;

  updateMobileBar();
  renderFilterGroups(document.getElementById('desktop-filter-body'), filters, 'desk');

  if (activeEl && meta) {
    const html = renderActiveFilterChips(filters, meta);
    activeEl.innerHTML = html;
    activeEl.hidden = !html;
  }

  if (!grid) return;
  if (!allPrograms) {
    grid.className = 'card-grid';
    grid.innerHTML = renderSkeletonCards(6);
    if (countEl) countEl.textContent = '프로그램을 불러오고 있어요…';
    return;
  }

  const matched = filterAndSortPrograms(allPrograms, filters, meta);
  if (countEl) {
    countEl.innerHTML = `총 <strong>${matched.length}</strong>개 프로그램`;
  }

  if (!matched.length) {
    const selectedTeamName = getSelectedTeamName(filters.team);
    const teamObj = selectedTeamName && meta && Array.isArray(meta.teams)
      ? meta.teams.find(t => t.name === selectedTeamName)
      : null;
    const phone = (teamObj && teamObj.phone) || (meta && meta.org && meta.org.phone) || CONFIG.ORG_PHONE;
    const hasAnyFilters = countActiveFilters(filters) > 0 || Boolean(filters.q);
    const isCatalogEmpty = allPrograms.length === 0;

    const emptyTitle = isCatalogEmpty
      ? '등록된 프로그램을 준비하고 있어요'
      : '조건에 맞는 프로그램이 없어요';
    const emptyDesc = isCatalogEmpty
      ? `${selectedTeamName ? `${selectedTeamName}의 ` : ''}2027년 프로그램 안내가 곧 게시될 예정이에요. 전화로 문의하시면 바로 안내해 드려요.`
      : '선택한 조건을 조금 줄이시거나 담당 부서에 전화로 편하게 문의해 보세요.';

    grid.className = '';
    grid.innerHTML = `
      <div class="state-box">
        <img src="assets/img/illust/empty.svg" alt="" width="192" height="144">
        <div class="state-box__title">${escapeHtml(emptyTitle)}</div>
        <p>${safeKoreanHtml(emptyDesc)}</p>
        <div class="btn-row">
          ${hasAnyFilters ? '<button type="button" class="btn btn--primary" data-reset-filters>필터 초기화</button>' : ''}
          <a class="btn btn--tel" href="${telHref(phone)}">
            <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
            ${escapeHtml(teamObj ? `${teamObj.name} ${phone}` : `${phone} 전화하기`)}
          </a>
        </div>
      </div>
    `;
    return;
  }

  grid.className = 'card-grid';
  grid.innerHTML = matched.map(renderProgramCard).join('');
}

function renderError() {
  const grid = document.getElementById('program-grid');
  const countEl = document.getElementById('results-count');
  const phone = (meta && meta.org && meta.org.phone) || CONFIG.ORG_PHONE;
  if (countEl) countEl.textContent = '목록을 불러오지 못했어요';
  if (!grid) return;
  grid.className = '';
  grid.innerHTML = `
    <div class="state-box">
      <img src="assets/img/illust/empty.svg" alt="" width="192" height="144">
      <div class="state-box__title">잠시 연결이 원활하지 않아요</div>
      <p>${safeKoreanHtml('네트워크 상태를 확인하고 다시 시도해 주세요. 전화로도 바로 안내해 드려요.')}</p>
      <div class="btn-row">
        <button type="button" class="btn btn--primary" id="retry-list-btn">
          <svg aria-hidden="true"><use href="assets/img/icons.svg#i-refresh"></use></svg>
          다시 시도
        </button>
        <a class="btn btn--tel" href="${telHref(phone)}">
          <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
          ${escapeHtml(phone)} 전화하기
        </a>
      </div>
    </div>
  `;
  const btn = document.getElementById('retry-list-btn');
  if (btn) btn.addEventListener('click', () => loadList(true));
}

function applyFilters(patch, { push = false } = {}) {
  filters = { ...filters, ...patch };
  syncFiltersToUrl(filters, { replace: !push });
  renderResults();
}

function toggleFilterValue(obj, key, value) {
  return { ...obj, [key]: obj[key] === value ? '' : value };
}

function bindEvents() {
  // 검색 입력 (300ms 디바운스)
  const searchForm = document.getElementById('catalog-search-form');
  const searchInput = document.getElementById('catalog-search');
  const clearBtn = document.getElementById('search-clear-btn');

  if (searchForm) {
    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(debounceTimer);
      applyFilters({ q: searchInput.value.trim() });
    });
  }
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      if (clearBtn) clearBtn.hidden = !searchInput.value;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        applyFilters({ q: searchInput.value.trim() });
      }, 300);
    });
  }
  if (clearBtn && searchInput) {
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearBtn.hidden = true;
      applyFilters({ q: '' });
      searchInput.focus();
    });
  }

  // 정렬
  const sortEl = document.getElementById('sort-select');
  if (sortEl) {
    sortEl.addEventListener('change', () => applyFilters({ sort: sortEl.value }));
  }

  // 데스크톱 필터 클릭
  const deskPanel = document.getElementById('desktop-filter-body');
  if (deskPanel) {
    deskPanel.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.deskStatus != null) applyFilters(toggleFilterValue(filters, 'status', btn.dataset.deskStatus));
      else if (btn.dataset.deskLife != null) applyFilters(toggleFilterValue(filters, 'life', btn.dataset.deskLife));
      else if (btn.dataset.deskTeam != null) applyFilters(toggleFilterValue(filters, 'team', btn.dataset.deskTeam));
    });
  }

  // 모바일 원탭 카테고리 / 사업팀 인라인 드로어
  const lifeToggle = document.getElementById('mobile-life-toggle');
  const teamToggle = document.getElementById('mobile-team-toggle');
  const lifeDrawer = document.getElementById('mobile-life-drawer');
  const teamDrawer = document.getElementById('mobile-team-drawer');

  if (lifeToggle) {
    lifeToggle.addEventListener('click', () => {
      openMobileDrawer = openMobileDrawer === 'life' ? '' : 'life';
      renderMobileDrawers();
    });
  }
  if (teamToggle) {
    teamToggle.addEventListener('click', () => {
      openMobileDrawer = openMobileDrawer === 'team' ? '' : 'team';
      renderMobileDrawers();
    });
  }
  if (lifeDrawer) {
    lifeDrawer.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quick-life]');
      if (!btn) return;
      const code = btn.dataset.quickLife || '';
      openMobileDrawer = '';
      applyFilters({ life: code && filters.life === code ? '' : code });
    });
  }
  if (teamDrawer) {
    teamDrawer.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quick-team]');
      if (!btn) return;
      const team = btn.dataset.quickTeam || '';
      const curTeam = getSelectedTeamName(filters.team);
      openMobileDrawer = '';
      applyFilters({ team: team && curTeam === team ? '' : team });
    });
  }

  // 모바일 모집상태 탭 (전체 / 모집중 / 모집예정 / 상시모집)
  document.querySelectorAll('[data-mobile-status]').forEach(btn => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.mobileStatus || '';
      applyFilters({ status: val ? (filters.status === val ? '' : val) : '' });
    });
  });

  // 모바일 상세 필터 바텀시트
  const sheetEl = document.getElementById('filter-sheet');
  const sheetBody = document.getElementById('sheet-filter-body');
  if (sheetEl) sheetCtrl = createBottomSheet(sheetEl);

  const openSheetBtn = document.getElementById('open-filter-sheet');
  if (openSheetBtn && sheetCtrl && sheetBody) {
    openSheetBtn.addEventListener('click', () => {
      openMobileDrawer = '';
      renderMobileDrawers();
      draftFilters = { ...filters };
      renderFilterGroups(sheetBody, draftFilters, 'sheet');
      updateSheetPreviewCount();
      sheetCtrl.open(openSheetBtn);
    });
  }

  if (sheetBody) {
    sheetBody.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.sheetStatus != null) draftFilters = toggleFilterValue(draftFilters, 'status', btn.dataset.sheetStatus);
      else if (btn.dataset.sheetLife != null) draftFilters = toggleFilterValue(draftFilters, 'life', btn.dataset.sheetLife);
      else if (btn.dataset.sheetTeam != null) draftFilters = toggleFilterValue(draftFilters, 'team', btn.dataset.sheetTeam);
      else return;
      renderFilterGroups(sheetBody, draftFilters, 'sheet');
      updateSheetPreviewCount();
    });
  }

  const sheetApply = document.getElementById('sheet-apply-btn');
  if (sheetApply && sheetCtrl) {
    sheetApply.addEventListener('click', () => {
      applyFilters(draftFilters);
      sheetCtrl.close();
    });
  }
  const sheetReset = document.getElementById('sheet-reset-btn');
  if (sheetReset && sheetBody) {
    sheetReset.addEventListener('click', () => {
      draftFilters = { ...DEFAULT_FILTERS, q: filters.q, sort: filters.sort };
      renderFilterGroups(sheetBody, draftFilters, 'sheet');
      updateSheetPreviewCount();
    });
  }

  // 적용된 필터 칩 해제 / 전체 초기화
  document.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove-filter]');
    if (rm) {
      const k = rm.dataset.removeFilter;
      applyFilters({ [k]: '' });
      return;
    }
    if (e.target.closest('[data-reset-filters]')) {
      openMobileDrawer = '';
      applyFilters({ ...DEFAULT_FILTERS, sort: filters.sort });
    }
  });

  // 뒤로가기/앞으로가기
  window.addEventListener('popstate', () => {
    filters = readFiltersFromUrl();
    openMobileDrawer = '';
    renderResults();
  });
}

async function loadList(force = false) {
  if (force) {
    allPrograms = null;
    renderResults();
  }
  try {
    const res = await getPrograms({
      force,
      onUpdate: (fresh) => {
        allPrograms = fresh.programs;
        renderResults();
      },
    });
    allPrograms = res.programs;
    renderResults();
  } catch {
    renderError();
  }
}

async function init() {
  initChrome();
  bindEvents();

  meta = await getMeta({
    onUpdate: (fresh) => {
      meta = fresh;
      initChrome(fresh);
      renderResults();
    },
  });
  initChrome(meta);
  renderResults();

  await loadList(false);
  lastCatalogRefreshAt = Date.now();

  window.addEventListener('pageshow', (e) => {
    if (e.persisted) silentRefreshCatalog();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') silentRefreshCatalog();
  });
}

init();

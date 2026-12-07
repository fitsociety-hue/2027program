/**
 * programs.js — 프로그램 찾기 (목록 · 필터 · 검색 · 바텀시트 · URL 동기화)
 */
import { CONFIG } from '../config.js';
import { getMeta, getPrograms } from '../api.js';
import {
  DEFAULT_FILTERS,
  readFiltersFromUrl,
  syncFiltersToUrl,
  filterAndSortPrograms,
  countActiveFilters,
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

function renderFilterGroups(container, state, prefix) {
  if (!container || !meta) return;
  const teamHit = (meta.teams || []).find(t => t.id === state.team || t.name === state.team);
  const selectedTeamName = teamHit ? teamHit.name : state.team;
  container.innerHTML = `
    <div class="filter-group">
      <div class="filter-group__title">모집 상태</div>
      <div class="chip-list">
        <button type="button" class="chip" data-${prefix}-open aria-pressed="${state.open ? 'true' : 'false'}">
          <svg class="chip__check" aria-hidden="true"><use href="assets/img/icons.svg#i-check"></use></svg>
          <span>모집중만 보기</span>
        </button>
      </div>
    </div>

    <div class="filter-group">
      <div class="filter-group__title">카테고리</div>
      <div class="chip-list">${renderChoiceChips(meta.lifecycles || [], state.life, `${prefix}-life`)}</div>
    </div>

    <div class="filter-group">
      <div class="filter-group__title">대상유형</div>
      <div class="chip-list">${renderChoiceChips(meta.targets || [], state.target, `${prefix}-target`)}</div>
    </div>

    <div class="filter-group">
      <div class="filter-group__title">연령대</div>
      <div class="chip-list">${renderChoiceChips(meta.ageGroups || [], state.age, `${prefix}-age`)}</div>
      <div class="age-form mt-2">
        <label for="${prefix}-age-num" class="sr-only">만 나이 직접 입력</label>
        <input id="${prefix}-age-num" type="text" inputmode="numeric" maxlength="3"
               class="input age-form__input" placeholder="만 나이"
               value="${/^\d+$/.test(state.age) ? escapeHtml(state.age) : ''}"
               data-${prefix}-age-input>
        <span class="muted">세</span>
      </div>
    </div>

    <div class="filter-group">
      <div class="filter-group__title">사업팀</div>
      <div class="chip-list">${renderChoiceChips((meta.teams || []).map(t => ({ ...t, code: t.name })), selectedTeamName, `${prefix}-team`)}</div>
    </div>
  `;
}

function updateMobileBar() {
  const count = countActiveFilters(filters);
  const badge = document.getElementById('mobile-filter-count');
  if (badge) {
    badge.textContent = String(count);
    badge.hidden = count === 0;
  }
  const openBtn = document.getElementById('mobile-open-toggle');
  if (openBtn) openBtn.setAttribute('aria-pressed', filters.open ? 'true' : 'false');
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
    const phone = (meta && meta.org && meta.org.phone) || CONFIG.ORG_PHONE;
    grid.className = '';
    grid.innerHTML = `
      <div class="state-box">
        <img src="assets/img/illust/empty.svg" alt="" width="192" height="144">
        <div class="state-box__title">조건에 맞는 프로그램이 없어요</div>
        <p>${safeKoreanHtml('선택한 조건을 조금 줄이시거나 복지관에 전화로 문의해 보세요.')}</p>
        <div class="btn-row">
          <button type="button" class="btn btn--primary" data-reset-filters>필터 초기화</button>
          <a class="btn btn--tel" href="${telHref(phone)}">
            <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
            ${escapeHtml(phone)} 전화하기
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
      if (btn.hasAttribute('data-desk-open')) applyFilters({ open: !filters.open });
      else if (btn.dataset.deskLife != null) applyFilters(toggleFilterValue(filters, 'life', btn.dataset.deskLife));
      else if (btn.dataset.deskTarget != null) applyFilters(toggleFilterValue(filters, 'target', btn.dataset.deskTarget));
      else if (btn.dataset.deskAge != null) applyFilters(toggleFilterValue(filters, 'age', btn.dataset.deskAge));
      else if (btn.dataset.deskTeam != null) applyFilters(toggleFilterValue(filters, 'team', btn.dataset.deskTeam));
    });
    deskPanel.addEventListener('input', (e) => {
      if (!e.target.hasAttribute('data-desk-age-input')) return;
      const num = e.target.value.replace(/\D/g, '').slice(0, 3);
      e.target.value = num;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => applyFilters({ age: num }), 250);
    });
  }

  // 모바일 바 & 바텀시트
  const sheetEl = document.getElementById('filter-sheet');
  const sheetBody = document.getElementById('sheet-filter-body');
  if (sheetEl) sheetCtrl = createBottomSheet(sheetEl);

  const openSheetBtn = document.getElementById('open-filter-sheet');
  if (openSheetBtn && sheetCtrl && sheetBody) {
    openSheetBtn.addEventListener('click', () => {
      draftFilters = { ...filters };
      renderFilterGroups(sheetBody, draftFilters, 'sheet');
      updateSheetPreviewCount();
      sheetCtrl.open(openSheetBtn);
    });
  }

  const mobileOpenToggle = document.getElementById('mobile-open-toggle');
  if (mobileOpenToggle) {
    mobileOpenToggle.addEventListener('click', () => applyFilters({ open: !filters.open }));
  }

  // 빠른 칩(생애주기/팀/대상) 클릭 시 바텀시트 열기
  document.querySelectorAll('[data-open-sheet]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!sheetCtrl || !sheetBody) return;
      draftFilters = { ...filters };
      renderFilterGroups(sheetBody, draftFilters, 'sheet');
      updateSheetPreviewCount();
      sheetCtrl.open(btn);
    });
  });

  if (sheetBody) {
    sheetBody.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.hasAttribute('data-sheet-open')) draftFilters = { ...draftFilters, open: !draftFilters.open };
      else if (btn.dataset.sheetLife != null) draftFilters = toggleFilterValue(draftFilters, 'life', btn.dataset.sheetLife);
      else if (btn.dataset.sheetTarget != null) draftFilters = toggleFilterValue(draftFilters, 'target', btn.dataset.sheetTarget);
      else if (btn.dataset.sheetAge != null) draftFilters = toggleFilterValue(draftFilters, 'age', btn.dataset.sheetAge);
      else if (btn.dataset.sheetTeam != null) draftFilters = toggleFilterValue(draftFilters, 'team', btn.dataset.sheetTeam);
      else return;
      renderFilterGroups(sheetBody, draftFilters, 'sheet');
      updateSheetPreviewCount();
    });
    sheetBody.addEventListener('input', (e) => {
      if (!e.target.hasAttribute('data-sheet-age-input')) return;
      const num = e.target.value.replace(/\D/g, '').slice(0, 3);
      e.target.value = num;
      draftFilters = { ...draftFilters, age: num };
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
      applyFilters({ [k]: k === 'open' ? false : '' });
      return;
    }
    if (e.target.closest('[data-reset-filters]')) {
      applyFilters({ ...DEFAULT_FILTERS, sort: filters.sort });
    }
  });

  // 뒤로가기/앞으로가기
  window.addEventListener('popstate', () => {
    filters = readFiltersFromUrl();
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
}

init();

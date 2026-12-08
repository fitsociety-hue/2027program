/**
 * home.js — 홈 화면 (index.html)
 */
import { CONFIG } from '../config.js';
import { getMeta, getPrograms } from '../api.js';
import { initChrome } from '../components/a11y-toolbar.js';
import { renderProgramCard, renderSkeletonCards } from '../components/card.js';
import { escapeHtml, safeKoreanHtml } from '../utils/korean.js';
import { telHref } from '../utils/format.js';

let currentMeta = null;
let currentPrograms = null;

function renderLifecycles(meta) {
  const el = document.getElementById('lifecycle-grid');
  if (!el || !meta || !meta.lifecycles) return;
  el.innerHTML = meta.lifecycles.map(item => `
    <li>
      <a class="life-tile" href="programs.html?life=${encodeURIComponent(item.code)}"
         aria-label="${escapeHtml(item.label)} (${escapeHtml(item.ageText || '')}) 프로그램 보기">
        <img src="assets/img/lifecycle/${escapeHtml(item.icon || 'family')}.svg" alt="" width="56" height="56">
        <span class="life-tile__label">${escapeHtml(item.shortLabel || item.label)}</span>
        ${item.ageText ? `<span class="life-tile__age">${escapeHtml(item.ageText)}</span>` : ''}
      </a>
    </li>
  `).join('');
}

function renderTargetsAndAges(meta) {
  const targetEl = document.getElementById('target-chips');
  if (targetEl && meta && meta.targets) {
    targetEl.innerHTML = meta.targets.map(t => `
      <li>
        <a class="chip" href="programs.html?target=${encodeURIComponent(t.code)}">
          <img src="assets/img/target/${escapeHtml(t.icon || 'all')}.svg" alt="" width="20" height="20">
          <span>${escapeHtml(t.label)}</span>
        </a>
      </li>
    `).join('');
  }

  const ageEl = document.getElementById('age-chips');
  if (ageEl && meta && meta.ageGroups) {
    ageEl.innerHTML = meta.ageGroups.map(g => `
      <li>
        <a class="chip" href="programs.html?age=${encodeURIComponent(g.code)}">
          <span>${escapeHtml(g.label)}</span>
        </a>
      </li>
    `).join('');
  }
}

function renderTeams(meta, programs) {
  const el = document.getElementById('team-list');
  if (!el || !meta || !meta.teams) return;
  const counts = {};
  if (Array.isArray(programs)) {
    for (const p of programs) {
      const tn = String(p.teamName || p.team || '').trim();
      if (tn) counts[tn] = (counts[tn] || 0) + 1;
    }
  }
  el.innerHTML = meta.teams.map(t => {
    const cnt = counts[t.name];
    return `
      <li>
        <a class="team-card" href="programs.html?team=${encodeURIComponent(t.name)}">
          <img src="assets/img/team/${escapeHtml(t.icon || 'planning')}.svg" alt="" width="44" height="44">
          <span class="team-card__name">${escapeHtml(t.name)}</span>
          <span class="team-card__meta">${Number.isFinite(cnt) ? `프로그램 ${cnt}개` : '프로그램 보기'}</span>
        </a>
      </li>
    `;
  }).join('');
}

function renderBentoAndOpen(programs) {
  const list = Array.isArray(programs) ? programs : [];
  const openList = list.filter(p => ['OPEN', 'CLOSING_SOON', 'ALWAYS'].includes(p.displayStatus));
  const soonList = list.filter(p => p.displayStatus === 'CLOSING_SOON');

  const openNum = document.getElementById('stat-open-count');
  const soonNum = document.getElementById('stat-soon-count');
  if (openNum) openNum.textContent = `${openList.length}개`;
  if (soonNum) soonNum.textContent = `${soonList.length}개`;

  const openHeading = document.getElementById('open-heading');
  const openDesc = document.getElementById('open-desc');
  const openMore = document.getElementById('open-more-link');
  if (openList.length > 0) {
    if (openHeading) openHeading.textContent = '지금 모집 중';
    if (openDesc) openDesc.textContent = '바로 참여 희망을 신청할 수 있는 프로그램이에요.';
    if (openMore) openMore.href = openList.some(p => p.displayStatus === 'OPEN' || p.displayStatus === 'CLOSING_SOON')
      ? 'programs.html?status=OPEN'
      : 'programs.html?status=ALWAYS';
  } else if (list.length > 0) {
    if (openHeading) openHeading.textContent = '2027 프로그램 미리보기';
    if (openDesc) openDesc.textContent = '모집 예정인 2027년 복지관 프로그램을 먼저 살펴보세요.';
    if (openMore) openMore.href = 'programs.html';
  }

  const container = document.getElementById('open-programs');
  if (!container) return;

  const picked = (openList.length ? openList : list).slice(0, 8);
  if (!picked.length) {
    container.className = '';
    container.innerHTML = `
      <div class="state-box">
        <img src="assets/img/illust/empty.svg" alt="" width="192" height="144">
        <div class="state-box__title">${safeKoreanHtml('등록된 프로그램이 아직 없어요')}</div>
        <p>${safeKoreanHtml('2027년 프로그램 안내가 곧 올라올 예정이에요. 궁금한 점은 전화로 문의해 주세요.')}</p>
        <div class="btn-row">
          <a class="btn btn--tel" href="${telHref(CONFIG.ORG_PHONE)}">
            <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
            ${escapeHtml(CONFIG.ORG_PHONE)} 전화하기
          </a>
        </div>
      </div>
    `;
    return;
  }

  container.className = 'hscroll';
  container.innerHTML = picked.map(renderProgramCard).join('');
  updateScrollButtons();
}

function renderLoadError() {
  const container = document.getElementById('open-programs');
  if (!container) return;
  const phone = (currentMeta && currentMeta.org && currentMeta.org.phone) || CONFIG.ORG_PHONE;
  container.className = '';
  container.innerHTML = `
    <div class="state-box">
      <img src="assets/img/illust/empty.svg" alt="" width="192" height="144">
      <div class="state-box__title">잠시 연결이 원활하지 않아요</div>
      <p>${safeKoreanHtml('잠시 후 다시 시도하시거나 복지관 대표전화로 편하게 문의해 주세요.')}</p>
      <div class="btn-row">
        <button type="button" class="btn btn--primary" id="retry-home-btn">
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
  const retry = document.getElementById('retry-home-btn');
  if (retry) retry.addEventListener('click', () => loadPrograms(true));
}

function updateScrollButtons() {
  const scroller = document.getElementById('open-programs');
  const prev = document.getElementById('open-prev');
  const next = document.getElementById('open-next');
  if (!scroller || !prev || !next || !scroller.classList.contains('hscroll')) return;
  prev.disabled = scroller.scrollLeft <= 4;
  next.disabled = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 4;
}

function bindHomeForms() {
  const searchForm = document.getElementById('hero-search-form');
  const searchInput = document.getElementById('hero-search-input');
  if (searchForm && searchInput) {
    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = searchInput.value.trim();
      window.location.href = q ? `programs.html?q=${encodeURIComponent(q)}` : 'programs.html';
    });
  }

  const ageForm = document.getElementById('age-search-form');
  const ageInput = document.getElementById('age-search-input');
  if (ageForm && ageInput) {
    ageForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = ageInput.value.replace(/\D/g, '');
      if (v === '') {
        ageInput.focus();
        return;
      }
      window.location.href = `programs.html?age=${encodeURIComponent(v)}`;
    });
  }

  const scroller = document.getElementById('open-programs');
  const prev = document.getElementById('open-prev');
  const next = document.getElementById('open-next');
  if (scroller && prev && next) {
    prev.addEventListener('click', () => scroller.scrollBy({ left: -320, behavior: 'smooth' }));
    next.addEventListener('click', () => scroller.scrollBy({ left: 320, behavior: 'smooth' }));
    scroller.addEventListener('scroll', updateScrollButtons, { passive: true });
    window.addEventListener('resize', updateScrollButtons, { passive: true });
  }
}

async function loadPrograms(force = false) {
  const container = document.getElementById('open-programs');
  if (container && !currentPrograms) {
    container.className = 'hscroll';
    container.innerHTML = renderSkeletonCards(4);
  }
  try {
    const res = await getPrograms({
      force,
      onUpdate: (fresh) => {
        currentPrograms = fresh.programs;
        renderBentoAndOpen(currentPrograms);
        renderTeams(currentMeta, currentPrograms);
      },
    });
    currentPrograms = res.programs;
    renderBentoAndOpen(currentPrograms);
    renderTeams(currentMeta, currentPrograms);
  } catch {
    renderLoadError();
  }
}

async function init() {
  initChrome();
  bindHomeForms();

  const meta = await getMeta({
    onUpdate: (fresh) => {
      currentMeta = fresh;
      initChrome(fresh);
      renderLifecycles(fresh);
      renderTargetsAndAges(fresh);
      renderTeams(fresh, currentPrograms);
    },
  });
  currentMeta = meta;
  initChrome(meta);
  renderLifecycles(meta);
  renderTargetsAndAges(meta);
  renderTeams(meta, currentPrograms);

  await loadPrograms(false);
}

init();

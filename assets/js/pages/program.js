/**
 * program.js — 프로그램 상세 화면 (program.html?id=P27-0001)
 */
import { CONFIG } from '../config.js';
import { getMeta, getProgramById, getPrograms } from '../api.js';
import { initChrome } from '../components/a11y-toolbar.js';
import {
  lifecycleInfo,
  thumbSrcForProgram,
  renderStatusBadges,
  renderProgramCard,
} from '../components/card.js';
import { showToast } from '../components/toast.js';
import { escapeHtml, safeKoreanHtml, renderSafeContent } from '../utils/korean.js';
import { fmtPeriodLong, ageRangeText, capacityText, telHref } from '../utils/format.js';

let meta = null;
let program = null;

function stopSpeech() {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function renderDetail(p) {
  program = p;
  document.title = `${p.name} · 어울림 프로그램 안내`;

  const mainEl = document.getElementById('detail-main');
  if (!mainEl) return;

  const primaryLife = (Array.isArray(p.lifecycle) && p.lifecycle[0]) || 'FAMILY';
  const life = lifecycleInfo(primaryLife);
  const lifeLabels = (Array.isArray(p.lifecycle) && p.lifecycle.length ? p.lifecycle : ['FAMILY'])
    .map(c => lifecycleInfo(c).label)
    .join(' · ');

  const phone = p.contactPhone || (meta && meta.org && meta.org.phone) || CONFIG.ORG_PHONE;
  const extText = p.contactExt ? ` (내선 ${p.contactExt})` : '';
  const ageStr = ageRangeText(p.ageMin, p.ageMax);
  const periodStr = fmtPeriodLong(p.periodStart, p.periodEnd, p.periodText);
  const statusRecruitLabel = {
    UPCOMING: '모집 예정',
    OPEN: '모집 중',
    CLOSING_SOON: '모집 중 (마감 임박)',
    ALWAYS: '상시 모집',
    ON_HOLD: '잠시 중단',
    CLOSED: '모집 완료',
  };
  const recruitStr = p.recruitStart || p.recruitEnd
    ? fmtPeriodLong(p.recruitStart, p.recruitEnd)
    : (statusRecruitLabel[p.displayStatus || p.recruitMode] || '모집 예정');
  const hasEasy = Boolean(p.easyText && p.easyText.trim());
  const canSpeak = 'speechSynthesis' in window;
  const applyAllowed = p.canApply && (!meta || meta.applyOpen !== false);
  const blockReason = !applyAllowed
    ? (p.applyBlockedReason || (meta && meta.applyOpen === false ? '현재 온라인 접수를 잠시 쉬고 있어요' : '지금은 신청할 수 없어요'))
    : '';

  const applyHref = `apply.html?id=${encodeURIComponent(p.id)}`;

  mainEl.innerHTML = `
    <div class="detail-grid">
      <div>
        <article class="detail-hero">
          <div class="detail-hero__img">
            <img src="${escapeHtml(thumbSrcForProgram(p))}" alt="" width="640" height="360">
          </div>
          <div class="detail-hero__body">
            <div class="detail-hero__badges">${renderStatusBadges(p)}</div>
            <div class="detail-hero__meta">
              <img src="assets/img/lifecycle/${escapeHtml(life.icon)}.svg" alt="" width="24" height="24">
              <span>${escapeHtml(lifeLabels)}${p.teamName ? ` · ${escapeHtml(p.teamName)}` : ''}</span>
            </div>
            <h1>${safeKoreanHtml(p.name)}</h1>
            ${p.summary ? `<p class="muted">${safeKoreanHtml(p.summary)}</p>` : ''}
          </div>
        </article>

        <div class="tabs" role="tablist" aria-label="프로그램 상세 정보 탭">
          <button type="button" class="tab-btn" role="tab" id="tab-intro" aria-controls="panel-intro" aria-selected="true">소개</button>
          ${hasEasy ? `<button type="button" class="tab-btn" role="tab" id="tab-easy" aria-controls="panel-easy" aria-selected="false">
            <svg class="icon" aria-hidden="true"><use href="assets/img/icons.svg#i-easy"></use></svg>쉬운 설명
          </button>` : ''}
          <button type="button" class="tab-btn" role="tab" id="tab-info" aria-controls="panel-info" aria-selected="false">운영 정보</button>
          <button type="button" class="tab-btn" role="tab" id="tab-contact" aria-controls="panel-contact" aria-selected="false">문의</button>
        </div>

        <section id="panel-intro" class="tab-panel" role="tabpanel" aria-labelledby="tab-intro">
          ${hasEasy ? `
            <div class="easy-card">
              <div class="easy-card__head">
                <span class="easy-card__title">
                  <svg class="icon" aria-hidden="true"><use href="assets/img/icons.svg#i-easy"></use></svg>
                  쉬운 설명
                </span>
                ${canSpeak ? `<button type="button" class="btn btn--secondary btn--sm" data-tts-btn>
                  <svg aria-hidden="true"><use href="assets/img/icons.svg#i-speaker"></use></svg>
                  <span>소리내어 듣기</span>
                </button>` : ''}
              </div>
              <p>${safeKoreanHtml(p.easyText)}</p>
            </div>
          ` : ''}
          <div class="prose">${renderSafeContent(p.content) || `<p>${safeKoreanHtml('자세한 내용은 담당자에게 문의해 주세요.')}</p>`}</div>
        </section>

        ${hasEasy ? `
          <section id="panel-easy" class="tab-panel" role="tabpanel" aria-labelledby="tab-easy" hidden>
            <div class="easy-card">
              <div class="easy-card__head">
                <span class="easy-card__title">
                  <svg class="icon" aria-hidden="true"><use href="assets/img/icons.svg#i-easy"></use></svg>
                  쉬운 말로 알아보기
                </span>
                ${canSpeak ? `<button type="button" class="btn btn--secondary btn--sm" data-tts-btn>
                  <svg aria-hidden="true"><use href="assets/img/icons.svg#i-speaker"></use></svg>
                  <span>소리내어 듣기</span>
                </button>` : ''}
              </div>
              <p>${safeKoreanHtml(p.easyText)}</p>
              <dl class="info-dl">
                <div class="info-dl__row"><dt>누가 참여하나요?</dt><dd>${safeKoreanHtml(p.target || '담당자 문의')}</dd></div>
                ${p.schedule ? `<div class="info-dl__row"><dt>언제 하나요?</dt><dd>${safeKoreanHtml(p.schedule)}</dd></div>` : ''}
                ${p.location ? `<div class="info-dl__row"><dt>어디서 하나요?</dt><dd>${safeKoreanHtml(p.location)}</dd></div>` : ''}
                <div class="info-dl__row"><dt>비용은 얼마인가요?</dt><dd>${safeKoreanHtml(p.fee || '담당자 문의')}</dd></div>
              </dl>
            </div>
          </section>
        ` : ''}

        <section id="panel-info" class="tab-panel" role="tabpanel" aria-labelledby="tab-info" hidden>
          <dl class="info-dl">
            <div class="info-dl__row"><dt>대상</dt><dd>${safeKoreanHtml(p.target || '-')}</dd></div>
            ${ageStr ? `<div class="info-dl__row"><dt>권장 연령</dt><dd>${safeKoreanHtml(ageStr)}</dd></div>` : ''}
            <div class="info-dl__row"><dt>정원</dt><dd>${escapeHtml(capacityText(p.capacity))}</dd></div>
            ${periodStr ? `<div class="info-dl__row"><dt>운영 기간</dt><dd>${safeKoreanHtml(periodStr)}</dd></div>` : ''}
            ${p.schedule ? `<div class="info-dl__row"><dt>운영 일정</dt><dd>${safeKoreanHtml(p.schedule)}</dd></div>` : ''}
            <div class="info-dl__row"><dt>모집 기간</dt><dd>${safeKoreanHtml(recruitStr)}</dd></div>
            ${p.location ? `<div class="info-dl__row"><dt>장소</dt><dd>${safeKoreanHtml(p.location)}</dd></div>` : ''}
            ${p.fee ? `<div class="info-dl__row"><dt>이용료</dt><dd>${safeKoreanHtml(p.fee)}</dd></div>` : ''}
            <div class="info-dl__row"><dt>담당 부서</dt><dd>${escapeHtml(p.teamName || p.team || '-')}</dd></div>
          </dl>
        </section>

        <section id="panel-contact" class="tab-panel" role="tabpanel" aria-labelledby="tab-contact" hidden>
          <div class="aside-card">
            <h3>담당자에게 문의하기</h3>
            <div class="contact-box">
              <p><strong>${escapeHtml(p.teamName || '강동어울림복지관')}</strong>${p.managerName ? ` · 담당 ${escapeHtml(p.managerName)}` : ''}</p>
              <a class="contact-box__phone" href="${telHref(phone)}">${escapeHtml(phone)}${escapeHtml(extText)}</a>
              <p class="muted">${escapeHtml((meta && meta.org && meta.org.hours) || CONFIG.ORG_HOURS)}</p>
            </div>
            <a class="btn btn--tel" href="${telHref(phone)}">
              <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
              전화 문의하기
            </a>
          </div>
        </section>
      </div>

      <aside class="detail-aside" aria-label="신청 및 문의">
        <div class="aside-card">
          <div class="callout">
            <svg aria-hidden="true"><use href="assets/img/icons.svg#i-info"></use></svg>
            <p>${safeKoreanHtml('온라인 신청은 참여 희망 접수예요. 담당자가 직접 연락드려 등록 절차를 안내해 드려요.')}</p>
          </div>
          ${applyAllowed
            ? `<a class="btn btn--primary btn--lg btn--block" href="${applyHref}">신청하기</a>`
            : `<button type="button" class="btn btn--primary btn--lg btn--block" disabled>${escapeHtml(blockReason)}</button>`}
          <a class="btn btn--tel btn--block" href="${telHref(phone)}">
            <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
            전화 문의 (${escapeHtml(phone)})
          </a>
        </div>

        <div class="aside-card">
          <h3>한눈에 보기</h3>
          <dl class="info-dl">
            <div class="info-dl__row"><dt>대상</dt><dd>${safeKoreanHtml(p.target || '-')}</dd></div>
            <div class="info-dl__row"><dt>정원</dt><dd>${escapeHtml(capacityText(p.capacity))}</dd></div>
            ${p.schedule ? `<div class="info-dl__row"><dt>일정</dt><dd>${safeKoreanHtml(p.schedule)}</dd></div>` : ''}
            ${p.fee ? `<div class="info-dl__row"><dt>이용료</dt><dd>${safeKoreanHtml(p.fee)}</dd></div>` : ''}
          </dl>
        </div>
      </aside>
    </div>
  `;

  // 모바일 하단 고정 CTA 바
  const ctaBar = document.getElementById('mobile-cta');
  if (ctaBar) {
    ctaBar.hidden = false;
    ctaBar.innerHTML = `
      <div class="cta-bar__inner">
        <a class="btn btn--tel" href="${telHref(phone)}" aria-label="담당자에게 전화 문의">
          <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
          전화 문의
        </a>
        ${applyAllowed
          ? `<a class="btn btn--primary" href="${applyHref}">신청하기</a>`
          : `<button type="button" class="btn btn--primary" disabled><span class="cta-bar__reason">${escapeHtml(blockReason)}</span></button>`}
      </div>
    `;
  }

  bindTabs(mainEl);
  bindTts(mainEl, p);
}

function bindTabs(root) {
  const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
  const activate = (tab) => {
    stopSpeech();
    tabs.forEach(t => {
      const selected = t === tab;
      t.setAttribute('aria-selected', selected ? 'true' : 'false');
      t.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(t.getAttribute('aria-controls'));
      if (panel) panel.hidden = !selected;
    });
  };
  tabs.forEach((tab, idx) => {
    tab.tabIndex = idx === 0 ? 0 : -1;
    tab.addEventListener('click', () => activate(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        const next = tabs[(idx + 1) % tabs.length];
        activate(next);
        next.focus();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const prev = tabs[(idx - 1 + tabs.length) % tabs.length];
        activate(prev);
        prev.focus();
      }
    });
  });
}

function bindTts(root, p) {
  let speaking = false;
  const buttons = root.querySelectorAll('[data-tts-btn]');
  const updateBtns = () => {
    buttons.forEach(b => {
      b.innerHTML = speaking
        ? `<svg aria-hidden="true"><use href="assets/img/icons.svg#i-stop"></use></svg><span>멈추기</span>`
        : `<svg aria-hidden="true"><use href="assets/img/icons.svg#i-speaker"></use></svg><span>소리내어 듣기</span>`;
    });
  };
  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      if (!('speechSynthesis' in window)) return;
      if (speaking) {
        stopSpeech();
        speaking = false;
        updateBtns();
        return;
      }
      stopSpeech();
      const text = `${p.name}. ${p.easyText}. 대상은 ${p.target || '담당자 문의'}입니다.`;
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'ko-KR';
      utter.rate = 0.92;
      utter.onend = () => { speaking = false; updateBtns(); };
      utter.onerror = () => { speaking = false; updateBtns(); };
      speaking = true;
      updateBtns();
      window.speechSynthesis.speak(utter);
    });
  });
  window.addEventListener('pagehide', stopSpeech);
}

async function renderRelated(current) {
  const sec = document.getElementById('related-section');
  const grid = document.getElementById('related-grid');
  if (!sec || !grid) return;
  try {
    const { programs } = await getPrograms();
    const curLives = new Set(Array.isArray(current.lifecycle) ? current.lifecycle : []);
    const related = programs
      .filter(p => p.id !== current.id)
      .map(p => {
        let score = 0;
        if (p.team && p.team === current.team) score += 2;
        if (Array.isArray(p.lifecycle) && p.lifecycle.some(l => curLives.has(l))) score += 3;
        if (p.canApply) score += 1;
        return { p, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map(x => x.p);

    if (!related.length) {
      sec.hidden = true;
      return;
    }
    sec.hidden = false;
    grid.innerHTML = related.map(renderProgramCard).join('');
  } catch {
    sec.hidden = true;
  }
}

function renderNotFound(msg) {
  const mainEl = document.getElementById('detail-main');
  const phone = (meta && meta.org && meta.org.phone) || CONFIG.ORG_PHONE;
  if (!mainEl) return;
  mainEl.innerHTML = `
    <div class="state-box">
      <img src="assets/img/illust/empty.svg" alt="" width="192" height="144">
      <div class="state-box__title">${escapeHtml(msg || '프로그램을 찾을 수 없어요')}</div>
      <p>${safeKoreanHtml('목록에서 다른 프로그램을 찾아보시거나 복지관에 전화로 문의해 주세요.')}</p>
      <div class="btn-row">
        <a class="btn btn--primary" href="programs.html">프로그램 목록 보기</a>
        <a class="btn btn--tel" href="${telHref(phone)}">
          <svg aria-hidden="true"><use href="assets/img/icons.svg#i-phone"></use></svg>
          ${escapeHtml(phone)} 전화하기
        </a>
      </div>
    </div>
  `;
}

function bindTopBar() {
  const shareBtn = document.getElementById('share-btn');
  if (shareBtn) {
    shareBtn.addEventListener('click', async () => {
      const shareData = {
        title: program ? `${program.name} — 강동어울림복지관` : document.title,
        text: program && program.summary ? program.summary : '강동어울림복지관 2027 프로그램 안내',
        url: window.location.href,
      };
      if (navigator.share) {
        try {
          await navigator.share(shareData);
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(window.location.href);
        showToast('링크를 복사했어요.', 'success');
      } catch {
        showToast('주소창의 링크를 직접 복사해 주세요.');
      }
    });
  }
}

async function init() {
  initChrome();
  bindTopBar();

  const id = new URLSearchParams(window.location.search).get('id');
  meta = await getMeta({
    onUpdate: (fresh) => {
      meta = fresh;
      initChrome(fresh);
      if (program) renderDetail(program);
    },
  });
  initChrome(meta);

  if (!id) {
    renderNotFound('선택된 프로그램이 없어요');
    return;
  }

  try {
    const p = await getProgramById(id, {
      onUpdate: (fresh) => {
        renderDetail(fresh);
      },
    });
    renderDetail(p);
    renderRelated(p);

    let lastDetailRefreshAt = Date.now();
    const silentRefreshDetail = async () => {
      if (Date.now() - lastDetailRefreshAt < 2500) return;
      lastDetailRefreshAt = Date.now();
      try {
        const freshList = await getPrograms({ force: true });
        const hit = freshList && Array.isArray(freshList.programs)
          ? freshList.programs.find(item => item.id === id)
          : null;
        if (hit && (!program || hit.displayStatus !== program.displayStatus || hit.canApply !== program.canApply || hit.name !== program.name)) {
          renderDetail(hit);
        }
      } catch { /* keep current detail */ }
    };
    window.addEventListener('pageshow', (e) => { if (e.persisted) silentRefreshDetail(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') silentRefreshDetail();
    });
  } catch (err) {
    renderNotFound(err && err.code === 'NOT_FOUND' ? '프로그램을 찾을 수 없어요' : '잠시 연결이 원활하지 않아요');
  }
}

init();

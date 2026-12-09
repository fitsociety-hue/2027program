/**
 * card.js — 프로그램 카드 · 상태 배지 · 스켈레톤 카드 렌더링
 */
import { escapeHtml, safeKoreanHtml, formatSlashTitle } from '../utils/korean.js';
import { fmtPeriodShort, capacityText, ddayText } from '../utils/format.js';

const LIFE_MAP = {
  INFANT_CHILD:  { label: '영유아·아동', icon: 'child' },
  YOUTH_ADULT:   { label: '청·장년',     icon: 'young_adult' },
  MIDDLE_SENIOR: { label: '중·고령',     icon: 'senior' },
  ALL_AGE:       { label: '전연령',      icon: 'family' },
  COMMUNITY:     { label: '지역사회',    icon: 'community' },
  // 기존 7단계 코드 하위 호환
  INFANT:      { label: '영유아·아동', icon: 'infant' },
  CHILD:       { label: '영유아·아동', icon: 'child' },
  YOUTH:       { label: '청·장년',     icon: 'youth' },
  YOUNG_ADULT: { label: '청·장년',     icon: 'young_adult' },
  MIDDLE:      { label: '중·고령',     icon: 'middle' },
  SENIOR:      { label: '중·고령',     icon: 'senior' },
  FAMILY:      { label: '전연령',      icon: 'family' },
};

export function lifecycleInfo(code) {
  return LIFE_MAP[code] || LIFE_MAP.ALL_AGE;
}

export function thumbSrcForProgram(p) {
  if (p.imageKey && /^[a-z0-9_-]+$/i.test(p.imageKey)) {
    return `assets/img/illust/thumb-${p.imageKey.toLowerCase()}.svg`;
  }
  const primaryLife = (Array.isArray(p.lifecycle) && p.lifecycle[0]) || 'FAMILY';
  const info = lifecycleInfo(primaryLife);
  return `assets/img/illust/thumb-${info.icon}.svg`;
}

/** 상태 배지 HTML (색 + 아이콘 + 글자 3중 표기) */
export function renderStatusBadges(p) {
  const badges = [];
  const st = p.displayStatus || 'OPEN';

  if (st === 'CLOSING_SOON') {
    badges.push(`<span class="badge badge--soon"><svg aria-hidden="true"><use href="assets/img/icons.svg#i-alarm"></use></svg>마감임박</span>`);
    if (Number.isFinite(p.dday)) {
      badges.push(`<span class="badge badge--dday">${escapeHtml(ddayText(p.dday))}</span>`);
    }
  } else if (st === 'OPEN') {
    badges.push(`<span class="badge badge--open"><svg aria-hidden="true"><use href="assets/img/icons.svg#i-open"></use></svg>모집중</span>`);
    if (Number.isFinite(p.dday) && p.dday >= 0) {
      badges.push(`<span class="badge badge--dday">${escapeHtml(ddayText(p.dday))}</span>`);
    }
  } else if (st === 'ALWAYS') {
    badges.push(`<span class="badge badge--open"><svg aria-hidden="true"><use href="assets/img/icons.svg#i-repeat"></use></svg>상시모집</span>`);
  } else if (st === 'UPCOMING') {
    badges.push(`<span class="badge badge--upcoming"><svg aria-hidden="true"><use href="assets/img/icons.svg#i-hourglass"></use></svg>모집예정</span>`);
    if (Number.isFinite(p.dday) && p.dday > 0) {
      badges.push(`<span class="badge badge--dday">${escapeHtml(ddayText(p.dday))}</span>`);
    }
  } else if (st === 'ON_HOLD') {
    badges.push(`<span class="badge badge--hold"><svg aria-hidden="true"><use href="assets/img/icons.svg#i-pause"></use></svg>잠시 중단</span>`);
  } else {
    badges.push(`<span class="badge badge--closed"><svg aria-hidden="true"><use href="assets/img/icons.svg#i-lock"></use></svg>모집완료</span>`);
  }

  return badges.join('');
}

/** 프로그램 카드 1개 (<li>) */
export function renderProgramCard(p) {
  const primaryLife = (Array.isArray(p.lifecycle) && p.lifecycle[0]) || 'FAMILY';
  const life = lifecycleInfo(primaryLife);
  const lifeLabels = (Array.isArray(p.lifecycle) && p.lifecycle.length ? p.lifecycle : ['FAMILY'])
    .map(c => lifecycleInfo(c).label)
    .slice(0, 2)
    .join('·');

  const hasShort = !!(p.nameShort && p.nameShort.trim() && p.nameShort.trim() !== p.name.trim());
  const period = fmtPeriodShort(p.periodStart, p.periodEnd, p.periodText);
  const sched = String(p.schedule || '').trim();
  const schedHasPeriod = /\d+\s*[~.\-–]\s*\d+\s*월|\d+\s*월|상시|반기|분기|연\s*\d+회|\d+\s*년/.test(sched);
  const dateLine = !sched
    ? period
    : (schedHasPeriod || !period || period === sched || sched.includes(period))
      ? sched
      : [period, sched].filter(Boolean).join(' · ');
  const cap = capacityText(p.capacity);
  const targetLine = [p.target, cap ? `정원 ${cap}` : ''].filter(Boolean).join(' · ');

  return `
    <li class="pcard-wrap">
      <article class="pcard">
        <div class="pcard__thumb">
          <img src="${escapeHtml(thumbSrcForProgram(p))}" alt="" width="400" height="240" loading="lazy" decoding="async">
          <div class="pcard__badges">${renderStatusBadges(p)}</div>
        </div>
        <div class="pcard__body">
          <div class="pcard__meta">
            <img src="assets/img/lifecycle/${escapeHtml(life.icon)}.svg" alt="" width="20" height="20">
            <span>${escapeHtml(lifeLabels)}${p.teamName ? ` · ${escapeHtml(p.teamName)}` : ''}</span>
          </div>
          <h3 class="pcard__title">
            <a href="program.html?id=${encodeURIComponent(p.id)}">
              <span class="t-full${hasShort ? ' has-short' : ''}">${formatSlashTitle(p.name)}</span>
              ${hasShort ? `<span class="t-m" aria-hidden="true">${formatSlashTitle(p.nameShort)}</span>` : ''}
            </a>
          </h3>
          ${p.summary ? `<p class="pcard__summary">${safeKoreanHtml(p.summary)}</p>` : ''}
          <ul class="pcard__facts">
            ${dateLine ? `<li><svg aria-hidden="true"><use href="assets/img/icons.svg#i-calendar"></use></svg><span>${safeKoreanHtml(dateLine)}</span></li>` : ''}
            ${targetLine ? `<li><svg aria-hidden="true"><use href="assets/img/icons.svg#i-users"></use></svg><span>${safeKoreanHtml(targetLine)}</span></li>` : ''}
          </ul>
        </div>
      </article>
    </li>
  `;
}

/** 스켈레톤 카드 n개 */
export function renderSkeletonCards(count = 6) {
  let html = '';
  for (let i = 0; i < count; i++) {
    html += `
      <li class="pcard-wrap" aria-hidden="true">
        <div class="pcard skeleton-card">
          <div class="skeleton skeleton--thumb"></div>
          <div class="pcard__body">
            <span class="skeleton skeleton--line skeleton--w40"></span>
            <span class="skeleton skeleton--line skeleton--w90"></span>
            <span class="skeleton skeleton--line skeleton--w70"></span>
          </div>
        </div>
      </li>
    `;
  }
  return html;
}

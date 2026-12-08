/**
 * chips.js — 필터 칩 · 적용된 필터 제거 칩 렌더링
 */
import { escapeHtml } from '../utils/korean.js';

/** 토글 칩 목록 HTML */
export function renderChoiceChips(items, selectedValue, dataAttr) {
  return items.map(it => {
    const val = String(it.code ?? it.id ?? it.value ?? '');
    const label = String(it.shortLabel || it.shortName || it.label || it.name || val);
    const fullLabel = String(it.label || it.name || label);
    const active = String(selectedValue || '') === val;
    return `
      <button type="button" class="chip" data-${dataAttr}="${escapeHtml(val)}"
              aria-pressed="${active ? 'true' : 'false'}"
              ${fullLabel !== label ? `aria-label="${escapeHtml(fullLabel)}" title="${escapeHtml(fullLabel)}"` : ''}>
        <svg class="chip__check" aria-hidden="true"><use href="assets/img/icons.svg#i-check"></use></svg>
        <span>${escapeHtml(label)}</span>
      </button>
    `;
  }).join('');
}

/** 적용된 필터 제거 칩 HTML */
export function renderActiveFilterChips(filters, meta) {
  const chips = [];
  const lifeMap = Object.fromEntries((meta.lifecycles || []).map(x => [x.code, x.label]));
  const teamMap = Object.fromEntries((meta.teams || []).map(x => [x.id, x.name]));
  const targetMap = Object.fromEntries((meta.targets || []).map(x => [x.code, x.label]));
  const ageMap = Object.fromEntries((meta.ageGroups || []).map(x => [x.code, x.label]));

  if (filters.life) {
    chips.push({ key: 'life', label: `카테고리: ${lifeMap[filters.life] || filters.life}` });
  }
  if (filters.team) {
    chips.push({ key: 'team', label: `사업팀: ${teamMap[filters.team] || filters.team}` });
  }
  if (filters.target) {
    chips.push({ key: 'target', label: `대상: ${targetMap[filters.target] || filters.target}` });
  }
  if (filters.age) {
    const ageLabel = ageMap[filters.age] || `만 ${filters.age}세`;
    chips.push({ key: 'age', label: `연령: ${ageLabel}` });
  }
  if (filters.status) {
    const STATUS_LABELS = { OPEN: '모집중', UPCOMING: '모집예정', ALWAYS: '상시모집', CLOSED: '모집완료' };
    chips.push({ key: 'status', label: `모집상태: ${STATUS_LABELS[filters.status] || filters.status}` });
  }
  if (filters.q) {
    chips.push({ key: 'q', label: `검색: “${filters.q}”` });
  }

  if (!chips.length) return '';

  const chipHtml = chips.map(c => `
    <button type="button" class="chip chip--removable" data-remove-filter="${escapeHtml(c.key)}"
            aria-label="${escapeHtml(c.label)} 필터 해제">
      <span>${escapeHtml(c.label)}</span>
      <svg aria-hidden="true"><use href="assets/img/icons.svg#i-close"></use></svg>
    </button>
  `).join('');

  return `${chipHtml}
    <button type="button" class="btn btn--ghost btn--sm" data-reset-filters>전체 초기화</button>`;
}

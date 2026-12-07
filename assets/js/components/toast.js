/**
 * toast.js — 접근성 준수 토스트 알림 (role="status" / 오류는 닫기 버튼)
 */
import { escapeHtml } from '../utils/korean.js';

let regionEl = null;

function ensureRegion() {
  if (regionEl && document.body.contains(regionEl)) return regionEl;
  regionEl = document.getElementById('toast-region');
  if (!regionEl) {
    regionEl = document.createElement('div');
    regionEl.id = 'toast-region';
    regionEl.className = 'toast-region';
    document.body.appendChild(regionEl);
  }
  return regionEl;
}

const ICON_MAP = {
  info: 'i-info',
  success: 'i-check-circle',
  error: 'i-alert',
};

/**
 * 토스트 표시
 * @param {string} message
 * @param {'info'|'success'|'error'} [type='info']
 */
export function showToast(message, type = 'info') {
  const region = ensureRegion();
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');

  const iconId = ICON_MAP[type] || 'i-info';
  el.innerHTML = `
    <svg aria-hidden="true"><use href="assets/img/icons.svg#${iconId}"></use></svg>
    <span class="toast__msg">${escapeHtml(message)}</span>
    <button type="button" class="toast__close" aria-label="알림 닫기">
      <svg aria-hidden="true"><use href="assets/img/icons.svg#i-close"></use></svg>
    </button>
  `;

  const remove = () => {
    if (el.parentNode) el.parentNode.removeChild(el);
  };
  el.querySelector('.toast__close').addEventListener('click', remove);
  region.appendChild(el);

  // 오류는 사용자가 직접 닫기 전까지 유지 (KWCAG)
  if (type !== 'error') {
    setTimeout(remove, 4200);
  }
  return remove;
}

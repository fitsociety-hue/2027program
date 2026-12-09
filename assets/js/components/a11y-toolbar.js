/**
 * a11y-toolbar.js — 접근성 툴바(글자 크기 · 고대비 · 투명효과 끄기) + 공통 헤더/푸터 초기화
 * 설정값은 개인정보가 아니므로 localStorage에 기억합니다.
 */
import { CONFIG } from '../config.js';
import { telHref } from '../utils/format.js';
import { showToast } from './toast.js';

const KEY_SCALE = 'awl.a11y.fontscale';
const KEY_CONTRAST = 'awl.a11y.contrast';
const KEY_TRANSP = 'awl.a11y.transparency';

function getState() {
  try {
    return {
      scale: Number(localStorage.getItem(KEY_SCALE)) || 1,
      contrast: localStorage.getItem(KEY_CONTRAST) === 'high',
      transpOff: localStorage.getItem(KEY_TRANSP) === 'off',
    };
  } catch {
    return { scale: 1, contrast: false, transpOff: false };
  }
}

export function applyA11yState(state) {
  const root = document.documentElement;
  const s = Math.min(3, Math.max(1, Number(state.scale) || 1));
  if (s === 1) root.removeAttribute('data-fontscale');
  else root.setAttribute('data-fontscale', String(s));

  if (state.contrast) root.setAttribute('data-contrast', 'high');
  else root.removeAttribute('data-contrast');

  if (state.transpOff) root.setAttribute('data-transparency', 'off');
  else root.removeAttribute('data-transparency');

  try {
    localStorage.setItem(KEY_SCALE, String(s));
    localStorage.setItem(KEY_CONTRAST, state.contrast ? 'high' : 'normal');
    localStorage.setItem(KEY_TRANSP, state.transpOff ? 'off' : 'on');
  } catch { /* ignore */ }

  syncControls(s, state.contrast, state.transpOff);
}

function syncControls(scale, contrast, transpOff) {
  document.querySelectorAll('[data-a11y-scale]').forEach(btn => {
    const target = Number(btn.dataset.a11yScale);
    if (Number.isFinite(target)) {
      btn.setAttribute('aria-pressed', String(target === scale));
    }
  });
  document.querySelectorAll('[data-a11y-action="font-up"]').forEach(btn => {
    btn.disabled = scale >= 3;
    btn.setAttribute('aria-label', `글자 크게 (현재 ${scale === 1 ? '보통' : scale === 2 ? '크게' : '아주 크게'})`);
  });
  document.querySelectorAll('[data-a11y-action="font-down"]').forEach(btn => {
    btn.disabled = scale <= 1;
  });
  document.querySelectorAll('[data-a11y-action="contrast"]').forEach(btn => {
    const attr = btn.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed';
    btn.setAttribute(attr, String(contrast));
  });
  document.querySelectorAll('[data-a11y-action="transparency"]').forEach(btn => {
    const attr = btn.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed';
    btn.setAttribute(attr, String(transpOff));
  });
}

function bindA11yEvents() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-a11y-action], [data-a11y-scale]');
    if (!btn) return;
    const st = getState();

    if (btn.dataset.a11yScale) {
      const next = Number(btn.dataset.a11yScale);
      applyA11yState({ ...st, scale: next });
      const label = next === 1 ? '보통 크기' : next === 2 ? '큰 글씨(115%)' : '아주 큰 글씨(130%)';
      showToast(`글자 크기를 ${label}로 바꿨어요.`);
      return;
    }

    const action = btn.dataset.a11yAction;
    if (action === 'font-cycle') {
      const next = st.scale >= 3 ? 1 : st.scale + 1;
      applyA11yState({ ...st, scale: next });
      const label = next === 1 ? '보통 크기' : next === 2 ? '큰 글씨(115%)' : '아주 큰 글씨(130%)';
      showToast(`글자 크기를 ${label}로 바꿨어요.`);
    } else if (action === 'font-up') {
      const next = Math.min(3, st.scale + 1);
      applyA11yState({ ...st, scale: next });
      showToast(next === 2 ? '글자를 크게(115%) 바꿨어요.' : '글자를 아주 크게(130%) 바꿨어요.');
    } else if (action === 'font-down') {
      const next = Math.max(1, st.scale - 1);
      applyA11yState({ ...st, scale: next });
      showToast(next === 1 ? '글자 크기를 보통으로 되돌렸어요.' : '글자 크기를 한 단계 줄였어요.');
    } else if (action === 'contrast') {
      const next = !st.contrast;
      applyA11yState({ ...st, contrast: next });
      showToast(next ? '고대비 화면을 켰어요.' : '고대비 화면을 껐어요.');
    } else if (action === 'transparency') {
      const next = !st.transpOff;
      applyA11yState({ ...st, transpOff: next });
      showToast(next ? '투명 효과를 껐어요.' : '투명 효과를 켰어요.');
    }
  });
}

function bindMobileMenu() {
  const menuBtn = document.getElementById('mobile-menu-btn');
  const menuPanel = document.getElementById('mobile-menu');
  if (!menuBtn || !menuPanel) return;

  const close = () => {
    menuBtn.setAttribute('aria-expanded', 'false');
    menuPanel.hidden = true;
  };
  const open = () => {
    menuBtn.setAttribute('aria-expanded', 'true');
    menuPanel.hidden = false;
  };

  menuBtn.addEventListener('click', () => {
    const expanded = menuBtn.getAttribute('aria-expanded') === 'true';
    if (expanded) close();
    else open();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menuBtn.getAttribute('aria-expanded') === 'true') {
      close();
      menuBtn.focus();
    }
  });

  menuPanel.addEventListener('click', (e) => {
    if (e.target.closest('a')) close();
  });

  document.addEventListener('click', (e) => {
    if (menuBtn.getAttribute('aria-expanded') !== 'true') return;
    if (!e.target.closest('.site-header')) close();
  });
}

/** 상단 공지 및 푸터 기관 정보/직원 로그인 링크 반영 */
export function applyOrgChrome(meta) {
  const noticeBar = document.getElementById('site-notice');
  const noticeText = document.getElementById('site-notice-text');
  const notice = meta && meta.notice ? String(meta.notice).trim() : '';
  if (noticeBar && noticeText) {
    if (notice) {
      noticeText.textContent = notice;
      noticeBar.hidden = false;
    } else {
      noticeBar.hidden = true;
    }
  }

  const org = (meta && meta.org) || {};
  const phone = org.phone || CONFIG.ORG_PHONE;
  const address = org.address || CONFIG.ORG_ADDRESS;
  const hours = org.hours || CONFIG.ORG_HOURS;

  document.querySelectorAll('[data-org-phone]').forEach(el => {
    if (el.tagName === 'A') el.href = telHref(phone);
    if (el.dataset.orgPhone !== 'href-only') el.textContent = phone;
  });
  document.querySelectorAll('[data-org-address]').forEach(el => {
    el.textContent = address;
  });
  document.querySelectorAll('[data-org-hours]').forEach(el => {
    el.textContent = hours;
  });

  document.querySelectorAll('#staff-login-link, [data-staff-login]').forEach(el => {
    el.href = 'console.html';
    el.removeAttribute('target');
    el.hidden = false;
  });
}

let initialized = false;
export function initChrome(meta) {
  if (!initialized) {
    initialized = true;
    applyA11yState(getState());
    bindA11yEvents();
    bindMobileMenu();
  }
  applyOrgChrome(meta);
}

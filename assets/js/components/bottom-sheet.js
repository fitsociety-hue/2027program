/**
 * bottom-sheet.js — 접근성 준수 바텀시트 (<dialog> 기반, 모바일 인앱 브라우저 폴백 · 핸들 탭 닫기 · 스크롤 잠금)
 */
export function createBottomSheet(dialogEl) {
  let opener = null;

  const unlockScroll = () => {
    document.documentElement.classList.remove('is-sheet-open');
  };

  const open = (triggerEl, sectionSelector = '') => {
    opener = triggerEl || document.activeElement;
    if (!dialogEl.open) {
      if (typeof dialogEl.showModal === 'function') {
        try {
          dialogEl.showModal();
        } catch {
          dialogEl.setAttribute('open', '');
        }
      } else {
        dialogEl.setAttribute('open', '');
      }
    }
    document.documentElement.classList.add('is-sheet-open');

    if (sectionSelector) {
      const sec = dialogEl.querySelector(sectionSelector);
      if (sec && typeof sec.scrollIntoView === 'function') {
        sec.scrollIntoView({ block: 'start' });
      }
    }
    const focusTarget = dialogEl.querySelector('[data-sheet-focus], .sheet__head button, button, input');
    if (focusTarget) focusTarget.focus();
  };

  const close = () => {
    unlockScroll();
    if (dialogEl.open) {
      if (typeof dialogEl.close === 'function') {
        try { dialogEl.close(); } catch { dialogEl.removeAttribute('open'); }
      } else {
        dialogEl.removeAttribute('open');
      }
    }
  };

  dialogEl.addEventListener('close', () => {
    unlockScroll();
    if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
      opener.focus();
    }
  });

  // 백드롭 또는 상단 드래그 핸들 클릭 시 닫기
  dialogEl.addEventListener('click', (e) => {
    if (e.target === dialogEl || e.target.closest('.sheet__handle')) close();
  });

  dialogEl.querySelectorAll('[data-sheet-close]').forEach(btn => {
    btn.addEventListener('click', close);
  });

  return { open, close };
}
